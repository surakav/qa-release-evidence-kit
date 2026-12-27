import { execFileSync } from "node:child_process";
import { readFileSync, existsSync, lstatSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";

const credentialRules = [
  ["GitHub credential", /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/],
  ["Atlassian credential", /\b(?:ATATT|ATCTT)[A-Za-z0-9_./+=-]{16,}/],
  ["API credential", /\b(?:AKIA[A-Z0-9]{16}|AIza[0-9A-Za-z_-]{35}|sk-(?:proj-)?[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{15,})\b/],
  ["Private key", /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/],
  ["Embedded credentials", /https?:\/\/[^\s/:@]+:[^\s/@]{3,}@/],
  ["Hardcoded authorization", /\b(?:Basic|Bearer)\s+[A-Za-z0-9+_/=-]{22,}/],
  ["Private tenant", /https:\/\/(?!sandbox\.|example\.)[a-z0-9-]+\.atlassian\.net\b/i],
  ["Registered app identity", /ari:cloud:ecosystem::app\/|\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b/i],
  ["Personal email", /[A-Za-z0-9._%+-]+@(?:gmail|outlook|hotmail|yahoo|icloud|protonmail)\.com\b/i],
  ["Local user path", /(?:[A-Z]:[\\/]+Users[\\/]+|\/home\/)[\w.-]+/i],
];
const secretAssignment = /(?:api[_-]?(?:token|key)|access[_-]?token|password|client[_-]?secret|secret[_-]?key)\b['"]?\s*[=:]\s*['"]([^'"\r\n]{3,})['"]/gi;
const fixtureValues = new Set(["fixture-only", "test-only", "placeholder", "not-a-real-token"]);
const approvedIdentity = (name, email) =>
  name === "QA Release Evidence Kit contributors" &&
    email === "contributors@users.noreply.github.com";

export function inspectPrivacy({ cwd = process.cwd(), env = process.env } = {}) {
  const findings = [];
  const denyTerms = (env.PRIVACY_DENY_TERMS || "").split(/\r?\n/).filter(Boolean);
  const git = (...args) => execFileSync("git", args, {
    cwd, env, maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"],
  });
  let scanned = 0;
  const check = (name, bytes) => {
    scanned++;
    const unsafeName = credentialRules.some(([, pattern]) => pattern.test(name)) ||
      denyTerms.some((term) => name.toLowerCase().includes(term.toLowerCase()));
    const file = unsafeName ? "[sensitive filename]" : name;
    if (/(^|\/)\.env(?:$|\.)/.test(name) ||
        /\.(?:pem|p12|pfx|key)$/.test(name))
      findings.push({ file, issue: "Sensitive tracked filename" });
    if (name.endsWith(".woff2")) {
      const sourcePath = name.replace(/^(?:index|history)\//, "");
      const digest = createHash("sha256").update(bytes).digest("hex");
      if (sourcePath !== "ui/inter.woff2" ||
          digest !== "7607354f1c7c3affaa83d5efbc70b35528d5f4a9d2976f5537c21a5ffc9caa90")
        findings.push({ file, issue: "Unreviewed font resource" });
      return;
    }
    if (bytes.includes(0)) {
      findings.push({ file, issue: "Unreviewed binary file" });
      return;
    }
    const lines = bytes.toString("utf8").split(/\r?\n/);
    for (const [i, line] of lines.entries()) {
      for (const [issue, pattern] of credentialRules)
        if (pattern.test(line)) findings.push({ file, line: i + 1, issue });
      if (denyTerms.some((term) => line.toLowerCase().includes(term.toLowerCase())))
        findings.push({ file, line: i + 1, issue: "Private review term" });
      for (const match of line.matchAll(secretAssignment))
        if (!fixtureValues.has(match[1].toLowerCase()))
          findings.push({ file, line: i + 1, issue: "Literal credential assignment" });
    }
  };
  try {
    const tracked = git("ls-files", "-z").toString().split("\0").filter(Boolean);
    const files = git("ls-files", "--cached", "--others", "--exclude-standard", "-z")
      .toString().split("\0").filter(Boolean);
    const staged = git("diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z")
      .toString().split("\0").filter(Boolean);
    for (const name of new Set(files)) {
      const path = new URL(name, pathToFileURL(cwd + "/"));
      if (existsSync(path)) {
        if (lstatSync(path).isSymbolicLink())
          findings.push({ file: name, issue: "Unreviewed symbolic link" });
        else check(name, readFileSync(path));
      }
    }
    for (const name of tracked) check("index/" + name, git("show", ":" + name));
    for (const role of ["GIT_AUTHOR_IDENT", "GIT_COMMITTER_IDENT"]) {
      const identity = git("var", role).toString().match(/^([^<]+)<([^>]+)>/);
      if (!identity || !approvedIdentity(identity[1].trim(), identity[2]))
        findings.push({ file: "Git metadata", issue: "Unreviewed planned author or committer identity" });
    }
    const hasHistory = git("rev-list", "--all").toString().trim();
    const metadata = hasHistory
      ? git("log", "--all", "--format=%an%x00%ae%x00%cn%x00%ce%x00")
          .toString().split("\0").map((s) => s.trim())
      : [];
    for (let i = 0; i + 3 < metadata.length; i += 4)
      if (!approvedIdentity(metadata[i], metadata[i + 1]) ||
          !approvedIdentity(metadata[i + 2], metadata[i + 3]))
        findings.push({ file: "Git history", issue: "Unreviewed historical author or committer identity" });
    const objects = git("rev-list", "--objects", "--all").toString()
      .split("\n").filter((line) => line.includes(" "));
    let historyBlobs = 0;
    for (const object of objects) {
      const split = object.indexOf(" ");
      const sha = object.slice(0, split);
      const name = object.slice(split + 1);
      if (git("cat-file", "-t", sha).toString().trim() === "blob") {
        historyBlobs++;
        check("history/" + name, git("cat-file", "blob", sha));
      }
    }
    return {
      ok: !findings.length, trackedFiles: tracked.length,
      stagedFiles: staged.length, historyBlobs, scanned,
      findings,
    };
  } catch {
    findings.push({ file: "Privacy check", issue: "Inspection incomplete. Git operation blocked." });
    return { ok: false, scanned, findings };
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const result = inspectPrivacy();
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.ok ? 0 : 1;
}
