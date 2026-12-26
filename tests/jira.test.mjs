import test from "node:test";
import assert from "node:assert/strict";
import { jira, readBundle, baseline, assess } from "../ui/jira.mjs";
import { analyze, reportHTML, reportMarkdown } from "../ui/evidence.mjs";
import { makeBundle, upload } from "../scripts/ci.mjs";
import { parseInput } from "../ui/formats.mjs";
import { SAMPLES } from "../ui/samples.mjs";

const item = {
  key: "Q2-1",
  fields: {
    summary: "Checkout",
    priority: { name: "Highest" },
    status: { statusCategory: { key: "done" } },
  },
};
const reply = (body) => ({ ok: true, json: async () => body });
const env = {
  JIRA_SITE: "https://sandbox.atlassian.net",
  JIRA_EMAIL: "qa@example.invalid",
  JIRA_API_TOKEN: "test-only",
  JIRA_TICKET: "SHOP-90",
  JIRA_PROJECT_ID: "1",
  JIRA_VERSION_ID: "44",
  BUILD_ID: "9",
  EVIDENCE_RUN_AT: new Date().toISOString(),
};
const evidence = {
  schema: "release-evidence/1",
  projectId: "1",
  versionId: "44",
  build: "9",
  ranAt: env.EVIDENCE_RUN_AT,
  tests: [{ id: "one", title: "[Q2-1] Test", status: "Passed" }],
};
test("[DEMO-6] Version paging excludes archived versions and puts open versions first", async () => {
  const api = jira(async (path) =>
    reply(
      path.includes("startAt=0")
        ? {
            values: [
              { id: "1", released: true },
              { id: "2", archived: true },
            ],
            isLast: false,
          }
        : { values: [{ id: "3", released: false }], isLast: true },
    ),
  );
  assert.deepEqual(
    (await api.versions("12")).map((v) => v.id),
    ["3", "1"],
  );
});
test("[DEMO-6] Search uses numeric IDs and follows the pagination token", async () => {
  const api = jira(async (path, options) => {
    assert.equal(path, "/rest/api/3/search/jql");
    const q = JSON.parse(options.body);
    assert.match(q.jql, /project = 1 AND fixVersion = 44/);
    return reply(
      q.nextPageToken
        ? { issues: [{ ...item, key: "Q2-2" }] }
        : { issues: [item], nextPageToken: "abc" },
    );
  });
  assert.equal((await api.scope("1", "44")).length, 2);
  await assert.rejects(api.scope("1", "44 OR 1=1"), /Invalid/);
});
test("[DEMO-6] Search errors and partial pages never become a clear result", async () => {
  await assert.rejects(
    jira(async () => ({ ok: false, status: 403 })).scope(1, 44),
    /denied/,
  );
  await assert.rejects(
    jira(async () => reply({ issues: [], isLast: false })).scope(1, 44),
    /Incomplete/,
  );
  await assert.rejects(
    jira(async () => reply({ issues: [item, item] })).scope(1, 44),
    /changing/,
  );
});
test("[DEMO-6] Latest version-specific attachment wins and the wrong tenant scope is rejected", async () => {
  const ticket = {
    key: "Q2-90",
    fields: {
      attachment: ["44", "44", "443"].map((v, i) => ({
        filename: "evidence-" + v + "-run.json",
        created: "2025-01-0" + (i + 1),
        size: 500,
        id: String(i + 1),
      })),
    },
  };
  const api = jira(async (path) => {
    if (path.endsWith("search/jql")) return reply({ issues: [ticket] });
    assert.match(path, /content\/2\?redirect=false/);
    return reply(evidence);
  });
  const { file } = await api.ci(1, 44);
  assert.equal(file.tests[0].requirements[0], "Q2-1");
  assert.throws(() => readBundle(evidence, 2, 44, "b.json"), /another project/);
  assert.throws(() => readBundle(evidence, 1, 45, "b.json"), /another project/);
  await assert.rejects(
    jira(async () =>
      reply({ issues: [ticket, { ...ticket, key: "Q2-91" }] }),
    ).ci(1, 44),
    /More than one/,
  );
});
test("[DEMO-6] Risk overrides, open issues and mandatory blocker label", () => {
  const risks = new Map([["Highest", "Low"]]);
  assert.equal(baseline([item], risks)[0].risk, "Low");
  const reqs = baseline(
    [
      {
        ...item,
        fields: { ...item.fields, status: {}, labels: ["release-blocker"] },
      },
    ],
    risks,
  );
  assert.equal(reqs[0].risk, "Critical");
  assert.equal(
    analyze(readBundle(evidence, 1, 44, "e.json").tests, [], reqs).status,
    "BLOCK",
  );
});
test("[DEMO-6] Missing, stale, changed and mismatched evidence require review", () => {
  const file = readBundle(evidence, 1, 44, "e.json");
  const ci = { file, build: "9", ranAt: env.EVIDENCE_RUN_AT };
  const run = (opts, updated) =>
    assess(
      analyze(
        file.tests,
        [],
        baseline([{ ...item, fields: { ...item.fields, updated } }]),
      ),
      { ci, age: 7, ...opts },
    );
  assert.equal(run().status, "READY FOR REVIEW");
  for (const opt of [
    { expected: "10" },
    { ci: null, expected: "9" },
    { ciError: "Denied" },
    { importError: true },
    { ci: { ...ci, ranAt: "2000-01-01" } },
  ])
    assert.equal(run(opt).status, "REVIEW");
  assert.equal(
    run({}, new Date(Date.now() + 3000).toISOString()).status,
    "REVIEW",
  );
  const meta = { notes: ["Build <b>10</b>"] };
  assert.match(reportHTML(run(), meta), /Build &lt;b&gt;/);
  assert.match(reportMarkdown(run(), meta), /Jira review scope/);
});
test("[DEMO-6] All supplied reporters produce the expected record counts", () => {
  for (const s of SAMPLES) {
    const d = parseInput(s.content, {
      filename: s.filename,
      context: s.context,
    });
    assert.equal(d.format, s.format);
    assert.equal(d.tests.length || d.requirements.length, s.expected);
  }
});
test("[DEMO-6] [level:integration] CI conversion drops failure messages, handles XML and CSV, and rejects duplicates", async () => {
  const body = await makeBundle(
    ["examples/manual.csv", "examples/junit.xml"],
    env,
  );
  assert(!body.includes("Confidential log"));
  const file = readBundle(JSON.parse(body), 1, 44, "test.json");
  assert.equal(file.tests.length, 5);
  assert.equal(file.tests[4].status, "Failed");
  await assert.rejects(
    makeBundle(["examples/manual.csv", "examples/manual.csv"], env),
    /Duplicate/,
  );
  await assert.rejects(makeBundle(["fixtures/bad.xml"], env));
});
test("[DEMO-6] [level:integration] Uploader checks project and label and posts multipart only to the configured site", async () => {
  const body = JSON.stringify(evidence);
  let sent = 0;
  const mock = async (path, init) => {
    sent++;
    assert.equal(init.redirect, "error");
    if (sent === 1)
      return reply({
        fields: { project: { id: "1" }, labels: ["release-evidence-ci"] },
      });
    assert.equal(
      path,
      "https://sandbox.atlassian.net/rest/api/3/issue/SHOP-90/attachments",
    );
    assert.equal(init.method, "POST");
    assert.equal(await init.body.get("file").text(), body);
    return reply([]);
  };
  await upload(body, env, mock);
  assert.equal(sent, 2);
  await assert.rejects(
    upload(body, { ...env, JIRA_SITE: "https://example.invalid" }, mock),
  );
  await assert.rejects(
    upload(body, env, async () =>
      reply({ fields: { project: { id: "2" }, labels: [] } }),
    ),
    /does not match/,
  );
});
