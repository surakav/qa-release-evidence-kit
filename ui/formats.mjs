import { classification } from "./vmodel.mjs";
import {
  parseCSV,
  parseRequirements,
  parsePlaywright,
  riskOf,
} from "./evidence.mjs";
const text = (v) =>
  typeof v === "string" || typeof v === "number" ? String(v).trim() : "";
const refs = (v) => [
  ...new Set(
    (Array.isArray(v) ? v.map(text) : text(v).split(/[|;,]/))
      .map((x) => x.trim().toUpperCase())
      .filter(Boolean),
  ),
];
const titleRefs = (s) => [
  ...new Set(
    [...text(s).matchAll(/\[([A-Za-z][A-Za-z0-9_]*[-_][A-Za-z0-9_-]+)\]/g)].map(
      (m) => m[1].toUpperCase(),
    ),
  ),
];
const validRisk = (v) =>
  ["critical", "high", "medium", "low"].includes(text(v).toLowerCase())
    ? riskOf(v)
    : "Unspecified";
export const FORMATS = {
  auto: "Detect automatically",
  playwright: "Playwright JSON",
  junit: "JUnit XML",
  nunit: "NUnit XML",
  testng: "TestNG XML",
  trx: "Microsoft TRX (.NET)",
  mocha: "Mocha JSON (standard reporter)",
  csv: "Generic test CSV",
  json: "Generic test JSON",
  requirements: "Requirements / risks CSV",
};
export function outcome(value) {
  const v = text(value)
    .toLowerCase()
    .replace(/[-_\s]/g, "");
  return (
    {
      __proto__: null,
      passed: "Passed",
      pass: "Passed",
      success: "Passed",
      successful: "Passed",
      succeeded: "Passed",
      ok: "Passed",
      failed: "Failed",
      fail: "Failed",
      failure: "Failed",
      error: "Failed",
      timedout: "Failed",
      timeout: "Failed",
      aborted: "Blocked",
      interrupted: "Blocked",
      blocked: "Blocked",
      notrunnable: "Blocked",
      notexecuted: "Skipped",
      skipped: "Skipped",
      skip: "Skipped",
      ignored: "Skipped",
      notrun: "Skipped",
      pending: "Skipped",
      disabled: "Skipped",
      flaky: "Flaky",
      expectedfailure: "Expected failure",
      xfail: "Expected failure",
      xpass: "Failed",
      inconclusive: "Unknown",
      unknown: "Unknown",
      notapplicable: "Skipped",
      warning: "Unknown",
    }[v] || "Unknown"
  );
}
const aliases = {
  id: ["id", "test_id", "test_key", "key", "case_id"],
  title: ["title", "name", "summary", "test_name", "test_case"],
  status: ["status", "outcome", "result", "test_status"],
  requirements: [
    "requirement_ids",
    "requirements",
    "requirement",
    "requirement_keys",
  ],
  risk: ["risk", "severity", "priority"],
  framework: ["framework", "source", "tool"],
  platform: ["platform", "target_platform"],
  device: ["device", "device_model"],
  os: ["os", "operating_system"],
  browser: ["browser", "browser_name"],
  environment: ["environment", "test_environment", "env"],
  project: ["project", "suite", "test_execution", "execution"],
  runId: ["run_id", "execution_id"],
  notes: ["notes", "message", "error", "details"],
  duration: ["duration_ms", "duration"],
};
const pick = (r, k) => {
  for (const n of aliases[k] || [k]) {
    if (r[n] != null && (Array.isArray(r[n]) || text(r[n]))) return r[n];
  }
  return "";
};
function genericRow(r, i, context = {}, kind = "Generic") {
  if (!r || typeof r !== "object" || Array.isArray(r))
    throw Error("Test entry " + (i + 1) + " is not an object.");
  const entry = Object.fromEntries(
    Object.entries(r).map(([k, v]) => [
      k
        .trim()
        .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
        .toLowerCase()
        .replace(/\s+/g, "_"),
      v,
    ]),
  );
  const id = text(pick(entry, "id")),
    title = text(pick(entry, "title")),
    rawStatus = text(pick(entry, "status"));
  if (!id || !title || !rawStatus)
    throw Error(
      "Test entry " +
        (i + 1) +
        " needs id, title and status (or a supported header alias).",
    );
  const source =
    text(pick(entry, "framework")) || text(context.framework) || kind;
  const project = text(pick(entry, "project")) || "Default";
  return {
    id,
    title,
    full: project + " / " + title,
    testLevel: text(entry.test_level || entry.level),
    executionType: text(
      entry.execution_type || entry.execution_mode || entry.method,
    ),
    source,
    framework: source,
    project,
    rawStatus,
    reportBuild: text(entry.build_id),
    status: outcome(rawStatus),
    risk: validRisk(pick(entry, "risk")),
    requirements: [
      ...new Set([...refs(pick(entry, "requirements")), ...titleRefs(title)]),
    ],
    notes: text(pick(entry, "notes")),
    duration: Math.max(0, Number(pick(entry, "duration")) || 0),
    platform: text(pick(entry, "platform")),
    device: text(pick(entry, "device")),
    os: text(pick(entry, "os")),
    browser: text(pick(entry, "browser")),
    environment: text(pick(entry, "environment")),
    runId: text(pick(entry, "runId")),
  };
}
function readGeneric(rows, context, format) {
  if (!Array.isArray(rows) || !rows.length)
    throw Error("No test records were found.");
  if (rows.length > 10000)
    throw Error("File exceeds the 10,000 test case limit.");
  const cases = rows.map((r, i) =>
    genericRow(
      r,
      i,
      context,
      format === "csv" ? "Manual / CSV" : "Generic JSON",
    ),
  );
  const seen = new Set();
  for (const x of cases) {
    const key = [
      x.id,
      x.testLevel,
      x.executionType,
      x.project,
      x.platform,
      x.device,
      x.os,
      x.browser,
      x.environment,
      x.runId,
    ].join("\u0000");
    if (seen.has(key))
      throw Error(
        "Duplicate test identity within this input: " +
          x.id +
          " / " +
          x.project +
          ". Supply a distinct project, run or device context.",
      );
    seen.add(key);
  }
  return cases;
}
const elName = (n) => n?.localName || n?.nodeName || "";
const kids = (n, name) =>
  Array.from(n?.children || []).filter((x) => elName(x) === name);
const descendants = (n, name) =>
  Array.from(n?.getElementsByTagName("*") || []).filter(
    (x) => elName(x) === name,
  );
const attr = (n, k) => text(n?.getAttribute(k));
const one = (n, name) => kids(n, name)[0];
const clipped = (s, max = 600) => text(s).slice(0, max);
function xmlDoc(raw) {
  if (/<!DOCTYPE|<!ENTITY/i.test(raw))
    throw Error("XML document types and entities are not accepted.");
  if (typeof DOMParser === "undefined")
    throw Error("XML parsing requires the browser's built-in XML parser.");
  const doc = new DOMParser().parseFromString(raw, "application/xml");
  if (
    !doc.documentElement ||
    elName(doc.documentElement) === "parsererror" ||
    descendants(doc, "parsererror").length
  )
    throw Error("Malformed XML. Export a well-formed XML report.");
  return doc;
}
function properties(n) {
  const p = {};
  for (const group of kids(n, "properties"))
    for (const item of kids(group, "property")) {
      const key = attr(item, "name").toLowerCase().replace(/\s+/g, "_");
      if (key) p[key] = attr(item, "value") || text(item.textContent);
    }
  return p;
}
function nearest(n, name) {
  let p = n?.parentElement;
  while (p) {
    if (elName(p) === name) return p;
    p = p.parentElement;
  }
  return null;
}
function ms(value) {
  const x = text(value);
  if (!x) return 0;
  const m = x.match(/^(\d+):(\d+):(\d+(?:\.\d+)?)$/);
  if (m) return (+m[1] * 3600 + +m[2] * 60 + +m[3]) * 1000;
  return Number.isFinite(Number(x)) ? Math.max(0, Number(x) * 1000) : 0;
}
function xmlCase(base, i, context) {
  const title = text(base.title),
    source = text(base.source),
    rawStatus = text(base.rawStatus);
  if (!title) throw Error("XML test result " + (i + 1) + " is missing a name.");
  return {
    id: text(base.id) || source + "-" + (i + 1),
    title,
    full: text(base.full) || title,
    testLevel: text(base.testLevel),
    executionType: text(base.executionType),
    source,
    framework: source,
    project: text(base.project) || "Default",
    rawStatus,
    reportBuild: text(base.reportBuild),
    status: base.status || outcome(rawStatus),
    risk: validRisk(base.risk),
    requirements: [
      ...new Set([
        ...refs(base.requirements),
        ...titleRefs(title + " " + text(base.full)),
      ]),
    ],
    notes: clipped(base.notes),
    duration: Math.max(0, Number(base.duration) || 0),
    platform: text(base.platform),
    device: text(base.device),
    os: text(base.os),
    browser: text(base.browser),
    environment: text(base.environment),
    runId: text(base.runId),
  };
}
function readJUnit(doc, context) {
  const root = doc.documentElement;
  if (!["testsuite", "testsuites"].includes(elName(root)))
    throw Error("Expected JUnit XML with a testsuite or testsuites root.");
  const list = descendants(root, "testcase");
  return list.map((n, i) => {
    const suite = nearest(n, "testsuite"),
      p = { ...properties(suite), ...properties(n) },
      failure = one(n, "failure") || one(n, "error"),
      skipped = one(n, "skipped");
    const flaky =
      kids(n, "flakyFailure").length ||
      kids(n, "flakyError").length ||
      kids(n, "rerunFailure").length ||
      kids(n, "rerunError").length;
    const rawStatus = failure
      ? elName(failure)
      : skipped
        ? "skipped"
        : flaky
          ? "flaky"
          : attr(n, "status") || "passed";
    return xmlCase(
      {
        id: attr(n, "id"),
        title: attr(n, "name"),
        full: [attr(n, "classname"), attr(n, "name")]
          .filter(Boolean)
          .join(" / "),
        source: text(context.framework) || p.framework || "JUnit",
        project: attr(suite, "name") || attr(n, "classname"),
        rawStatus,
        status: failure
          ? "Failed"
          : skipped
            ? "Skipped"
            : flaky
              ? "Flaky"
              : outcome(rawStatus),
        reportBuild: p.build_id,
        testLevel: p.test_level,
        executionType: p.execution_type,
        risk: p.risk || p.severity || p.priority,
        requirements: p.requirement_ids || p.requirements || p.requirement,
        notes:
          attr(failure || skipped, "message") ||
          text((failure || skipped)?.textContent),
        duration: ms(attr(n, "time")),
        platform: p.platform,
        device: p.device,
        os: p.os,
        browser: p.browser,
        environment: p.environment,
        runId: p.run_id,
      },
      i,
      context,
    );
  });
}
function readNUnit(doc, context) {
  const root = doc.documentElement;
  if (!["test-run", "test-results"].includes(elName(root)))
    throw Error("Expected NUnit XML with a test-run or test-results root.");
  return descendants(root, "test-case").map((n, i) => {
    const suite = nearest(n, "test-suite"),
      p = { ...properties(suite), ...properties(n) },
      failure = one(n, "failure"),
      reason = one(n, "reason");
    const rawStatus =
      attr(n, "result") ||
      attr(n, "outcome") ||
      (attr(n, "executed") === "False"
        ? "notRun"
        : attr(n, "success") === "True"
          ? "passed"
          : attr(n, "success") === "False"
            ? "failed"
            : "unknown");
    const status =
      attr(n, "executed").toLowerCase() === "false"
        ? "Skipped"
        : attr(n, "label").toLowerCase() === "error"
          ? "Failed"
          : outcome(rawStatus);
    return xmlCase(
      {
        id: attr(n, "id"),
        title: attr(n, "name") || attr(n, "fullname"),
        full: attr(n, "fullname"),
        source: "NUnit",
        project: attr(suite, "fullname") || attr(suite, "name"),
        rawStatus,
        status,
        reportBuild: p.build_id,
        testLevel: p.test_level,
        executionType: p.execution_type,
        risk: p.risk || p.severity || p.priority,
        requirements: p.requirement_ids || p.requirements || p.requirement,
        notes: text(
          (one(failure, "message") || one(reason, "message"))?.textContent,
        ),
        duration: ms(attr(n, "duration") || attr(n, "time")),
        platform: p.platform,
        device: p.device,
        os: p.os,
        browser: p.browser,
        environment: p.environment,
      },
      i,
      context,
    );
  });
}
function readTestNG(doc, context) {
  const root = doc.documentElement;
  if (elName(root) !== "testng-results")
    throw Error("Expected TestNG XML with a testng-results root.");
  return descendants(root, "test-method")
    .filter((n) => attr(n, "is-config").toLowerCase() !== "true")
    .map((n, i) => {
      const clazz = nearest(n, "class"),
        test = nearest(n, "test"),
        exception = one(n, "exception");
      return xmlCase(
        {
          id: attr(n, "signature") || attr(n, "name") + "-" + (i + 1),
          title: attr(n, "name"),
          full: [attr(clazz, "name"), attr(n, "name")]
            .filter(Boolean)
            .join(" / "),
          source: "TestNG",
          project: attr(test, "name") || attr(clazz, "name"),
          rawStatus: attr(n, "status") || "Unknown",
          notes: text(one(exception, "message")?.textContent),
          duration: Math.max(0, Number(attr(n, "duration-ms")) || 0),
        },
        i,
        context,
      );
    });
}
function readTRX(doc, context) {
  const root = doc.documentElement;
  if (elName(root) !== "TestRun")
    throw Error("Expected Microsoft TRX with a TestRun root.");
  const defs = new Map(
    descendants(root, "UnitTest").map((n) => [attr(n, "id"), n]),
  );
  return descendants(root, "UnitTestResult").map((n, i) => {
    const def = defs.get(attr(n, "testId")),
      method = one(def, "TestMethod"),
      out = one(n, "Output"),
      error = one(out, "ErrorInfo");
    return xmlCase(
      {
        id: attr(n, "executionId") || attr(n, "testId"),
        title: attr(n, "testName") || attr(def, "name"),
        full: [attr(method, "className"), attr(n, "testName")]
          .filter(Boolean)
          .join(" / "),
        source: "MSTest / TRX",
        project: attr(method, "className") || attr(root, "name"),
        rawStatus: attr(n, "outcome") || "Unknown",
        notes: text(one(error, "Message")?.textContent),
        duration: ms(attr(n, "duration")),
        device: attr(n, "computerName"),
        runId: attr(root, "id"),
      },
      i,
      context,
    );
  });
}
function readMocha(doc, context) {
  if (
    !Array.isArray(doc?.tests) ||
    !Array.isArray(doc?.passes) ||
    !Array.isArray(doc?.failures) ||
    !Array.isArray(doc?.pending)
  )
    throw Error(
      "Expected standard Mocha JSON reporter output with tests, passes, failures and pending arrays.",
    );
  const key = (t) =>
    [text(t.fullTitle || t.title), text(t.file)].join("\u0000");
  const outcomes = new Map();
  for (const [list, status] of [
    [doc.passes, "Passed"],
    [doc.failures, "Failed"],
    [doc.pending, "Skipped"],
  ])
    for (const t of list) {
      const k = key(t);
      if (outcomes.has(k) && outcomes.get(k) !== status)
        outcomes.set(k, "Flaky");
      else outcomes.set(k, status);
    }
  const unique = new Set();
  return doc.tests.map((t, i) => {
    const k = key(t);
    if (unique.has(k))
      throw Error(
        "Ambiguous duplicate Mocha test identity; export distinct full titles or files.",
      );
    unique.add(k);
    return xmlCase(
      {
        id: "mocha-" + (i + 1),
        title: text(t.title) || text(t.fullTitle),
        full: text(t.fullTitle),
        source: text(context.framework) || "Mocha",
        project: text(t.file) || "Default",
        rawStatus: text(t.state) || outcomes.get(k) || "Unknown",
        status: outcomes.get(k) || outcome(t.state),
        notes: text(t.err?.message),
        duration: Number(t.duration) || 0,
      },
      i,
      context,
    );
  });
}
function detectJSON(d) {
  if (Array.isArray(d?.suites) && !Array.isArray(d?.tests)) return "playwright";
  if (
    Array.isArray(d?.tests) &&
    Array.isArray(d?.passes) &&
    Array.isArray(d?.failures) &&
    Array.isArray(d?.pending)
  )
    return "mocha";
  if (Array.isArray(d) || Array.isArray(d?.tests)) return "json";
  throw Error(
    "Unsupported JSON shape. Use Playwright, standard Mocha JSON, or the generic test JSON template.",
  );
}
function detectCSV(raw) {
  const headers = parseCSV(raw).headers;
  const has = (k) => aliases[k]?.some((x) => headers.includes(x));
  if (
    headers.includes("id") &&
    headers.includes("title") &&
    headers.includes("risk") &&
    !has("status")
  )
    return "requirements";
  if (has("id") && has("title") && has("status")) return "csv";
  throw Error(
    "CSV headers do not match test or requirements templates. Test exports need id, title and status.",
  );
}
function detectXML(d) {
  const name = elName(d.documentElement);
  return (
    {
      testsuite: "junit",
      testsuites: "junit",
      "test-run": "nunit",
      "test-results": "nunit",
      "testng-results": "testng",
      TestRun: "trx",
    }[name] || ""
  );
}
function normalizeContext(t, context, format, filename) {
  const f = (k, defaults = "Unspecified") =>
    text(t[k]) || text(context[k]) || defaults;
  const source = text(t.source) || text(context.framework) || FORMATS[format];
  const framework = (() => {
    const a = text(t.framework) || text(context.framework) || source;
    return a;
  })();
  return {
    ...t,
    source,
    framework,
    ...classification(t, context),
    format: FORMATS[format],
    input: filename,
    platform: f("platform"),
    device: f("device"),
    os: f("os"),
    browser: f("browser"),
    environment: f("environment"),
    runId: f("runId", ""),
    project: text(t.project) || "Default",
  };
}
function declaredBuild(tests, json) {
  const values = new Set(
    [
      text(json?.build_id || json?.config?.metadata?.build_id),
      ...tests.map((t) => t.reportBuild),
    ].filter(Boolean),
  );
  if (values.size > 1)
    throw Error("The report contains more than one declared build.");
  return [...values][0] || "";
}
export function parseInput(
  raw,
  { format = "auto", filename = "input", context = {} } = {},
) {
  raw = String(raw)
    .replace(/^\uFEFF/, "")
    .trim();
  if (!raw) throw Error("File is empty.");
  let doc = null,
    json = null;
  const chosen = format;
  if (format === "auto") {
    if (raw[0] === "<") {
      doc = xmlDoc(raw);
      format = detectXML(doc);
      if (!format)
        throw Error(
          "Unsupported XML root: " + elName(doc.documentElement) + ".",
        );
    } else if (raw[0] === "{" || raw[0] === "[") {
      try {
        json = JSON.parse(raw);
      } catch {
        throw Error("Malformed JSON.");
      }
      format = detectJSON(json);
    } else format = detectCSV(raw);
  }
  let cases = [],
    requirements = [];
  if (["junit", "nunit", "testng", "trx"].includes(format)) {
    doc = doc || xmlDoc(raw);
    cases = {
      junit: readJUnit,
      nunit: readNUnit,
      testng: readTestNG,
      trx: readTRX,
    }[format](doc, context);
  } else if (format === "playwright") {
    cases = parsePlaywright(raw).map((t) => ({
      ...t,
      framework: "Playwright",
      browser: ["chromium", "firefox", "webkit", "chrome", "msedge"].includes(
        text(t.project).toLowerCase(),
      )
        ? t.project
        : "",
    }));
  } else if (format === "json" || format === "mocha") {
    if (!json) {
      try {
        json = JSON.parse(raw);
      } catch {
        throw Error("Malformed JSON.");
      }
    }
    cases =
      format === "mocha"
        ? readMocha(json, context)
        : readGeneric(
            Array.isArray(json) ? json : json?.tests,
            context,
            format,
          );
  } else if (format === "csv") {
    cases = readGeneric(parseCSV(raw).rows, context, format);
  } else if (format === "requirements") {
    requirements = parseRequirements(raw);
    if (!requirements.length) throw Error("No requirements rows were found.");
  } else throw Error("Unsupported file format.");
  if (format !== "requirements" && !cases.length)
    throw Error(
      "No test case results were found. Aggregate suite totals are not counted as evidence.",
    );
  if (cases.length > 10000 || requirements.length > 10000)
    throw Error("File exceeds the 10,000 row limit.");
  const tests = cases.map((t) =>
    normalizeContext(t, context, format, filename),
  );
  const warnings = [];
  if (tests.some((t) => t.status === "Unknown"))
    warnings.push(
      tests.filter((t) => t.status === "Unknown").length +
        " unknown outcome(s); review their original statuses.",
    );
  if (tests.some((t) => t.platform === "Unspecified"))
    warnings.push("Platform not supplied for some tests.");
  if (chosen === "auto") warnings.push("Detected " + FORMATS[format] + ".");
  return {
    format,
    formatName: FORMATS[format],
    tests,
    requirements,
    warnings,
    filename,
    declaredBuild: declaredBuild(cases, json),
    declaredProjectId: text(json?.jira_project_id),
    declaredVersionId: text(json?.jira_version_id),
    context: { ...context },
  };
}
export function combineInputs(files) {
  const tests = [],
    requirements = [],
    seen = new Set(),
    duplicates = [];
  for (const file of files) {
    tests.push(...file.tests);
    for (const r of file.requirements) {
      if (seen.has(r.id)) duplicates.push(r.id);
      else {
        seen.add(r.id);
        requirements.push(r);
      }
    }
  }
  if (duplicates.length)
    throw Error(
      "Duplicate requirement ID across files: " +
        [...new Set(duplicates)].join(", ") +
        ". Remove the conflicting baseline first.",
    );
  return { tests, requirements };
}
export function breakdown(tests, key) {
  const map = new Map();
  for (const t of tests) {
    const v = text(t[key]) || "Unspecified";
    const row = map.get(v) || {
      name: v,
      total: 0,
      passed: 0,
      failed: 0,
      other: 0,
    };
    row.total++;
    if (t.status === "Passed") row.passed++;
    else if (t.status === "Failed") row.failed++;
    else row.other++;
    map.set(v, row);
  }
  return [...map.values()].sort(
    (a, b) => b.total - a.total || a.name.localeCompare(b.name),
  );
}
