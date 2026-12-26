import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeBundle } from "../scripts/ci.mjs";
import { analyze } from "../ui/evidence.mjs";
import { baseline, jira } from "../ui/jira.mjs";
import { applyPlan } from "../ui/vmodel.mjs";

test("[DEMO-6] [level:integration] [mode:automated] Combine automated and manual SIT evidence for Jira coverage", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "rek-demo-6-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const automated = join(dir, "automated.xml");
  const manual = join(dir, "manual.csv");
  await Promise.all([
    writeFile(
      automated,
      `
      <testsuite name="Service handoff">
        <testcase name="[DEMO-6] [level:sit] [mode:automated] Check the service response"/>
      </testsuite>
    `,
    ),
    writeFile(
      manual,
      [
        "id,title,status,test_level,execution_type,requirement_ids",
        "SIT-M1,Review the service handoff,Passed,sit,manual,DEMO-6",
      ].join("\n"),
    ),
  ]);

  const recordedAt = new Date().toISOString();
  const env = {
    JIRA_PROJECT_ID: "81100",
    JIRA_VERSION_ID: "82200",
    BUILD_ID: "sit-integration-fixture",
    EVIDENCE_RUN_AT: recordedAt,
  };
  const issue = {
    key: "DEMO-6",
    fields: {
      summary: "Verify the service handoff",
      labels: ["rek-require-sit-automated", "rek-require-sit-manual"],
      priority: { name: "Medium" },
      status: { name: "Done", statusCategory: { key: "done" } },
    },
  };

  // Jira REST responses are fixtures. The report converters and coverage rules run normally.
  async function review(paths) {
    const body = await makeBundle(paths, env);
    const api = jira(async (path, init) => {
      if (path === "/rest/api/3/attachment/content/31?redirect=false") {
        return new Response(body, { status: 200 });
      }
      assert.equal(path, "/rest/api/3/search/jql");
      assert.equal(init.method, "POST");
      const { jql } = JSON.parse(init.body);
      if (jql.includes('labels = "release-evidence-ci"')) {
        return Response.json({
          issues: [
            {
              key: "DEMO-5",
              fields: {
                attachment: [
                  {
                    id: "31",
                    filename: "evidence-82200-fixture.json",
                    size: Buffer.byteLength(body),
                    created: recordedAt,
                  },
                ],
              },
            },
          ],
        });
      }
      assert.match(jql, /project = 81100 AND fixVersion = 82200/);
      return Response.json({ issues: [issue] });
    });
    const [scope, shared] = await Promise.all([
      api.scope("81100", "82200"),
      api.ci("81100", "82200"),
    ]);
    assert.equal(shared.key, "DEMO-5");
    assert.equal(shared.build, env.BUILD_ID);
    const run = analyze(shared.file.tests, [], baseline(scope));
    const coverage = applyPlan(run);
    const sit = coverage.issues[0].cells.find((cell) => cell.row.id === "sit");
    return { run, sit, coverage };
  }

  const partial = await review([automated]);
  assert.equal(partial.sit.status, "Missing");
  assert.deepEqual(partial.sit.missing, ["Manual"]);
  assert.equal(partial.run.status, "REVIEW");

  const complete = await review([automated, manual]);
  assert.deepEqual(
    complete.run.tests.map((result) => result.executionType),
    ["Automated", "Manual"],
  );
  assert.ok(
    complete.run.tests.every((result) =>
      result.requirements.includes("DEMO-6"),
    ),
  );
  assert.equal(complete.sit.status, "Passed");
  assert.equal(complete.sit.total, 2);
  assert.equal(complete.coverage.satisfied, 1);
  assert.equal(complete.run.status, "READY FOR REVIEW");
});
