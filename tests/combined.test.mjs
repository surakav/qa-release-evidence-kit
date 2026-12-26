import test from "node:test";
import assert from "node:assert/strict";
import {
  makeSharedBundle,
  readShared,
  serializeBundle,
} from "../ui/bundle.mjs";
import { parseInput } from "../ui/formats.mjs";
import { analyze, reportHTML, reportMarkdown } from "../ui/evidence.mjs";
import { assess, baseline, refineSharedScope } from "../ui/jira.mjs";
import { applyPlan } from "../ui/vmodel.mjs";
const now = new Date().toISOString();
const scope = {
  projectId: "81100",
  versionId: "82200",
  build: "demo-build",
  ranAt: now,
};
const job = (
  provider,
  id,
  level,
  mode = "automated",
  status = "Passed",
  requirement_ids = "DEMO-6",
) => ({
  provider,
  job: id,
  executionId: "run-" + id,
  build: scope.build,
  ranAt: now,
  format: "Generic test JSON",
  tests: [
    {
      id,
      title: "Test " + id,
      status,
      test_level: level,
      execution_type: mode,
      requirement_ids,
    },
  ],
});
const releaseIssue = {
  key: "DEMO-6",
  fields: {
    priority: { name: "Medium" },
    labels: [
      "rek-require-unit",
      "rek-require-integration",
      "rek-require-system",
      "rek-require-sit-automated",
      "rek-require-sit-manual",
      "rek-require-e2e",
      "rek-require-uat",
    ],
    status: { statusCategory: { key: "done" } },
  },
};
const inputs = [
  job("Jenkins", "unit", "unit"),
  job("GitHub Actions", "integration", "integration"),
  job("GitLab CI", "system", "system"),
  job("Azure Pipelines", "sit", "sit"),
  job("Manual", "sit-review", "sit", "manual"),
  job("Local runner", "e2e", "e2e"),
  job("Manual", "uat", "uat", "manual"),
];
const decode = (b) =>
  readShared(b, scope.projectId, scope.versionId, "evidence.json", scope.build);
test("Combines seven sources into passing coverage at six levels on one visible issue", () => {
  const bundle = makeSharedBundle(scope, inputs);
  const loaded = decode(JSON.parse(serializeBundle(bundle)));
  assert.equal(loaded.tests.length, 7);
  for (const [i, t] of loaded.tests.entries()) {
    assert.equal(t.evidenceSource, inputs[i].provider);
    assert.equal(t.caseId, inputs[i].tests[0].id);
    assert.equal(t.runId, inputs[i].executionId);
    assert.equal(t.evidenceJob, inputs[i].job);
    assert.equal(t.evidenceAt, now);
    assert.equal(t.evidenceBuild, scope.build);
  }
  const run = analyze(loaded.tests, [], baseline([releaseIssue]));
  const model = applyPlan(run);
  assert.equal(run.status, "READY FOR REVIEW");
  assert.equal(model.represented, 6);
  assert.equal(model.satisfied, 6);
  assert.equal(model.planned, 6);
});
test("Rejects wrong project, Fix Version, and build", () => {
  const bundle = makeSharedBundle(scope, inputs);
  for (const patch of [
    { projectId: "80000" },
    { versionId: "82000" },
    { build: "other" },
    { schema: "release-evidence/999" },
  ])
    assert.throws(
      () => decode({ ...bundle, ...patch }),
      /project or release|build does not match/,
    );
  assert.throws(
    () => makeSharedBundle(scope, [{ ...inputs[0], build: "other" }]),
    /same build|must belong/,
  );
});
test("Rejects same-job reruns and overlapping test executions", () => {
  const first = inputs[0];
  assert.throws(
    () => makeSharedBundle(scope, [first, { ...first, executionId: "rerun" }]),
    /multiple attempts/,
  );
  assert.throws(
    () => makeSharedBundle(scope, [first, { ...first, job: "republished" }]),
    /Overlapping test result/,
  );
});
test("Leaves failures and a missing manual SIT result visible", () => {
  const incoming = inputs
    .filter((j) => j.job !== "sit-review")
    .map((j) =>
      j.job === "e2e"
        ? { ...j, tests: [{ ...j.tests[0], status: "Failed" }] }
        : j,
    );
  const cases = decode(makeSharedBundle(scope, incoming)).tests;
  const run = analyze(cases, [], baseline([releaseIssue]));
  const coverage = applyPlan(run);
  assert.equal(
    coverage.issues[0].cells.find((c) => c.row.id === "sit").status,
    "Missing",
  );
  assert.equal(run.counts.Failed, 1);
  assert.equal(run.status, "REVIEW");
});
test("Restricted Jira links are withheld from the shared dashboard and exports", () => {
  const publicTest = inputs[0];
  const hidden = job(
    "Manual",
    "restricted",
    "uat",
    "manual",
    "Passed",
    "DEMO-99",
  );
  hidden.tests[0].title = "Restricted details";
  const loaded = decode(makeSharedBundle(scope, [publicTest, hidden]));
  const safe = refineSharedScope(loaded, [releaseIssue]);
  assert.equal(safe.excluded, 1);
  const view = assess(analyze(safe.tests, [], baseline([releaseIssue])), {
    ci: { file: safe, build: scope.build, ranAt: now },
    age: 7,
  });
  assert.equal(view.tests.length, 1);
  assert.equal(view.status, "REVIEW");
  assert.match(reportHTML(view), /outside visible scope/);
  assert.doesNotMatch(reportHTML(view), /Restricted details|DEMO-99/);
});
test("Stale source time still requires review when a newer build envelope is attached", () => {
  const loaded = decode(
    makeSharedBundle(scope, [{ ...inputs[0], ranAt: "2024-01-15T10:00:00Z" }]),
  );
  const run = assess(analyze(loaded.tests, [], baseline([releaseIssue])), {
    ci: { file: loaded, build: scope.build, ranAt: now },
    age: 7,
  });
  assert.equal(run.status, "REVIEW");
  assert.ok(run.issues.some((f) => f.title.includes("older")));
});
test("Rejects XML entities and escapes hostile strings in HTML and Markdown", () => {
  assert.throws(
    () =>
      parseInput(
        '<!DOCTYPE testsuite [<!ENTITY x SYSTEM "file:///example">]><testsuite><testcase name="&x;"/></testsuite>',
        { filename: "hostile.xml" },
      ),
    /DTD|DOCTYPE|entities/i,
  );
  const hostile = job("Local", "hostile", "e2e");
  hostile.tests[0].title =
    "<img src=x onerror=alert(1)> | [click](javascript:alert(1))";
  const loaded = decode(makeSharedBundle(scope, [hostile]));
  const view = analyze(loaded.tests, [], baseline([releaseIssue]));
  assert.doesNotMatch(reportHTML(view), /<img src=x/);
  assert.match(reportHTML(view), /&lt;img/);
  const md = reportMarkdown(view);
  assert.doesNotMatch(md, /<img|(?<!\\)\[click\]\(javascript:/);
  assert.ok(md.includes("&lt;img"));
});

test("Validates build and release metadata declared in raw reports", async () => {
  const { reconcileReportScope } = await import("../ui/bundle.mjs");
  const parsed = parseInput(
    JSON.stringify({
      jira_project_id: "81100",
      jira_version_id: "82200",
      build_id: "demo-build",
      tests: [
        {
          id: "one",
          title: "Check DEMO-6",
          status: "Passed",
          build_id: "demo-build",
        },
      ],
    }),
    { filename: "meta.json" },
  );
  assert.equal(
    reconcileReportScope(parsed, { ...scope, build: "" }),
    scope.build,
  );
  assert.throws(
    () => reconcileReportScope(parsed, { ...scope, build: "unrelated" }),
    /different build/,
  );
  assert.throws(
    () => reconcileReportScope(parsed, { ...scope, versionId: "82211" }),
    /different Jira project/,
  );
  assert.throws(
    () =>
      parseInput("id,title,status,build_id\n1,A,PASS,A\n2,B,PASS,B", {
        filename: "mixed.csv",
      }),
    /more than one declared build/,
  );
});

test("CLI can combine two independently normalized jobs while retaining failed results", async (t) => {
  const { mkdtemp, rm, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { makeBundle } = await import("../scripts/ci.mjs");
  const dir = await mkdtemp(join(tmpdir(), "evidence-merge-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const junit = join(dir, "unit.xml"),
    manual = join(dir, "sit.csv");
  await writeFile(
    junit,
    '<testsuite><testcase name="[DEMO-6] Verify policy"><failure message="Private diagnostic text"/></testcase></testsuite>',
  );
  await writeFile(
    manual,
    "id,title,status,test_level,execution_type,requirement_ids\nM,Confirm handoff,Passed,sit,manual,DEMO-6",
  );
  const env = {
    JIRA_PROJECT_ID: scope.projectId,
    JIRA_VERSION_ID: scope.versionId,
    BUILD_ID: scope.build,
    EVIDENCE_RUN_AT: scope.ranAt,
  };
  const xml = await makeBundle([junit], {
    ...env,
    EVIDENCE_CONTEXT: JSON.stringify({
      [junit]: {
        provider: "Jenkins",
        job: "unit",
        testLevel: "unit",
        executionType: "automated",
      },
    }),
  });
  const csv = await makeBundle([manual], {
    ...env,
    EVIDENCE_CONTEXT: JSON.stringify({
      [manual]: { provider: "Manual", job: "sit-review" },
    }),
  });
  const a = join(dir, "a.json"),
    b = join(dir, "b.json");
  await writeFile(a, xml);
  await writeFile(b, csv);
  const merged = await makeBundle([a, b], env);
  assert.doesNotMatch(merged, /Private diagnostic text/);
  const parsed = decode(JSON.parse(merged));
  assert.deepEqual(
    parsed.tests.map((t) => t.status),
    ["Failed", "Passed"],
  );
  assert.deepEqual(
    parsed.tests.map((t) => t.evidenceSource),
    ["Jenkins", "Manual"],
  );
  await assert.rejects(
    makeBundle([a, b], { ...env, BUILD_ID: "wrong-build" }),
    /build does not match/,
  );
});
