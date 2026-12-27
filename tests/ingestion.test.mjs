import test from "node:test";
import assert from "node:assert/strict";
import { makeRun, reconcileRuns, canonical } from "../ui/ingestion.mjs";
import { jira, refineSharedScope, baseline, assess } from "../ui/jira.mjs";
import { analyze, reportHTML, reportMarkdown } from "../ui/evidence.mjs";
import { makeBundle, upload } from "../scripts/ci.mjs";
import { spawnSync } from "node:child_process";

const now = new Date().toISOString();
const started = new Date(Date.now() - 3_600_000).toISOString();
const expectedJobs = ["unit", "integration", "e2e", "manual"].map((job) => ({
  provider: "Synthetic CI", job,
}));
const scope = {
  projectId: "101", versionId: "8", build: "build-new", ranAt: now,
  buildStartedAt: started, expectedJobs,
};
const issue = {
  key: "DEMO-6",
  fields: {
    priority: { name: "Highest" }, labels: [],
    status: { name: "Done", statusCategory: { key: "done" } },
  },
};
function report(job, status = "Passed", attempt = 1, patch = {}) {
  return {
    provider: "Synthetic CI", job, executionId: job + "-execution-" + attempt,
    attempt, build: scope.build, ranAt: now, format: "Generic test JSON",
    tests: [{
      id: job + "-case", title: "Verify " + job, status,
      requirement_ids: "DEMO-6", test_level: job === "manual" ? "sit" : job,
      execution_type: job === "manual" ? "manual" : "automated",
    }],
    ...patch,
  };
}
const run = (job, status, attempt, sourcePatch = {}, scopePatch = {}) =>
  makeRun({ ...scope, ...scopePatch }, [report(job, status, attempt, sourcePatch)]);
const combine = (runs, build) => reconcileRuns(runs, "101", "8", build);

test("Four standalone jobs consolidate and failed manual results remain visible", () => {
  const runs = expectedJobs.map(({ job }) => run(job, job === "manual" ? "Failed" : "Passed"));
  const result = combine(runs);
  assert.equal(result.file.tests.length, 4);
  assert.equal(result.file.jobs.filter((j) => j.state === "Received").length, 4);
  assert.equal(result.file.ingestionWarnings.length, 0);
  const review = assess(analyze(result.file.tests, [], baseline([issue])), {
    ci: result, age: 7,
  });
  assert.equal(review.counts.Failed, 1);
  assert.equal(review.status, "BLOCK");
});

test("Reuploads are idempotent and aggregation is independent of arrival order", () => {
  const inputs = expectedJobs.map(({ job }) => run(job));
  const first = combine(inputs);
  const again = combine([...inputs].reverse().concat(inputs));
  assert.deepEqual(again.file.tests, first.file.tests);
  assert.equal(again.file.duplicates, 4);
  assert.deepEqual(again.file.history, first.file.history);
  assert.equal(canonical({ b: 2, a: 1 }), canonical({ a: 1, b: 2 }));
});

test("A newer failed retry supersedes an earlier pass while retaining both attempts", () => {
  const result = combine([run("unit"), run("unit", "Failed", 2)]);
  assert.equal(result.file.tests.length, 1);
  assert.equal(result.file.tests[0].status, "Failed");
  assert.deepEqual(result.file.history.map((h) => h.state), ["Current", "Superseded"]);
  assert.equal(result.file.history[1].passed, 1);
  const recovery = combine([run("unit", "Failed"), run("unit", "Passed", 2)]);
  assert.equal(recovery.file.tests[0].status, "Passed");
  assert.equal(recovery.file.history[1].failed, 1);
});

test("Changed results with the same attempt are conflicts and cannot conceal a failure", () => {
  const result = combine([run("unit"), run("unit", "Failed")]);
  assert.equal(result.file.tests.length, 2);
  assert.equal(result.file.tests.filter((t) => t.status === "Failed").length, 1);
  assert.match(result.file.ingestionWarnings.join(" "), /Conflicting results/);
  assert.ok(result.file.history.every((h) => h.state === "Conflict"));
});

test("The newest build cannot inherit jobs or passing cases from an older build", () => {
  const previous = {
    ...scope, build: "build-old",
    buildStartedAt: new Date(Date.now() - 86_400_000).toISOString(),
  };
  const old = makeRun(previous, [
    report("unit", "Passed", 1, { build: previous.build }),
    report("integration", "Passed", 1, { build: previous.build }),
  ]);
  const result = combine([run("e2e", "Failed"), old]);
  assert.equal(result.build, "build-new");
  assert.equal(result.file.tests.length, 1);
  assert.equal(result.file.tests[0].status, "Failed");
  assert.equal(result.file.jobs.filter((j) => j.state === "Missing").length, 3);
  const history = combine([run("e2e", "Failed"), old], "build-old");
  assert.equal(history.file.tests.length, 2);
  assert.match(history.file.ingestionWarnings.join(" "), /earlier build/);
  assert.throws(() => combine([old], "unknown-build"), /selected build/);
});

test("Missing jobs, late evidence and conflicting plans require review", () => {
  const dueAt = new Date(Date.now() - 1_800_000).toISOString();
  const latePlan = expectedJobs.map((j) => ({ ...j, dueAt }));
  const late = combine([run("unit", "Passed", 1, {}, { expectedJobs: latePlan })]);
  assert.equal(late.file.jobs.find((j) => j.job === "unit").state, "Arrived late");
  assert.equal(late.file.jobs.find((j) => j.job === "manual").state, "Late");
  const conflict = combine([run("unit"), run("e2e", "Passed", 1, {}, { expectedJobs: [] })]);
  assert.match(conflict.file.ingestionWarnings.join(" "), /plans conflict/);
  const unplanned = combine([run("unit", "Passed", 1, {}, { expectedJobs: [] })]);
  assert.match(unplanned.file.ingestionWarnings.join(" "), /unconfigured/);
});

test("Reject cross-release scope, invalid attempts, future or incompatible build times and malformed plans", () => {
  assert.throws(() => combine([{ ...run("unit"), projectId: "102" }]), /another project/);
  assert.throws(() => combine([{ ...run("unit"), versionId: "9" }]), /another project/);
  for (const attempt of [0, -1, 1.5, "2", 10_001])
    assert.throws(() => run("unit", "Passed", attempt), /Attempt/);
  assert.throws(() => run("unit", "Passed", 1, {}, {
    buildStartedAt: new Date(Date.now() + 600_000).toISOString(),
  }), /timestamp|execution time/);
  assert.throws(() => run("unit", "Passed", 1, { ranAt: started }, {
    buildStartedAt: now,
  }), /before its build/);
  assert.throws(() => run("unit", "Passed", 1, {}, {
    expectedJobs: [expectedJobs[0], expectedJobs[0]],
  }), /Duplicate expected/);
  assert.throws(() => run("unit", "Passed", 1, {}, {
    expectedJobs: [{ ...expectedJobs[0], dueAt: "tomorrow" }],
  }), /deadlines/);
  const conflict = combine([run("unit"), run("e2e", "Passed", 1, {}, {
    buildStartedAt: new Date(Date.now() - 7_200_000).toISOString(),
  })]);
  assert.match(conflict.file.ingestionWarnings.join(" "), /Conflicting build start/);
});

test("Restricted tests and their history are withheld from dashboard data and exports", () => {
  const secret = report("manual", "Failed", 1, {
    job: "Restricted job details",
    tests: [{ id: "hidden", title: "Restricted result details", status: "Failed",
      requirement_ids: "DEMO-99" }],
  });
  const file = refineSharedScope(combine([
    run("unit"), makeRun(scope, [secret]),
  ]).file, [issue]);
  assert.equal(file.tests.length, 1);
  assert.equal(file.history.length, 1);
  assert.equal(file.excluded, 1);
  const review = analyze(file.tests, [], baseline([issue]));
  for (const output of [reportHTML(review), reportMarkdown(review), JSON.stringify(file)]) {
    assert.doesNotMatch(output, /Restricted result details|Restricted job details|DEMO-99/);
  }
});

function jiraFixture() {
  const attachments = [];
  const bodies = new Map();
  let posts = 0;
  const response = (value) => ({
    ok: true, json: async () => value,
    text: async () => typeof value === "string" ? value : JSON.stringify(value),
  });
  const request = async (url, init = {}) => {
    if (url.includes("/issue/DEMO-5?")) {
      const current = attachments.map((a) => ({ ...a }));
      await Promise.resolve();
      return response({ fields: {
        project: { id: "101" }, labels: ["release-evidence-ci"], attachment: current,
      } });
    }
    if (url.endsWith("/attachments")) {
      posts++;
      const file = init.body.get("file");
      const saved = {
        id: String(posts), filename: file.name,
        size: file.size, created: new Date().toISOString(),
      };
      bodies.set(saved.id, JSON.parse(await file.text()));
      attachments.push(saved);
      return response([saved]);
    }
    if (url.includes("/attachment/content/")) {
      const id = url.split("/content/")[1].split("?")[0];
      return response(bodies.get(id));
    }
    if (url.endsWith("/search/jql"))
      return response({ issues: [{ key: "DEMO-5", fields: { attachment: attachments } }] });
    throw Error("Unexpected synthetic Jira request.");
  };
  return { request, attachments, bodies, posts: () => posts };
}
const auth = {
  JIRA_SITE: "https://sandbox.atlassian.net",
  JIRA_TICKET: "DEMO-5", JIRA_EMAIL: "fixture@example.invalid",
  JIRA_API_TOKEN: "fixture-only",
};

test("Concurrent independent uploads, readback and dashboard refresh retain all four jobs", async () => {
  const fixture = jiraFixture();
  await Promise.all(expectedJobs.map(({ job }) =>
    upload(JSON.stringify(run(job, job === "e2e" ? "Failed" : "Passed")),
      auth, fixture.request, { verify: true }),
  ));
  assert.equal(fixture.posts(), 4);
  const current = await jira(fixture.request).ci("101", "8");
  assert.equal(current.file.tests.length, 4);
  assert.equal(current.file.tests.filter((t) => t.status === "Failed").length, 1);
  const body = JSON.stringify(run("unit"));
  await upload(body, auth, fixture.request, { verify: true });
  assert.equal(fixture.posts(), 4);
});

test("Simultaneous identical retries may append twice but stay logically idempotent", async () => {
  const fixture = jiraFixture();
  const body = JSON.stringify(run("unit"));
  await Promise.all([upload(body, auth, fixture.request), upload(body, auth, fixture.request)]);
  const current = await jira(fixture.request).ci("101", "8");
  assert.equal(current.file.tests.length, 1);
  assert.equal(current.file.history.length, 1);
});

test("A bad attachment flags the review while retaining verified failed evidence", async () => {
  const fixture = jiraFixture();
  await upload(JSON.stringify(run("unit", "Failed")), auth, fixture.request);
  fixture.attachments.push({
    id: "99", filename: "evidence-8-run-malformed.json",
    size: 20, created: now,
  });
  fixture.bodies.set("99", { schema: "bad" });
  const result = await jira(fixture.request).ci("101", "8");
  assert.equal(result.file.tests[0].status, "Failed");
  assert.match(result.file.ingestionWarnings.join(" "), /could not be read/);
});

test("CLI uses the incremental contract across report formats without credentials for conversion", async () => {
  const body = await makeBundle(["examples/junit.xml", "examples/manual.csv"], {
    JIRA_PROJECT_ID: "101", JIRA_VERSION_ID: "8", BUILD_ID: scope.build,
    EVIDENCE_RUN_AT: now, EVIDENCE_MODE: "incremental",
    EVIDENCE_BUILD_STARTED_AT: started,
    EVIDENCE_EXPECTED_JOBS: "[]", EVIDENCE_SOURCE: "Local",
    EVIDENCE_EXECUTION_ID: "local-run",
  });
  const result = combine([JSON.parse(body)]);
  assert.equal(result.file.sources.length, 2);
  assert.ok(result.file.tests.length > 2);
  assert.throws(() => combine(Array(101).fill(run("unit"))), /1 to 100/);
});

test("A retry after Jira accepted a request reuses the saved run after response loss", async () => {
  const fixture = jiraFixture();
  let loseResponse = true;
  const transport = async (url, init) => {
    const response = await fixture.request(url, init);
    if (url.endsWith("/attachments") && loseResponse) {
      loseResponse = false;
      throw Error("Synthetic response loss.");
    }
    return response;
  };
  const body = JSON.stringify(run("unit"));
  await assert.rejects(upload(body, auth, transport), /response loss/);
  assert.equal(await upload(body, auth, transport), 1);
  assert.equal(fixture.posts(), 1);
});

test("Unreadable or conflicting existing copies and denied permissions stop before posting", async () => {
  const fixture = jiraFixture();
  const body = JSON.stringify(run("unit"));
  await upload(body, auth, fixture.request);
  fixture.attachments.push({ ...fixture.attachments[0], id: "99" });
  fixture.bodies.set("99", { invalid: true });
  await assert.rejects(upload(body, auth, fixture.request), /conflicts/);
  assert.equal(fixture.posts(), 1);
  let requests = 0;
  await assert.rejects(upload(body, auth, async () => {
    requests++;
    return { ok: false, status: 403 };
  }), /lookup failed/);
  assert.equal(requests, 1);
  await assert.rejects(upload(body, { ...auth, JIRA_CLOUD_ID: "-".repeat(36) },
    fixture.request), /scoped tokens/);
});

test("Malformed run metadata and release limits block incomplete consolidation", async () => {
  assert.throws(() => makeRun({ ...scope, unsupported: "value" }, [report("unit")]),
    /unsupported/);
  assert.throws(() => makeRun(scope, [{ ...report("unit"), unsupported: "value" }]),
    /unsupported/);
  const fixture = jiraFixture();
  fixture.attachments.push({
    id: "90", filename: "evidence-8-run-oversized.json",
    size: 2_000_001, created: now,
  });
  await assert.rejects(jira(fixture.request).ci("101", "8"), /release limits/);
});

test("CLI failures omit private report paths, credentials and exception stacks", () => {
  const sentinel = "synthetic-sensitive-marker";
  const result = spawnSync(process.execPath,
    ["scripts/ci.mjs", "--upload", sentinel + ".xml"], {
      encoding: "utf8",
      env: {
        ...process.env, ...auth, JIRA_API_TOKEN: sentinel,
        JIRA_PROJECT_ID: "101", JIRA_VERSION_ID: "8",
        BUILD_ID: scope.build, EVIDENCE_RUN_AT: now,
      },
    });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Evidence operation failed/);
  assert.doesNotMatch(result.stdout + result.stderr, /synthetic-sensitive-marker|Error:|file:\/\//);
});

test("Incremental uploads strip unsupported raw test fields before transfer", async () => {
  const fixture = jiraFixture();
  const input = run("unit");
  input.reports[0].tests[0].rawFailure = "synthetic-private-diagnostic";
  await upload(JSON.stringify(input), auth, fixture.request, { verify: true });
  assert.doesNotMatch(JSON.stringify([...fixture.bodies.values()]),
    /rawFailure|synthetic-private-diagnostic/);
});
