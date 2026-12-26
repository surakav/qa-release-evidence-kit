export const LEVELS = [
  ["unit", "Unit", "Component design"],
  ["integration", "Integration", "Component interfaces"],
  ["system", "System", "System requirements"],
  ["sit", "System integration (SIT)", "Cross-system interfaces"],
  ["e2e", "End-to-end (E2E)", "Business journeys"],
  ["uat", "Acceptance (UAT)", "User needs"],
];
export const MODES = ["Automated", "Manual", "Unspecified"];
const levels = new Map([
  ...LEVELS.map(([id, label]) => [id, label]),
  ...LEVELS.map(([, label]) => [key(label), label]),
  ["component", "Unit"],
  ["componentintegration", "Integration"],
  ["systemintegration", LEVELS[3][1]],
  ["endtoend", LEVELS[4][1]],
  ["acceptance", LEVELS[5][1]],
  ["useracceptance", LEVELS[5][1]],
  ["unclassified", "Unclassified"],
]);
const modes = new Map([
  ["auto", "Automated"],
  ["automation", "Automated"],
  ["automated", "Automated"],
  ["manual", "Manual"],
  ["unspecified", "Unspecified"],
]);
function key(s) {
  return String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}
function resolve(raw, values, field, fallback) {
  if (!raw?.trim()) return fallback;
  const result = values.get(key(raw));
  if (!result)
    throw Error(
      "Unknown " +
        field +
        " “" +
        raw.slice(0, 70) +
        "”. Check the V-model fields.",
    );
  return result;
}
export function classification(t, ctx = {}) {
  const tags = (name, values, field, def) => {
    const marks = [
      ...String(t.full || t.title).matchAll(/\[(level|mode):([^\]]+)\]/gi),
    ]
      .filter((m) => m[1].toLowerCase() === name)
      .map((m) => m[2]);
    const choices = new Set(
      [t[field], ...marks]
        .filter(Boolean)
        .map((s) => resolve(s, values, field, def)),
    );
    if (choices.size > 1)
      throw Error("Conflicting " + field + " labels for " + t.title);
    return [...choices][0] || resolve(ctx[field], values, field, def);
  };
  return {
    testLevel: tags("level", levels, "testLevel", "Unclassified"),
    executionType: tags("mode", modes, "executionType", "Unspecified"),
  };
}
export function matrix(run, strict = false) {
  const rows = LEVELS.map(([id, name, basis]) => ({
    id,
    name,
    basis,
    tests: [],
    methods: [],
    verified: 0,
  }));
  rows.push({
    id: "unclassified",
    name: "Unclassified",
    basis: "Level missing",
    tests: [],
    methods: [],
    verified: 0,
  });
  const map = new Map(rows.map((r) => [r.name, r]));
  for (const t of run.tests)
    (map.get(t.testLevel) || rows.at(-1)).tests.push(t);
  const issues = run.coverage.map((r) => {
    const cells = rows.slice(0, 6).map((row) => {
      const list = r.tests.filter((t) => t.testLevel === row.name);
      const required = new Set(r.required || []);
      const missing = MODES.slice(0, 2).filter(
        (mode) =>
          required.has(row.id + "-" + mode.toLowerCase()) &&
          !list.some((t) => t.executionType === mode),
      );
      const planned =
        strict ||
        required.has(row.id) ||
        missing.length > 0 ||
        MODES.slice(0, 2).some((m) =>
          required.has(row.id + "-" + m.toLowerCase()),
        );
      const failed = list.some((t) => t.status === "Failed");
      const status = failed
        ? "Failed"
        : !list.length
          ? "Missing"
          : list.some((t) => t.status !== "Passed")
            ? "Review"
            : missing.length
              ? "Missing"
              : "Passed";
      if (status === "Passed") row.verified++;
      return { row, status, total: list.length, planned, missing };
    });
    return { id: r.id, title: r.title, cells, invalid: r.invalidPlan || [] };
  });
  const summarize = (list) => ({
    total: list.length,
    passed: list.filter((t) => t.status === "Passed").length,
    failed: list.filter((t) => t.status === "Failed").length,
  });
  for (const row of rows) {
    Object.assign(row, summarize(row.tests));
    row.methods = MODES.map((mode) => ({
      mode,
      ...summarize(
        row.tests.filter((t) => (t.executionType || "Unspecified") === mode),
      ),
    }));
  }
  const planned = issues.flatMap((i) => i.cells).filter((c) => c.planned);
  const satisfied = planned.filter((c) => c.status === "Passed").length;
  return {
    rows,
    issues,
    strict,
    planned: planned.length,
    satisfied,
    represented: rows.slice(0, 6).filter((r) => r.total).length,
  };
}
export function applyPlan(run, strict = false) {
  const model = matrix(run, strict);
  for (const issue of model.issues) {
    const gaps = issue.cells
      .filter((c) => c.planned && (c.status === "Missing" || c.missing.length))
      .map(
        (c) =>
          c.row.name +
          (c.missing.length ? " · " + c.missing.join(" and ") : ""),
      );
    if (gaps.length || issue.invalid.length) {
      run.issues.push({
        level: "Review",
        title: "V-model evidence gap · " + issue.id,
        detail: [
          gaps.length ? "Missing " + gaps.join(", ") + "." : "",
          issue.invalid.length
            ? "Check plan labels " + issue.invalid.join(", ") + "."
            : "",
        ]
          .filter(Boolean)
          .join(" "),
        requirement: issue.id,
      });
      if (!run.blockers) run.status = "REVIEW";
    }
  }
  return model;
}
export function plan(labels = []) {
  const valid = new Set(
    LEVELS.flatMap(([id]) => [id, id + "-automated", id + "-manual"]),
  );
  const tags = labels
    .filter((l) => l.toLowerCase().startsWith("rek-require-"))
    .map((l) => l.slice(12).toLowerCase());
  return {
    required: tags.filter((t) => valid.has(t)),
    invalidPlan: tags.filter((t) => !valid.has(t)),
  };
}
export function evidenceTables(model) {
  const summary = [
    "Level",
    "Test basis",
    "Automated",
    "Manual",
    "Unspecified",
    "Passed",
    "Failed",
    "Other",
    "Issues passing",
  ];
  const rows = model.rows
    .filter((r) => r.total || r.id !== "unclassified")
    .map((r) => [
      r.name,
      r.basis,
      ...r.methods.map((m) => m.total),
      r.passed,
      r.failed,
      r.total - r.failed - r.passed,
      r.id === "unclassified" ? "—" : r.verified + " / " + model.issues.length,
    ]);
  const trace = ["Jira issue", ...LEVELS.map((x) => x[1])];
  const issues = model.issues.map((i) => [
    i.id,
    ...i.cells.map(
      (c) =>
        (c.status === "Missing" && !c.planned ? "No evidence" : c.status) +
        (c.planned ? " (required)" : "") +
        (c.missing.length ? " · missing " + c.missing.join(", ") : ""),
    ),
  ]);
  return [
    [summary, rows],
    [trace, issues],
  ];
}
