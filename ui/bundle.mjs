import { parseInput } from "./formats.mjs";

export const BUNDLE_SCHEMA = "release-evidence/2";
export const LEGACY_SCHEMA = "release-evidence/1";
export const MAX_BUNDLE_BYTES = 2_000_000;
const MAX_TESTS = 10_000;
const key = (s) => String(s ?? "").trim();
const normalized = (s) => key(s).toLowerCase();
const contextFields = [
  "project",
  "platform",
  "browser",
  "environment",
  "device",
  "os",
  "risk",
];

export function hasBundleShape(value) {
  return (
    typeof value?.schema === "string" &&
    value.schema.startsWith("release-evidence/")
  );
}

export function executionTime(value) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(
      value,
    ) ||
    !Number.isFinite(Date.parse(value)) ||
    Date.parse(value) > Date.now() + 300_000
  )
    throw Error("Supply a valid ISO 8601 execution time with a time zone.");
  return new Date(value).toISOString();
}

function field(value, name, limit = 180) {
  const clean = key(value);
  if (
    typeof value !== "string" ||
    !clean ||
    clean.length > limit ||
    /[\u0000-\u001f]/.test(clean)
  ) {
    throw Error(
      name + " is required and must be at most " + limit + " characters.",
    );
  }
  return clean;
}

function scopeOf({ projectId, versionId, build, ranAt }) {
  if (!/^\d+$/.test(key(projectId)) || !/^\d+$/.test(key(versionId))) {
    throw Error("Select a Jira project and Fix Version.");
  }
  return {
    projectId: key(projectId),
    versionId: key(versionId),
    build: field(build, "Build ID"),
    ranAt: executionTime(ranAt),
  };
}

export function reconcileReportScope(report, { projectId, versionId, build }) {
  if (
    (report.declaredProjectId &&
      report.declaredProjectId !== String(projectId)) ||
    (report.declaredVersionId && report.declaredVersionId !== String(versionId))
  ) {
    throw Error("The report declares a different Jira project or Fix Version.");
  }
  if (report.declaredBuild && build && report.declaredBuild !== build)
    throw Error("The report declares a different build.");
  return report.declaredBuild || build;
}
export function records(tests) {
  return tests.map((t) => ({
    id: t.caseId || t.id,
    title: t.title,
    status: t.status,
    framework: t.framework || t.source,
    test_level: t.testLevel,
    execution_type: t.executionType,
    requirement_ids: t.requirements,
    ...Object.fromEntries(contextFields.map((name) => [name, t[name]])),
  }));
}

export function makeSharedBundle(scope, sources) {
  const manifest = scopeOf(scope);
  if (!sources.length || sources.length > 200)
    throw Error("A bundle needs 1 to 200 sources.");
  const jobs = new Set(),
    cases = new Set();
  let total = 0;
  const reports = sources.map((source) => {
    const { provider, job, executionId, build, format, ranAt, tests } = source;
    const context = {
      provider: field(provider, "Source"),
      job: field(job, "Job or report"),
      executionId: field(executionId, "Execution ID"),
      build: field(build, "Source build"),
      ranAt: executionTime(ranAt),
      format: field(format, "Report format"),
    };
    if (context.build !== manifest.build)
      throw Error("All sources must belong to build " + manifest.build + ".");
    const jobKey = JSON.stringify([normalized(provider), normalized(job)]);
    if (jobs.has(jobKey))
      throw Error(
        "Duplicate source or multiple attempts for " +
          job +
          ". Keep one report per job or shard.",
      );
    jobs.add(jobKey);
    if (
      !Array.isArray(tests) ||
      !tests.length ||
      (total += tests.length) > MAX_TESTS
    ) {
      throw Error(
        "A bundle must contain 1 to 10,000 cases across its reports.",
      );
    }
    const normalizedTests = parseInput(JSON.stringify({ tests }), {
      format: "json",
      filename: "normalized report",
    }).tests;
    for (const test of normalizedTests) {
      const identity = JSON.stringify([
        context.executionId,
        test.id,
        test.title,
        test.framework,
        test.testLevel,
        test.executionType,
        ...contextFields.slice(0, 6).map((k) => test[k]),
      ]);
      if (cases.has(identity))
        throw Error(
          "Overlapping test result in " +
            job +
            ". Keep one copy of each execution.",
        );
      cases.add(identity);
    }
    return { ...context, tests: records(normalizedTests) };
  });
  return { schema: BUNDLE_SCHEMA, ...manifest, reports };
}

export function serializeBundle(bundle) {
  const body = JSON.stringify(bundle);
  if (new TextEncoder().encode(body).byteLength > MAX_BUNDLE_BYTES)
    throw Error(
      "Combined evidence exceeds 2 MB. Split the release scope or reduce the report size.",
    );
  return body;
}

export function validateScope(data, projectId, versionId, expectedBuild = "") {
  if (
    ![BUNDLE_SCHEMA, LEGACY_SCHEMA].includes(data?.schema) ||
    data.projectId !== String(projectId) ||
    data.versionId !== String(versionId)
  ) {
    throw Error(
      "CI evidence belongs to another project or release, or has an invalid schema.",
    );
  }
  if (
    typeof data.build !== "string" ||
    !data.build.trim() ||
    !Number.isFinite(Date.parse(data.ranAt)) ||
    Date.parse(data.ranAt) > Date.now() + 300_000
  ) {
    throw Error("CI build or execution timestamp is invalid.");
  }
  if (expectedBuild && data.build !== expectedBuild)
    throw Error("Evidence build does not match the selected build.");
}

export function readShared(
  data,
  projectId,
  versionId,
  filename,
  expectedBuild,
) {
  validateScope(data, projectId, versionId, expectedBuild);
  if (data.schema === LEGACY_SCHEMA) {
    const old = parseInput(JSON.stringify({ tests: data.tests }), {
      format: "json",
      filename,
      context: { runId: data.build },
    });
    return { ...old, build: data.build, ranAt: data.ranAt, sources: [] };
  }
  if (!Array.isArray(data.reports))
    throw Error("Shared evidence is missing its reports.");
  const verified = makeSharedBundle(data, data.reports);
  serializeBundle(verified);
  const tests = verified.reports.flatMap((source, index) =>
    parseInput(JSON.stringify({ tests: source.tests }), {
      format: "json",
      filename,
      context: { runId: source.executionId },
    }).tests.map((t) => ({
      ...t,
      id: index + 1 + "-" + t.id,
      caseId: t.id,
      evidenceSource: source.provider,
      evidenceJob: source.job,
      evidenceBuild: source.build,
      evidenceAt: source.ranAt,
    })),
  );
  return {
    tests,
    filename,
    requirements: [],
    format: "json",
    formatName: "Combined evidence",
    warnings: [],
    build: verified.build,
    ranAt: verified.ranAt,
    sources: verified.reports,
  };
}
