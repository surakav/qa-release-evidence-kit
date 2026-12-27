import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { inspectPrivacy } from "../scripts/privacy-check.mjs";

async function fixture(task) {
  const parent = resolve(tmpdir());
  const cwd = await mkdtemp(join(parent, "evidence-privacy-"));
  const git = (...args) => execFileSync("git", args, {
    cwd, stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    git("init", "--initial-branch=main");
    git("config", "user.name", "QA Release Evidence Kit contributors");
    git("config", "user.email", "contributors@users.noreply.github.com");
    await writeFile(join(cwd, "source.txt"), "Fictional source\n");
    git("add", "source.txt");
    // Every fixture commit is also inspected before creation.
    assert.equal(inspectPrivacy({ cwd }).ok, true);
    git("commit", "-m", "Synthetic safe fixture");
    await task({ cwd, git, path: join(cwd, "source.txt") });
  } finally {
    const checked = resolve(cwd);
    if (!checked.startsWith(parent + sep) ||
        !checked.split(sep).at(-1).startsWith("evidence-privacy-"))
      throw Error("Invalid disposable test directory.");
    await rm(checked, { recursive: true, force: true });
  }
}

test("Privacy gate inspects tracked content, index, history and both Git identities", async () => {
  await fixture(async ({ cwd }) => {
    const result = inspectPrivacy({ cwd });
    assert.equal(result.ok, true);
    assert.equal(result.trackedFiles, 1);
    assert.equal(result.historyBlobs, 1);
  });
});

test("A secret in the index stays blocked after the working copy is cleaned", async () => {
  await fixture(async ({ cwd, git, path }) => {
    const synthetic = "ghp_" + "Z".repeat(36);
    await writeFile(path, synthetic);
    git("add", "source.txt");
    await writeFile(path, "Fictional source\n");
    const result = inspectPrivacy({ cwd });
    assert.equal(result.ok, false);
    assert.ok(result.findings.some((f) => f.file === "index/source.txt"));
    assert.ok(!JSON.stringify(result).includes(synthetic));
  });
});

test("Private tenant identifiers and configured private terms fail closed", async () => {
  await fixture(async ({ cwd, path }) => {
    const host = "https://" + "fictional-private" + ".atlassian.net";
    await writeFile(path, host + "\nSynthetic confidential label");
    const result = inspectPrivacy({
      cwd, env: { ...process.env, PRIVACY_DENY_TERMS: "Synthetic confidential label" },
    });
    assert.equal(result.ok, false);
    assert.ok(result.findings.some((f) => f.issue === "Private tenant"));
    assert.ok(result.findings.some((f) => f.issue === "Private review term"));
    assert.ok(!JSON.stringify(result).includes(host));
  });
});

test("Unreviewed Git metadata and incomplete inspection block the operation", async () => {
  await fixture(async ({ cwd, git }) => {
    git("config", "user.email", "fictional-reviewer@example.invalid");
    const result = inspectPrivacy({ cwd });
    assert.equal(result.ok, false);
    assert.ok(result.findings.some((f) => /identity/.test(f.issue)));
    assert.ok(!JSON.stringify(result).includes("fictional-reviewer"));
  });
  const missing = inspectPrivacy({ cwd: join(tmpdir(), "evidence-missing-directory") });
  assert.equal(missing.ok, false);
  assert.match(missing.findings[0].issue, /incomplete/);
});

test("Renaming an unreviewed file as a font does not bypass the privacy gate", async () => {
  await fixture(async ({ cwd }) => {
    await writeFile(join(cwd, "unreviewed.woff2"), "Synthetic opaque data");
    const result = inspectPrivacy({ cwd });
    assert.equal(result.ok, false);
    assert.ok(result.findings.some((f) => f.issue === "Unreviewed font resource"));
  });
});
