import {
  makeSharedBundle,
  readShared,
  serializeBundle,
  executionTime,
} from "./bundle.mjs";

export const RUN_SCHEMA = "release-evidence/3";
export const MAX_RUN_ATTACHMENTS = 100;
export const MAX_RELEASE_BYTES = 8_000_000;
const jobKey = ({ provider, job }) =>
  JSON.stringify([provider.trim().toLowerCase(), job.trim().toLowerCase()]);

// Canonical content makes reuploads insensitive to JSON property and case order.
export function canonical(value) {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object")
    return "{" + Object.keys(value).filter((key) => value[key] !== undefined).sort().map(
      (key) => JSON.stringify(key) + ":" + canonical(value[key]),
    ).join(",") + "}";
  return JSON.stringify(value) ?? "null";
}

function expectedJobs(jobs = []) {
  if (!Array.isArray(jobs) || jobs.length > 200)
    throw Error("Expected jobs must be a list of at most 200 jobs.");
  const seen = new Set();
  return jobs.map((job) => {
    if (!job || !["provider", "job"].every(
      (key) => typeof job[key] === "string" && job[key].trim() &&
        job[key].length <= 180 && !/[\u0000-\u001f]/.test(job[key]),
    )) throw Error("Each expected job needs a source and job name.");
    const identity = jobKey(job);
    if (seen.has(identity)) throw Error("Duplicate expected job.");
    seen.add(identity);
    const result = { provider: job.provider.trim(), job: job.job.trim() };
    if (job.dueAt !== undefined) {
      if (typeof job.dueAt !== "string" ||
          !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(job.dueAt) ||
          !Number.isFinite(Date.parse(job.dueAt)))
        throw Error("Expected job deadlines need ISO timestamps with a timezone.");
      result.dueAt = new Date(job.dueAt).toISOString();
    }
    return result;
  }).sort((a, b) => jobKey(a).localeCompare(jobKey(b)));
}

export function makeRun(scope, reports) {
  const allowedScope = new Set([
    "schema", "projectId", "versionId", "build", "ranAt",
    "buildStartedAt", "expectedJobs", "reports",
  ]);
  if (!scope || Object.keys(scope).some((key) => !allowedScope.has(key)))
    throw Error("Run metadata contains unsupported fields.");
  const started = executionTime(scope.buildStartedAt);
  if (!Array.isArray(reports) || !reports.length || reports.length > 200)
    throw Error("A run needs 1 to 200 reports.");
  const identities = new Set();
  let total = 0;
  const normalized = reports.map((source) => {
    const allowedSource = new Set([
      "provider", "job", "executionId", "attempt", "build", "ranAt", "format", "tests",
    ]);
    if (!source || Object.keys(source).some((key) => !allowedSource.has(key)))
      throw Error("Report metadata contains unsupported fields.");
    const attempt = source.attempt ?? 1;
    if (!Number.isSafeInteger(attempt) || attempt < 1 || attempt > 10_000)
      throw Error("Attempt must be an integer from 1 to 10,000.");
    const report = makeSharedBundle(scope, [source]).reports[0];
    if (Date.parse(report.ranAt) < Date.parse(started))
      throw Error("A report cannot execute before its build started.");
    const identity = canonical([jobKey(report), attempt]);
    if (identities.has(identity)) throw Error("Duplicate job attempt in a run.");
    identities.add(identity);
    total += report.tests.length;
    if (total > 10_000) throw Error("A run exceeds 10,000 test cases.");
    report.tests.sort((a, b) => canonical(a).localeCompare(canonical(b)));
    return { ...report, attempt };
  }).sort((a, b) => canonical([jobKey(a), a.attempt]).localeCompare(
    canonical([jobKey(b), b.attempt]),
  ));
  const first = makeSharedBundle(scope, [normalized[0]]);
  const result = {
    schema: RUN_SCHEMA,
    projectId: first.projectId,
    versionId: first.versionId,
    build: first.build,
    ranAt: first.ranAt,
    buildStartedAt: started,
    expectedJobs: expectedJobs(scope.expectedJobs),
    reports: normalized,
  };
  serializeBundle(result);
  return result;
}

export function readEvidence(data, projectId, versionId, filename, build = "") {
  if (data?.schema !== RUN_SCHEMA)
    return readShared(data, projectId, versionId, filename, build);
  return reconcileRuns([data], projectId, versionId, build).file;
}

export function reconcileRuns(inputs, projectId, versionId, selectedBuild = "") {
  if (!Array.isArray(inputs) || !inputs.length || inputs.length > MAX_RUN_ATTACHMENTS)
    throw Error("A release needs 1 to 100 run attachments. Archive older builds privately.");
  let bytes = 0;
  const groups = new Map();
  for (const input of inputs) {
    if (input?.schema !== RUN_SCHEMA ||
        input.projectId !== String(projectId) ||
        input.versionId !== String(versionId))
      throw Error("Run belongs to another project or release, or has an invalid schema.");
    const run = makeRun(input, input.reports);
    bytes += new TextEncoder().encode(serializeBundle(run)).byteLength;
    if (bytes > MAX_RELEASE_BYTES) throw Error("Release evidence exceeds 8 MB.");
    if (!groups.has(run.build)) groups.set(run.build, []);
    groups.get(run.build).push(run);
  }
  const builds = [...groups].map(([build, runs]) => ({
    build,
    buildStartedAt: runs.map((r) => r.buildStartedAt).sort()[0],
  })).sort((a, b) =>
    b.buildStartedAt.localeCompare(a.buildStartedAt) || a.build.localeCompare(b.build),
  );
  const build = selectedBuild || builds[0].build;
  const runs = groups.get(build);
  if (!runs) throw Error("No evidence matches the selected build.");
  const warnings = [];
  if (build !== builds[0].build)
    warnings.push("An earlier build is selected. Confirm the intended release build.");
  const plans = [...new Set(runs.map((r) => canonical(r.expectedJobs)))].sort();
  const starts = new Set(runs.map((r) => r.buildStartedAt));
  if (starts.size !== 1) warnings.push("Conflicting build start times. Verify the build identity.");
  if (plans.length !== 1) warnings.push("Expected job plans conflict for this build.");
  const plan = JSON.parse(plans[0]);
  if (!plan.length) warnings.push("Expected jobs are unconfigured. Completeness cannot be verified.");
  const attempts = new Map();
  let duplicates = 0;
  for (const run of runs) {
    for (const source of run.reports) {
      const identity = canonical([jobKey(source), source.attempt]);
      if (!attempts.has(identity)) attempts.set(identity, new Map());
      const variants = attempts.get(identity);
      const signature = canonical(source);
      if (variants.has(signature)) duplicates++;
      variants.set(signature, source);
    }
  }
  const jobs = new Map();
  for (const variants of attempts.values()) {
    const sources = [...variants.values()].sort((a, b) =>
      canonical(a).localeCompare(canonical(b)),
    );
    const source = sources[0];
    const identity = jobKey(source);
    if (!jobs.has(identity)) jobs.set(identity, []);
    jobs.get(identity).push({
      source,
      variants: sources,
      conflict: sources.length > 1,
    });
  }
  const active = [];
  const history = [];
  for (const [identity, entries] of [...jobs].sort(([a], [b]) => a.localeCompare(b))) {
    entries.sort((a, b) => b.source.attempt - a.source.attempt);
    const latest = entries[0];
    active.push(...latest.variants);
    if (entries.some((entry) => entry.conflict))
      warnings.push("Conflicting results for a job attempt. All conflicting current results are visible.");
    for (const entry of entries) {
      for (const source of entry.variants) {
        history.push({
          provider: source.provider,
          job: source.job,
          executionId: source.executionId,
          attempt: source.attempt,
          ranAt: source.ranAt,
          state: entry.conflict ? "Conflict" : entry === latest ? "Current" : "Superseded",
          passed: source.tests.filter((t) => t.status === "Passed").length,
          failed: source.tests.filter((t) => t.status === "Failed").length,
          total: source.tests.length,
          requirements: [...new Set(source.tests.flatMap((t) => t.requirement_ids))],
          identity,
        });
      }
    }
  }
  const completeness = plan.map((expected) => {
    const latest = jobs.get(jobKey(expected))?.[0];
    const due = Date.parse(expected.dueAt);
    const ran = Date.parse(latest?.source.ranAt);
    const state = !latest
      ? Number.isFinite(due) && Date.now() > due ? "Late" : "Missing"
      : Number.isFinite(due) && ran > due ? "Arrived late" : "Received";
    if (!latest) warnings.push(state + " job · " + expected.provider + " / " + expected.job);
    if (state === "Arrived late")
      warnings.push("Late evidence · " + expected.provider + " / " + expected.job);
    return { ...expected, state };
  });
  if (plan.length && [...jobs.keys()].some((key) =>
    !plan.some((expected) => jobKey(expected) === key),
  )) warnings.push("Unexpected job outside the expected plan. Review the evidence issue.");
  const ranAt = active.map((s) => s.ranAt).sort().at(-1);
  const parts = active.map((source, i) => {
    const combined = makeSharedBundle(
      { projectId: String(projectId), versionId: String(versionId), build, ranAt },
      [source],
    );
    return readShared(combined, projectId, versionId, "Shared job " + (i + 1));
  });
  const file = {
    filename: "Shared runs",
    format: "json",
    formatName: "Incremental evidence",
    tests: parts.flatMap((part, i) => part.tests.map((t) => ({
      ...t, id: (i + 1) + "-" + t.id,
    }))),
    requirements: [],
    warnings: [...new Set(warnings)],
    ingestionWarnings: [...new Set(warnings)],
    build,
    ranAt,
    sources: active,
    history,
    jobs: completeness,
    expectedJobs: plan,
    duplicates,
    buildStartedAt: builds.find((b) => b.build === build).buildStartedAt,
  };
  if (file.tests.length > 10_000) throw Error("Release evidence exceeds 10,000 active cases.");
  return { file, builds, build, ranAt };
}
