export const STATUS = [
  "Passed",
  "Failed",
  "Flaky",
  "Skipped",
  "Blocked",
  "Expected failure",
  "Unknown",
];
export const riskOf = (s) =>
  ({
    __proto__: null,
    critical: "Critical",
    high: "High",
    medium: "Medium",
    low: "Low",
  })[
    String(s || "")
      .trim()
      .toLowerCase()
  ] || "Unspecified";
const clean = (s) => String(s ?? "").trim();
const rowsLimit = 10000;
const tokens = (v) => [
  ...new Set(
    clean(v)
      .split(/[|;,]/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean),
  ),
];
const titleRefs = (name) => [
  ...new Set(
    [...name.matchAll(/\[([A-Za-z][A-Za-z0-9_]*[-_][A-Za-z0-9_-]+)\]/g)].map(
      (m) => m[1].toUpperCase(),
    ),
  ),
];
export function parseCSV(raw) {
  let s = String(raw).replace(/^\uFEFF/, ""),
    out = [],
    row = [],
    value = "",
    quoted = false,
    ended = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') {
        value += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
        ended = true;
      } else value += c;
      continue;
    }
    if (c === '"') {
      if (value.trim() || ended)
        throw Error(
          "Invalid quote in CSV. Wrap a whole field in double quotes.",
        );
      quoted = true;
      continue;
    }
    if (c === "," || c === "\n" || c === "\r") {
      row.push(value);
      value = "";
      ended = false;
      if (c !== ",") {
        if (c === "\r" && s[i + 1] === "\n") i++;
        if (row.some((v) => v.trim())) out.push(row);
        row = [];
        if (out.length > rowsLimit + 1) throw Error("CSV exceeds 10,000 rows.");
      }
      continue;
    }
    if (ended && !/\s/.test(c))
      throw Error("Invalid characters after quoted CSV field.");
    if (!ended) value += c;
  }
  if (quoted) throw Error("CSV has an unclosed quoted field.");
  row.push(value);
  if (row.some((v) => v.trim())) out.push(row);
  if (!out.length) throw Error("CSV is empty.");
  const headers = out
    .shift()
    .map((x) => x.trim().toLowerCase().replace(/\s+/g, "_"));
  if (new Set(headers).size !== headers.length || headers.some((x) => !x))
    throw Error("CSV headers must be nonempty and unique.");
  return {
    headers,
    rows: out.map((r, i) => {
      if (r.length !== headers.length)
        throw Error(
          "CSV row " +
            (i + 2) +
            " has " +
            r.length +
            " columns; expected " +
            headers.length +
            ".",
        );
      return Object.fromEntries(headers.map((h, k) => [h, clean(r[k])]));
    }),
  };
}
const requireColumns = (data, required) => {
  const miss = required.filter((x) => !data.headers.includes(x));
  if (miss.length) throw Error("Missing required columns: " + miss.join(", "));
};
function normStatus(s) {
  const v = clean(s)
    .toLowerCase()
    .replace(/[\s_-]/g, "");
  return (
    {
      passed: "Passed",
      pass: "Passed",
      failed: "Failed",
      fail: "Failed",
      timedout: "Failed",
      interrupted: "Blocked",
      skipped: "Skipped",
      skip: "Skipped",
      notrun: "Skipped",
      pending: "Skipped",
      blocked: "Blocked",
      flaky: "Flaky",
      expectedfailure: "Expected failure",
      xfail: "Expected failure",
      unknown: "Unknown",
    }[v] || "Unknown"
  );
}
export function parseManual(raw) {
  const data = parseCSV(raw);
  requireColumns(data, ["id", "title", "status"]);
  const seen = new Set();
  return data.rows.map((r, i) => {
    if (!r.id || !r.title)
      throw Error("Manual CSV row " + (i + 2) + ": id and title required.");
    if (seen.has(r.id)) throw Error("Duplicate manual test id: " + r.id);
    seen.add(r.id);
    return {
      id: r.id,
      title: r.title,
      source: "Manual",
      project: "Manual",
      status: normStatus(r.status),
      rawStatus: r.status,
      risk: riskOf(r.risk),
      requirements: [
        ...new Set([...tokens(r.requirement_ids), ...titleRefs(r.title)]),
      ],
      notes: r.notes || "",
      duration: 0,
    };
  });
}
export function parseRequirements(raw) {
  const data = parseCSV(raw);
  requireColumns(data, ["id", "title", "risk"]);
  const seen = new Set();
  return data.rows.map((r, i) => {
    if (!r.id || !r.title)
      throw Error(
        "Requirements CSV row " + (i + 2) + ": id and title required.",
      );
    const id = r.id.toUpperCase();
    if (seen.has(id)) throw Error("Duplicate requirement: " + id);
    seen.add(id);
    const state = (r.state || "in scope").toLowerCase();
    if (!["in scope", "open risk", "out of scope"].includes(state))
      throw Error(
        "Requirement " +
          id +
          ": state must be in scope, open risk, or out of scope.",
      );
    return {
      id,
      title: r.title,
      risk: riskOf(r.risk),
      owner: r.owner || "Unassigned",
      state,
    };
  });
}
export function parsePlaywright(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw Error("Invalid JSON file. Use Playwright's JSON reporter output.");
  }
  if (!data || !Array.isArray(data.suites))
    throw Error("Expected Playwright JSON with a suites array.");
  const out = [];
  let counter = 0;
  const walk = (suite, path) => {
    if (!suite || typeof suite !== "object") return;
    const next = suite.title ? [...path, suite.title] : path;
    if (Array.isArray(suite.specs))
      for (const spec of suite.specs) {
        if (!spec || !Array.isArray(spec.tests)) continue;
        for (const test of spec.tests) {
          if (++counter > rowsLimit)
            throw Error("Playwright report exceeds 10,000 test cases.");
          const title = clean(spec.title) || "Unnamed Playwright spec",
            full = [...next, title].join(" / ");
          const annotations = [
            ...(Array.isArray(spec.annotations) ? spec.annotations : []),
            ...(Array.isArray(test.annotations) ? test.annotations : []),
          ];
          const tags = [
            ...(Array.isArray(spec.tags) ? spec.tags : []),
            ...(Array.isArray(test.tags) ? test.tags : []),
          ].map(String);
          const refs = [
            ...new Set([
              ...titleRefs(full),
              ...tags.flatMap((x) =>
                titleRefs("[" + x.replace(/^@/, "") + "]"),
              ),
              ...annotations
                .filter((x) =>
                  ["requirement", "req", "risk id"].includes(
                    clean(x?.type).toLowerCase(),
                  ),
                )
                .flatMap((x) => tokens(x.description)),
            ]),
          ];
          const riskTag = tags
            .map((x) => x.replace(/^@/, ""))
            .find((x) =>
              ["critical", "high", "medium", "low"].includes(x.toLowerCase()),
            );
          const severity = annotations.find((x) =>
            ["risk", "severity", "priority"].includes(
              clean(x?.type).toLowerCase(),
            ),
          )?.description;
          const results = Array.isArray(test.results) ? test.results : [];
          const attempts = results.map((r) => normStatus(r.status));
          let state = attempts.at(-1) || "Skipped";
          if (test.status === "unexpected") state = "Failed";
          else if (
            test.status === "flaky" ||
            (state === "Passed" &&
              attempts
                .slice(0, -1)
                .some((x) => x === "Failed" || x === "Blocked"))
          )
            state = "Flaky";
          else if (test.expectedStatus === "failed" && state === "Failed")
            state = "Expected failure";
          else if (test.expectedStatus === "failed" && state === "Passed")
            state = "Failed";
          const project =
            clean(test.projectName || test.projectId) || "Default";
          const notes = results.length
            ? results.length +
              " attempt" +
              (results.length === 1 ? "" : "s") +
              ", final " +
              clean(results.at(-1).status)
            : "No execution result";
          out.push({
            id: (clean(spec.id) || "PW") + "-" + counter,
            title,
            full,
            source: "Playwright",
            project,
            status: state,
            rawStatus: results.length
              ? clean(results.at(-1).status)
              : "not run",
            risk: riskOf(severity || riskTag),
            requirements: refs,
            notes,
            duration: results.reduce(
              (a, r) => a + Math.max(0, Number(r.duration) || 0),
              0,
            ),
          });
        }
      }
    if (Array.isArray(suite.suites)) suite.suites.forEach((s) => walk(s, next));
  };
  data.suites.forEach((s) => walk(s, []));
  if (!out.length)
    throw Error("JSON is valid but contains no recognizable Playwright tests.");
  return out;
}
const rank = { Unspecified: 0, Low: 1, Medium: 2, High: 3, Critical: 4 };
export function analyze(automated = [], manual = [], requirements = []) {
  const lookup = new Map(requirements.map((r) => [r.id, r]));
  const tests = [...automated, ...manual].map((t) => ({
    ...t,
    risk: t.requirements.reduce(
      (best, id) =>
        rank[lookup.get(id)?.risk || "Unspecified"] > rank[best]
          ? lookup.get(id).risk
          : best,
      t.risk,
    ),
  }));
  const counts = Object.fromEntries(
    STATUS.map((s) => [s, tests.filter((t) => t.status === s).length]),
  );
  const byIssue = new Map();
  for (const t of tests)
    for (const id of t.requirements) {
      if (!byIssue.has(id)) byIssue.set(id, []);
      byIssue.get(id).push(t);
    }
  const coverage = requirements
    .filter((r) => r.state !== "out of scope")
    .map((r) => {
      const matching = byIssue.get(r.id) || [];
      const outcomes = matching.map((t) => t.status);
      let status = "Untested";
      const executed = matching.some((t) =>
        ["Passed", "Failed", "Flaky", "Expected failure"].includes(t.status),
      );
      if (outcomes.includes("Failed")) status = "Failing";
      else if (
        outcomes.some((x) =>
          ["Blocked", "Flaky", "Expected failure", "Unknown"].includes(x),
        )
      )
        status = "Review";
      else if (outcomes.length && outcomes.every((x) => x === "Passed"))
        status = "Covered";
      else if (outcomes.includes("Passed")) status = "Partial";
      return { ...r, tests: matching, executed, status };
    });
  const matchedSet = new Set(coverage.map((r) => r.id));
  const untied = tests.filter(
    (t) => !t.requirements.some((r) => matchedSet.has(r)),
  );
  const unknownRefs = [
    ...new Set(
      tests.flatMap((t) => t.requirements).filter((r) => !lookup.has(r)),
    ),
  ];
  const issues = [];
  const add = (level, title, detail, refs = {}) =>
    issues.push({ level, title, detail, ...refs });
  for (const t of tests.filter((t) =>
    [
      "Failed",
      "Blocked",
      "Flaky",
      "Expected failure",
      "Unknown",
      "Skipped",
    ].includes(t.status),
  )) {
    const blocking = t.risk === "Critical" && t.status !== "Passed";
    add(
      blocking ? "Blocker" : "Review",
      t.title,
      t.source +
        " · " +
        t.project +
        (t.platform && t.platform !== "Unspecified" ? " · " + t.platform : "") +
        " · " +
        t.status +
        " · " +
        t.risk +
        " risk" +
        (t.requirements.length ? " · " + t.requirements.join(", ") : ""),
      { test: t },
    );
  }
  for (const r of coverage) {
    if (r.state === "open risk")
      add(
        r.risk === "Critical" ? "Blocker" : "Review",
        "Open risk · " + r.id,
        r.title + " · " + r.risk + " · " + r.owner,
        { requirement: r.id },
      );
    if (r.status !== "Covered")
      add(
        r.risk === "Critical" ? "Blocker" : "Review",
        r.id + " · " + r.status,
        r.title + " · " + r.risk + " · " + r.tests.length + " mapped test(s)",
        { requirement: r.id },
      );
  }
  if (!coverage.length)
    add(
      "Review",
      "No in-scope requirements baseline",
      "Traceability and coverage cannot be assessed. Check the Fix Version and Jira permissions.",
    );
  if (!tests.length)
    add(
      "Review",
      "No test evidence",
      "Load real test evidence before reviewing a release.",
    );
  if (coverage.some((r) => r.risk === "Unspecified"))
    add(
      "Review",
      "Requirements missing risk classification",
      "Review the severity of requirements without a recognized risk level.",
    );
  if (coverage.length && untied.length)
    add(
      "Review",
      untied.length + " test(s) not mapped to an in-scope requirement",
      "Check traceability or document their scope.",
    );
  if (unknownRefs.length && requirements.length)
    add(
      "Review",
      "Unrecognized requirement references",
      unknownRefs.join(", "),
    );
  const blockers = issues.filter((x) => x.level === "Blocker").length;
  const status = blockers
    ? "BLOCK"
    : issues.length
      ? "REVIEW"
      : "READY FOR REVIEW";
  const totalExecuted =
    counts.Passed + counts.Failed + counts.Flaky + counts["Expected failure"];
  return {
    tests,
    requirements,
    coverage,
    counts,
    issues,
    blockers,
    status,
    totalExecuted,
    passRate: totalExecuted
      ? Math.round((counts.Passed / totalExecuted) * 100)
      : null,
    covered: coverage.filter((r) => r.status === "Covered").length,
    executedCoverage: coverage.filter((r) => r.executed).length,
    unmapped: untied.length,
    unknownRefs,
  };
}
export const escapeHtml = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const escMD = (v) =>
  clean(v)
    .replace(/[\r\n]/g, " ")
    .replace(/[\\|\[\]\x60*_]/g, (c) => "\\" + c)
    .replace(/[<>]/g, (c) => (c === "<" ? "&lt;" : "&gt;"));
import { matrix, evidenceTables } from "./vmodel.mjs";
function modelReport(a, meta, table) {
  const model = meta.model || matrix(a);
  const lead =
    model.represented +
    " of 6 levels have results. " +
    (model.planned
      ? model.satisfied +
        " of " +
        model.planned +
        " required issue and level pairs pass."
      : "No required levels configured.") +
    " Missing means no matching evidence. Issue coverage alone does not establish full V-model coverage.";
  const tables = evidenceTables(model);
  if (table)
    return (
      "<h2>V-model coverage</h2><p>" +
      escapeHtml(lead) +
      "</p>" +
      tables.map(([head, rows]) => table(head, rows)).join("")
    );
  return (
    "\n\n## V-model coverage\n\n" +
    lead +
    "\n\n" +
    tables
      .map(([head, rows]) =>
        [head, head.map(() => "---"), ...rows]
          .map(
            (row) => "| " + row.map((x) => escMD(String(x))).join(" | ") + " |",
          )
          .join("\n"),
      )
      .join("\n\n") +
    "\n"
  );
}
export function reportMarkdown(a, meta = {}) {
  let h =
    "# Release evidence summary\n\n" +
    escMD(meta.name || "Release review") +
    "\n\nGenerated: " +
    (meta.date || new Date().toISOString()) +
    "\n\n";
  h +=
    "**Recommendation: " +
    a.status +
    "** — advisory only; accountable release owners must review evidence and scope.\n\n";
  if (meta.demo) h += "Fictional demo data.\n\n";
  if (meta.notes)
    h +=
      "## Jira review scope\n\n" +
      meta.notes.map((n) => "- " + escMD(n)).join("\n") +
      "\n\n";
  if (meta.inputs?.length)
    h +=
      "## Source files\n\n" +
      meta.inputs
        .map(
          (f) =>
            "- " +
            escMD(f.name) +
            " (" +
            escMD(f.format) +
            "): " +
            f.tests +
            " tests, " +
            f.requirements +
            " requirements",
        )
        .join("\n") +
      "\n\n";
  h +=
    "## Evidence at a glance\n\n- Tests: " +
    a.tests.length +
    " test cases\n- Strict pass rate: " +
    (a.passRate === null ? "N/A" : a.passRate + "%") +
    " of " +
    a.totalExecuted +
    " executed tests\n- Requirement coverage: " +
    (a.coverage.length
      ? a.covered + "/" + a.coverage.length + " fully covered"
      : "Unknown (no baseline)") +
    "\n- Blocking signals (multiple signals may relate to one requirement): " +
    a.blockers +
    "\n\n";
  h +=
    "## Outcomes\n\n" +
    Object.entries(a.counts)
      .map(([k, v]) => "- " + k + ": " + v)
      .join("\n") +
    "\n\n## Findings\n\n";
  h += a.issues.length
    ? a.issues
        .map(
          (x) =>
            "- **" +
            x.level +
            "** — " +
            escMD(x.title) +
            ": " +
            escMD(x.detail),
        )
        .join("\n")
    : "No findings detected by this rule set.";
  h +=
    "\n\n## Jira issues\n\n| ID | Requirement | Risk | Coverage | Owner |\n|---|---|---|---|---|\n";
  h += a.coverage
    .map(
      (r) =>
        "| " +
        [
          r.id,
          r.title,
          r.risk,
          r.status + (r.state === "open risk" ? " · Open risk" : ""),
          r.owner,
        ]
          .map(escMD)
          .join(" | ") +
        " |",
    )
    .join("\n");
  h +=
    modelReport(a, meta) +
    "\n\n## Platform and framework breakdown\n\n" +
    ["platform", "framework"]
      .map((key) => {
        const counts = Object.create(null);
        for (const t of a.tests) {
          const k =
            t[key] || (key === "framework" ? t.source : "") || "Unspecified";
          counts[k] = (counts[k] || 0) + 1;
        }
        return (
          "### " +
          key +
          "\n" +
          Object.entries(counts)
            .map(([k, n]) => "- " + escMD(k) + ": " + n)
            .join("\n")
        );
      })
      .join("\n\n");
  h +=
    "\n\n## Test cases\n\n| Test | Level / execution / framework / project | Platform | Device / OS / browser | Environment / run / source / build / time | Outcome | Risk | Requirements | Input file |\n|---|---|---|---|---|---|---|---|---|\n";
  h += a.tests
    .map(
      (t) =>
        "| " +
        [
          t.title,
          (t.testLevel || "Unclassified") +
            " · " +
            (t.executionType || "Unspecified") +
            " · " +
            (t.framework || t.source) +
            " / " +
            t.project,
          t.platform || "Unspecified",
          [t.device, t.os, t.browser]
            .filter((x) => x && x !== "Unspecified")
            .join(" / ") || "Unspecified",
          [
            t.environment,
            t.runId,
            t.evidenceSource,
            t.evidenceJob,
            t.evidenceBuild,
            t.evidenceAt,
          ]
            .filter(Boolean)
            .join(" / ") || "Unspecified",
          t.status + " (" + (t.rawStatus || t.status) + ")",
          t.risk,
          t.requirements.join(", "),
          t.input || "Sample",
        ]
          .map(escMD)
          .join(" | ") +
        " |",
    )
    .join("\n");
  return (
    h +
    "\n\n## Limitations\n\nThis report reflects submitted evidence only. No safety, security, performance, regulatory, deployment or business sign-off is inferred. Expected failures and flaky tests require review. Distinct overlapping reports are not automatically deduplicated.\n"
  );
}
export function reportHTML(a, meta = {}) {
  const esc = escapeHtml;
  const table = (headers, rows) =>
    '<div class="scroll"><table><thead><tr>' +
    headers.map((x) => "<th>" + esc(x) + "</th>").join("") +
    "</tr></thead><tbody>" +
    rows
      .map(
        (r) =>
          "<tr>" + r.map((v) => "<td>" + esc(v) + "</td>").join("") + "</tr>",
      )
      .join("") +
    "</tbody></table></div>";
  const grouped = (key) => {
    const groups = new Map();
    for (const t of a.tests) {
      const k =
        t[key] || (key === "framework" ? t.source : "") || "Unspecified";
      const v = groups.get(k) || [k, 0, 0, 0, 0];
      v[1]++;
      v[t.status === "Passed" ? 2 : t.status === "Failed" ? 3 : 4]++;
      groups.set(k, v);
    }
    return table(
      ["Context", "Total", "Passed", "Failed", "Other"],
      [...groups.values()],
    );
  };
  const critical = a.coverage.filter(
    (r) =>
      r.risk === "Critical" &&
      (r.state === "open risk" || r.status !== "Covered"),
  );
  const status =
    a.status === "BLOCK"
      ? "Hold release"
      : a.status === "REVIEW"
        ? "Review required"
        : "Ready for owner review";
  const findings = a.issues
    .slice()
    .sort(
      (x, y) => Number(y.level === "Blocker") - Number(x.level === "Blocker"),
    );
  const badge = a.blockers ? "hold" : a.issues.length ? "review" : "ready";
  const stats = [
    ["Test cases", a.tests.length],
    ["Strict pass rate", a.passRate === null ? "N/A" : a.passRate + "%"],
    [
      "Requirements covered",
      a.coverage.length ? a.covered + " / " + a.coverage.length : "N/A",
    ],
    ["Blocking signals", a.blockers],
  ];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Release Evidence Report</title>
<style>
*{box-sizing:border-box}body{font:16px/1.55 "Segoe UI",system-ui,sans-serif;color:#172640;margin:0 auto;max-width:1070px;padding:38px 5%}header{color:#3659cc;font-weight:650;letter-spacing:.03em;padding-bottom:14px;border-bottom:2px solid #3358e6}header span{float:right;color:#58657b;font-weight:500;letter-spacing:0}h1,h2,p{margin:0}h1{font-size:2.1rem;letter-spacing:-.04em;margin:19px 0;overflow-wrap:anywhere}h2{font-size:1.28rem;letter-spacing:-.02em;margin:28px 0 10px}p,small{color:#506077}.note{padding:16px 21px;border-radius:10px;margin-bottom:16px;background:#fff2f3;color:#b11f39;border-left:4px solid}.note strong{font-size:1.24rem}.note p{margin-top:4px;font-size:.95rem}.review{background:#fff7e2;color:#8e5307}.ready{background:#ebfaf5;color:#06765d}.stats{display:grid;grid-template-columns:repeat(4,1fr);margin:18px 0 10px;gap:8px}.stats div{padding:14px 16px;border:1px solid #dfe5ef;border-radius:9px;color:#516078;font-size:.85rem}.stats b{display:block;color:#162338;font-size:1.5rem}.scroll{overflow:auto}table{width:100%;border-collapse:collapse;font-size:.9rem;text-align:left}td,th{padding:10px 12px;min-width:88px}td{border-bottom:1px solid #e1e6ef;overflow-wrap:anywhere;vertical-align:top}th{background:#eef3fb;color:#435470;font-weight:600}tr td:first-child{font-weight:550}h2{break-after:avoid}.tests table{min-width:980px}.tests td:first-child{min-width:180px}@media(max-width:720px){.stats{grid-template-columns:1fr 1fr}header span{float:none;display:block}}@media print{body{padding:0;font-size:10pt}header span{float:right}.scroll{overflow:visible}.tests table,td,th,.tests td:first-child{min-width:0}table{font-size:8pt;table-layout:fixed}td,th{padding:4px;overflow-wrap:anywhere}.stats{grid-template-columns:repeat(4,1fr)}.stats div{padding:8px}tr,.note{break-inside:avoid}.tests{break-before:page}}
</style></head><body>
<header>Release Evidence Kit <span>${meta.demo ? "Fictional sample · " : ""}${esc(meta.date || new Date().toISOString().slice(0, 10))}</span></header>
<h1>${esc(meta.name || "Release review")}</h1>
<div class="note ${badge}"><strong>${status}</strong><p>${a.blockers ? "Resolve the blocking signals or document the risk decision. " : a.issues.length ? "Review the findings before sign-off. " : "No findings under the current rules. "}The release owner makes the final decision.</p></div>
<div class="stats">${stats.map(([k, v]) => "<div>" + esc(k) + "<b>" + esc(v) + "</b></div>").join("")}</div>
<small>${a.counts.Passed} passed out of ${a.totalExecuted} executed tests. A test and its requirement can each raise a signal for the same problem.</small>
${
  critical.length
    ? "<h2>Critical requirements needing action</h2>" +
      table(
        ["ID", "Requirement", "Owner", "Evidence", "Next step"],
        critical.map((r) => [
          r.id,
          r.title,
          r.owner,
          r.status + (r.state === "open risk" ? " · Open risk" : ""),
          (!r.tests.length
            ? "Add test evidence."
            : r.status === "Failing"
              ? "Investigate failures and rerun."
              : r.status === "Covered"
                ? ""
                : "Complete the linked checks.") +
            (r.state === "open risk" ? " Review the open risk." : ""),
        ]),
      )
    : ""
}
${meta.notes ? "<h2>Jira review scope</h2>" + meta.notes.map((n) => "<p>" + esc(n) + "</p>").join("") : ""}<h2>Findings</h2>${
    findings.length
      ? table(
          ["Level", "Finding", "Evidence"],
          findings.map((x) => [x.level, x.title, x.detail]),
        )
      : "<p>No findings detected by this rule set.</p>"
  }
<h2>Jira issues</h2>${
    a.coverage.length
      ? table(
          ["ID", "Requirement", "Risk", "Coverage", "Tests", "Owner"],
          a.coverage.map((r) => [
            r.id,
            r.title,
            r.risk,
            r.status + (r.state === "open risk" ? " · Open risk" : ""),
            r.tests.length,
            r.owner,
          ]),
        )
      : "<p>No in-scope baseline.</p>"
  }
${modelReport(a, meta, table)}<h2>Outcomes</h2>${table(["Status", "Count"], Object.entries(a.counts))}
<h2>Platform breakdown</h2>${grouped("platform")}<h2>Framework breakdown</h2>${grouped("framework")}
${
  meta.inputs?.length
    ? "<h2>Input sources</h2>" +
      table(
        ["File", "Report format", "Tests", "Requirements"],
        meta.inputs.map((f) => [f.name, f.format, f.tests, f.requirements]),
      )
    : ""
}
<section class="tests"><h2>Test cases</h2>${table(
    [
      "Test",
      "Level / execution / framework / project",
      "Platform",
      "Device / OS / browser",
      "Environment / run / source / build / time",
      "Status",
      "Risk",
      "Requirements",
      "Input file",
    ],
    a.tests.map((t) => [
      t.title,
      (t.testLevel || "Unclassified") +
        " · " +
        (t.executionType || "Unspecified") +
        " · " +
        (t.framework || t.source) +
        " / " +
        t.project,
      t.platform || "Unspecified",
      [t.device, t.os, t.browser]
        .filter((x) => x && x !== "Unspecified")
        .join(" / ") || "Unspecified",
      [
        t.environment,
        t.runId,
        t.evidenceSource,
        t.evidenceJob,
        t.evidenceBuild,
        t.evidenceAt,
      ]
        .filter(Boolean)
        .join(" / ") || "Unspecified",
      t.status + " (" + (t.rawStatus || t.status) + ")",
      t.risk,
      t.requirements.join(", "),
      t.input || "Sample",
    ]),
  )}</section>
<h2>Limitations</h2><p>Submitted evidence only. Distinct overlapping reports are not automatically deduplicated. Strict pass rate includes passed, failed, flaky and expected-failure results in the denominator. Full coverage requires all linked tests to pass. This report grants no security, regulatory, deployment or business sign-off.</p>
</body></html>`;
}
