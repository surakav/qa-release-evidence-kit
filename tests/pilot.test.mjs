import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync as read } from "node:fs";
import { jira, readBundle, baseline, assess, LIMIT } from "../ui/jira.mjs";
import { analyze } from "../ui/evidence.mjs";
import { parseInput } from "../ui/formats.mjs";
import { SAMPLES } from "../ui/samples.mjs";
import { makeBundle, upload } from "../scripts/ci.mjs";
const check = (title, fn) => test("[DEMO-6] " + title, fn);
const now = new Date().toISOString();
const env = {
  JIRA_PROJECT_ID: "81100",
  JIRA_VERSION_ID: "82200",
  BUILD_ID: "pilot-test",
  EVIDENCE_RUN_AT: now,
};
const scope = (done = true) =>
  baseline(
    ["DEMO-6", "DEMO-7"].map((key) => ({
      key,
      fields: {
        summary: key,
        priority: { name: "Medium" },
        status: { statusCategory: { key: done ? "done" : "new" } },
      },
    })),
  );
const file = (path) => parseInput(read(path, "utf8"), { filename: path }).tests;
const reply = (body) => ({ ok: true, json: async () => body });
for (const s of SAMPLES.filter((s) => s.format !== "requirements"))
  check("Parse " + s.format + " and verify status values", () => {
    const data = parseInput(s.content, {
      filename: s.filename,
      context: s.context,
    });
    assert.equal(data.tests.length, s.expected);
    assert.equal(data.format, s.format);
    assert.ok(data.tests.every((t) => t.title && t.status && t.requirements));
  });
check("Untouched human checklist cannot claim a pass", () => {
  const run = analyze(file("qa/manual-template.csv"), [], scope());
  assert.equal(run.status, "REVIEW");
  assert.equal(run.executedCoverage, 0);
  assert.equal(run.counts.Skipped, 3);
});
check("Critical failure wins even when there are review findings", () => {
  const run = analyze(file("qa/negative.csv"), [], scope());
  assert.equal(run.status, "BLOCK");
  for (const status of [
    "Failed",
    "Flaky",
    "Blocked",
    "Skipped",
    "Unknown",
    "Passed",
  ])
    assert.equal(run.counts[status], 1);
});
check("Open work requires review even with all cases passing", () => {
  const t = parseInput(
    "id,title,status,requirement_ids\nx,Shared,Passed,DEMO-6|DEMO-7",
    { filename: "shared.csv" },
  ).tests;
  assert.equal(analyze(t, [], scope(false)).status, "REVIEW");
  assert.equal(analyze(t, [], scope()).status, "READY FOR REVIEW");
  assert.equal(
    assess(analyze(t, [], scope()), { ciError: "timeout" }).status,
    "REVIEW",
  );
});
check(
  "Ten thousand results cover two items and the next row is refused",
  () => {
    const rows = Array.from({ length: 10001 }, (_, i) => ({
      id: String(i),
      title: "Check " + i,
      status: "passed",
      requirement_ids: "DEMO-" + (6 + (i % 2)),
    }));
    const t = parseInput(JSON.stringify(rows.slice(1)), {
      filename: "bulk.json",
    }).tests;
    assert.equal(t.length, 10000);
    assert.equal(analyze(t, [], scope()).covered, 2);
    assert.throws(
      () => parseInput(JSON.stringify(rows), { filename: "bulk.json" }),
      /10,000/,
    );
  },
);
check(
  "Reject partial or malformed data, duplicate identities and future builds",
  async () => {
    for (const bad of [
      "<testsuite><testcase",
      "{bad",
      "id,title,status\n1,a,PASS\n1,a,FAIL",
    ])
      assert.throws(() => parseInput(bad, {}));
    await assert.rejects(makeBundle(["fixtures/bad.xml"], env), /XML/i);
    const b = JSON.parse(await makeBundle(["qa/negative.csv"], env));
    assert.equal(readBundle(b, 81100, 82200, "pilot.json").tests.length, 6);
    for (const edit of [
      { schema: "v2" },
      { ranAt: "2999-01-01" },
      { reports: [] },
      { versionId: "81100" },
      { build: " " },
    ]) {
      assert.throws(() =>
        readBundle({ ...b, ...edit }, 81100, 82200, "pilot.json"),
      );
    }
  },
);
for (const status of [401, 403, 429, 500])
  check("Stop on Jira HTTP " + status, async () => {
    const api = jira(async () => ({ ok: false, status }));
    await assert.rejects(
      api.scope(81100, 82200),
      /access denied|rate limited|HTTP 500/,
    );
  });
check(
  "Repeated pagination, search warnings and hidden attachments cannot clear review",
  async () => {
    for (const page of [
      { issues: [], nextPageToken: "a" },
      { issues: [], warningMessages: ["partial"] },
      { issues: [{ key: "QA-1", fields: {} }] },
    ]) {
      await assert.rejects(
        jira(async () => reply(page)).ci(81100, 82200),
        /Incomplete|confirm|unavailable/,
      );
    }
  },
);
check(
  "Oversize or malformed latest attachment does not fall back to older evidence",
  async () => {
    for (const edit of [{ size: LIMIT + 1 }, { created: "invalid" }]) {
      const old = {
        id: "3",
        filename: "evidence-82200-3.json",
        created: "2025-01-01",
        size: 9,
      };
      const attachment = [
        old,
        { ...old, id: "4", created: "2026-01-01", ...edit },
      ];
      let calls = 0;
      await assert.rejects(
        jira(async () => {
          calls++;
          return reply({ issues: [{ key: "QA-5", fields: { attachment } }] });
        }).ci(81100, 82200),
        /2 MB|date/,
      );
      assert.equal(calls, 1);
    }
  },
);
check(
  "Scoped uploader stops before posting to an unlabelled or unrelated ticket",
  async () => {
    const body = await makeBundle(["qa/negative.csv"], env);
    const cfg = {
      ...env,
      JIRA_CLOUD_ID: [8, 4, 4, 4, 12]
        .map((length) => "0".repeat(length))
        .join("-"),
      JIRA_EMAIL: "qa@example.invalid",
      JIRA_API_TOKEN: "placeholder",
      JIRA_TICKET: "DEMO-5",
    };
    for (const status of [401, 403, 429, 500]) {
      await assert.rejects(
        upload(body, cfg, async (url, init) => {
          assert.ok(
            url.startsWith(
              "https://api.atlassian.com/ex/jira/" +
                cfg.JIRA_CLOUD_ID +
                "/rest/api/3/issue/DEMO-5",
            ),
          );
          return init.method === "POST"
            ? { ok: false, status }
            : reply({
                fields: {
                  project: { id: "81100" },
                  labels: ["release-evidence-ci"],
                },
              });
        }),
        new RegExp("Upload failed .*" + status),
      );
    }
    await assert.rejects(
      upload(body, cfg, async (_, init) => {
        assert.notEqual(init.method, "POST");
        return reply({ fields: { project: { id: "81100" }, labels: [] } });
      }),
      /does not match/,
    );
  },
);
