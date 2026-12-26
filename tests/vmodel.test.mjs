import test from "node:test";
import assert from "node:assert/strict";
import { makeBundle } from "../scripts/ci.mjs";
import { analyze, reportHTML, reportMarkdown } from "../ui/evidence.mjs";
import { parseInput } from "../ui/formats.mjs";
import { baseline, readBundle } from "../ui/jira.mjs";
import { applyPlan, LEVELS, matrix, plan } from "../ui/vmodel.mjs";

const check = (title, fn) => test("[DEMO-6] " + title, fn);
const issue = (key, labels = []) => ({
  key,
  fields: {
    labels,
    priority: { name: "Medium" },
    status: { statusCategory: { key: "done" } },
  },
});
const result = (id, level, mode, status = "Passed", key = "DEMO-6") => ({
  id,
  title: "Test " + id,
  status,
  test_level: level,
  execution_type: mode,
  requirement_ids: key,
});
const tests = (...items) =>
  parseInput(JSON.stringify(items), { filename: "checked.json" }).tests;

check(
  "Keep old evidence unclassified and honor explicit imported metadata",
  () => {
    const [legacy, tagged, explicit] = parseInput(
      "id,title,status,test_level,execution_type\na,Legacy,passed,,\nb,[level:unit] [mode:auto] Check,passed,,\nc,Check,passed,SIT,Manual",
      { filename: "test.csv" },
    ).tests;
    assert.deepEqual(
      [legacy.testLevel, legacy.executionType],
      ["Unclassified", "Unspecified"],
    );
    assert.deepEqual(
      [tagged.testLevel, tagged.executionType],
      ["Unit", "Automated"],
    );
    assert.deepEqual(
      [explicit.testLevel, explicit.executionType],
      ["System integration (SIT)", "Manual"],
    );
    const context = { testLevel: "system", executionType: "automated" };
    const [override] = parseInput(
      JSON.stringify([result("1", "uat", "manual")]),
      { context },
    ).tests;
    assert.equal(override.testLevel, "Acceptance (UAT)");
    assert.equal(override.executionType, "Manual");
    assert.throws(
      () => tests(result("2", "bad", "manual")),
      /Unknown testLevel/,
    );
    assert.throws(
      () =>
        tests({
          ...result("3", "unit", "manual"),
          title: "[level:e2e] Conflict",
        }),
      /Conflicting testLevel/,
    );
  },
);

check(
  "[level:integration] Preserve metadata through XML and CI bundle round trip",
  async () => {
    const runAt = new Date().toISOString();
    const env = {
      JIRA_PROJECT_ID: "81100",
      JIRA_VERSION_ID: "82200",
      BUILD_ID: "trial",
      EVIDENCE_RUN_AT: runAt,
      EVIDENCE_CONTEXT: JSON.stringify({
        "examples/junit.xml": {
          testLevel: "integration",
          executionType: "automated",
        },
        "qa/sit-manual-template.csv": { testLevel: "unit" },
      }),
    };
    const bundle = JSON.parse(
      await makeBundle(
        ["examples/junit.xml", "qa/sit-manual-template.csv"],
        env,
      ),
    );
    const parsed = readBundle(bundle, 81100, 82200, "metadata.json").tests;
    assert.ok(
      parsed.some(
        (t) => t.testLevel === "Integration" && t.executionType === "Automated",
      ),
    );
    assert.ok(
      parsed.some(
        (t) =>
          t.testLevel === "System integration (SIT)" &&
          t.executionType === "Manual" &&
          t.status === "Skipped",
      ),
    );
    const xml =
      '<testsuite><properties><property name="test_level" value="unit"/></properties><testcase name="[DEMO-6] [mode:auto] Example"/></testsuite>';
    assert.equal(
      parseInput(xml, { filename: "test.xml" }).tests[0].testLevel,
      "Unit",
    );
    await assert.rejects(
      makeBundle(["examples/junit.xml"], env),
      /exact input paths/,
    );
  },
);

check(
  "Manual and automated SIT requirements must both pass on the same Jira issue",
  () => {
    const scope = baseline([
      issue("DEMO-6", ["rek-require-sit-manual", "rek-require-sit-automated"]),
      issue("DEMO-7"),
    ]);
    const auto = result("a", "sit", "auto");
    const manual = result("m", "sit", "manual");
    const wrongIssue = result("b", "sit", "manual", "Passed", "DEMO-7");
    for (const [items, status, missing] of [
      [[auto, wrongIssue], "Missing", ["Manual"]],
      [[auto, { ...manual, status: "NotExecuted" }, wrongIssue], "Review", []],
      [[auto, { ...manual, status: "Failed" }, wrongIssue], "Failed", []],
      [[auto, manual, wrongIssue], "Passed", []],
    ]) {
      const run = analyze(tests(...items), [], scope);
      const model = applyPlan(run);
      const cell = model.issues[0].cells.find((c) => c.row.id === "sit");
      assert.equal(cell.status, status);
      assert.deepEqual(cell.missing, missing);
      assert.equal(model.planned, 1);
      assert.equal(model.satisfied, Number(status === "Passed"));
      if (status !== "Passed") assert.equal(run.status, "REVIEW");
    }
  },
);

check(
  "All six levels are measurable and required coverage excludes unclassified tests",
  () => {
    const scope = baseline([issue("DEMO-6")]);
    const run = analyze(
      tests(
        ...LEVELS.map(([id]) => result(id, id, "Automated")),
        result("old", "", ""),
      ),
      [],
      scope,
    );
    const model = matrix(run, true);
    assert.equal(model.represented, 6);
    assert.equal(model.planned, 6);
    assert.equal(model.satisfied, 6);
    const incomplete = applyPlan(
      analyze(tests(result("old", "", "")), [], scope),
      true,
    );
    assert.equal(incomplete.satisfied, 0);
    assert.equal(incomplete.rows.at(-1).total, 1);
    assert.equal(plan(["rek-require-wrong"]).invalidPlan[0], "wrong");
    for (const exp of [
      reportHTML(run, { model }),
      reportMarkdown(run, { model }),
    ]) {
      assert.match(exp, /V-model coverage/);
      assert.match(exp, /6 of 6 required/);
      assert.match(exp, /Unclassified/);
    }
  },
);
