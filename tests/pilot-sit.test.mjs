import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { upload } from "../scripts/ci.mjs";
import { jira } from "../ui/jira.mjs";
const token = "fixture-only";
const config = {
  JIRA_SITE: "https://sandbox.atlassian.net",
  JIRA_TICKET: "DEMO-5",
  JIRA_EMAIL: "fixture@example.invalid",
  JIRA_API_TOKEN: token,
};
const fixture = JSON.stringify({
  schema: "release-evidence/1",
  projectId: "81100",
  versionId: "82200",
  build: "sit-fixture",
  ranAt: new Date().toISOString(),
  tests: [
    {
      id: "single",
      title: "[DEMO-6] Synthetic transfer fixture",
      status: "Passed",
      test_level: "sit",
      execution_type: "automated",
    },
  ],
});
async function withJiraFixture(mode, task) {
  const calls = [];
  let saved = null,
    fixtureError;
  const server = createServer(async (req, res) => {
    const respond = (status, value) =>
      res
        .writeHead(status, { "Content-Type": "application/json" })
        .end(JSON.stringify(value));
    try {
      const url = new URL(req.url, "http://127.0.0.1");
      calls.push(req.method + " " + url.pathname);
      if (req.method === "GET" && url.pathname.endsWith("/issue/DEMO-5")) {
        assert.match(req.headers.authorization, /^Basic /);
        return respond(200, {
          fields: {
            project: { id: "81100" },
            labels: mode === "no label" ? [] : ["release-evidence-ci"],
          },
        });
      }
      if (
        req.method === "POST" &&
        url.pathname.endsWith("/issue/DEMO-5/attachments")
      ) {
        assert.equal(req.headers["x-atlassian-token"], "no-check");
        if (mode === "forbidden") return respond(403, {});
        const data = await new Response(Readable.toWeb(req), {
          headers: { "Content-Type": req.headers["content-type"] },
        }).formData();
        const file = data.get("file");
        assert.match(file.name, /^evidence-82200-\d+\.json$/);
        const body = await file.text();
        assert.equal(body, fixture);
        saved = {
          id: "31",
          size: file.size,
          filename: file.name,
          created: new Date().toISOString(),
        };
        return respond(200, [saved]);
      }
      if (
        req.method === "GET" &&
        url.pathname.endsWith("/attachment/content/31")
      ) {
        assert.equal(url.searchParams.get("redirect"), "false");
        return res
          .writeHead(200, { "Content-Type": "application/json" })
          .end(mode === "corrupt" ? "{}" : fixture);
      }
      if (req.method === "POST" && url.pathname.endsWith("/search/jql")) {
        assert.ok(saved);
        return respond(200, {
          issues: [{ key: "DEMO-5", fields: { attachment: [saved] } }],
        });
      }
      throw Error("Unexpected route " + url.pathname);
    } catch (e) {
      fixtureError = e;
      respond(500, {});
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const prefix = "http://127.0.0.1:" + server.address().port;
  const send = (url, init) => {
    const target = new URL(url);
    assert.equal(target.origin, config.JIRA_SITE);
    return fetch(prefix + target.pathname + target.search, init);
  };
  try {
    await task(send, calls);
    if (fixtureError) throw fixtureError;
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}
import { Readable } from "node:stream";
const check = (title, fn) => test("[DEMO-6] [level:sit] " + title, fn);
check(
  "CI uploads multipart evidence, verifies readback and the Jira viewer finds the build via simulated HTTP",
  async () => {
    await withJiraFixture("ok", async (send, calls) => {
      assert.equal(await upload(fixture, config, send, { verify: true }), 1);
      const viewer = jira((path, init) => send(config.JIRA_SITE + path, init));
      const report = await viewer.ci("81100", "82200");
      assert.equal(report.build, "sit-fixture");
      assert.deepEqual(report.file.tests[0].requirements, ["DEMO-6"]);
      assert.equal((await viewer.ci("81100", "81100")).file, undefined);
      assert.equal(calls.filter((s) => s.endsWith("/attachments")).length, 1);
    });
  },
);
check("Missing label or Jira denial stops the simulated upload", async () => {
  await withJiraFixture("no label", async (send, calls) => {
    await assert.rejects(
      upload(fixture, config, send, { verify: true }),
      /label does not match/,
    );
    assert.equal(calls.length, 1);
  });
  await withJiraFixture("forbidden", async (send, calls) => {
    await assert.rejects(
      upload(fixture, config, send, { verify: true }),
      /Upload failed \(HTTP 403\)/,
    );
    assert.equal(calls.length, 2);
  });
});
check("Changed bytes fail the simulated upload verification", async () => {
  await withJiraFixture("corrupt", async (send, calls) => {
    await assert.rejects(
      upload(fixture, config, send, { verify: true }),
      /does not match the verified bundle/,
    );
    assert.equal(calls.length, 3);
  });
});
