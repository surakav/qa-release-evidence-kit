import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { makeRun } from "../ui/ingestion.mjs";

const now = new Date().toISOString();
const started = new Date(Date.now() - 3_600_000).toISOString();
const plan = ["unit", "integration", "e2e", "manual"].map((job) => ({
  provider: "Synthetic CI", job,
}));
function make(job, { status = "Passed", attempt = 1, build = "current",
    buildStartedAt = started } = {}) {
  return makeRun({
    projectId: "101", versionId: "8", build, ranAt: now,
    buildStartedAt, expectedJobs: plan,
  }, [{
    provider: "Synthetic CI", job, executionId: job + "-" + attempt, attempt,
    build, ranAt: now, format: "Generic test JSON",
    tests: [{
      id: job, title: "Verify " + job, status, requirement_ids: "OPS-4",
      test_level: job === "manual" ? "sit" : job,
      execution_type: job === "manual" ? "manual" : "automated",
    }],
  }]);
}
async function host(page, runs = [], denied = false) {
  await page.addInitScript(({ runs, denied }) => {
    window.productReads = 0;
    window.__bridge = {
      callBridge: async (name, data) => {
        if (name === "getContext")
          return { extension: { project: { id: "101", key: "OPS" } } };
        if (name !== "fetchProduct") return;
        window.productReads++;
        const attachment = data.restPath.includes("/attachment/content/");
        const index = attachment
          ? Number(data.restPath.split("/content/")[1].split("?")[0]) - 1 : -1;
        const result = attachment ? runs[index]
          : data.restPath.includes("/version?")
            ? { values: [{ id: "8", name: "Synthetic release" }], isLast: true }
            : data.fetchRequestInit.body.includes("labels =")
              ? { issues: [{ key: "OPS-7", fields: {
                  attachment: runs.map((run, i) => ({
                    id: String(i + 1), filename: "evidence-8-run-" + i + ".json",
                    created: run.ranAt, size: JSON.stringify(run).length,
                  })),
                } }] }
              : { issues: [{
                  key: "OPS-4", fields: {
                    summary: "Fictional checkout", priority: { name: "Highest" },
                    status: { name: "Done", statusCategory: { key: "done" } },
                  },
                }] };
        return {
          status: denied ? 403 : 200,
          body: attachment ? btoa(JSON.stringify(result)) : JSON.stringify(result),
          isAttachment: attachment, headers: { "content-type": "application/json" },
        };
      },
    };
  }, { runs, denied });
  await page.goto(pathToFileURL("static/index.html").href);
}

test("A user with denied Jira access can finish the fictional first-use tour within five minutes", async ({ page }) => {
  const began = Date.now();
  await host(page, [], true);
  await expect(page.locator("#loading")).toContainText("access denied");
  await page.click("#trySample");
  await expect(page.locator("#total")).toHaveText("20");
  await expect(page.locator("#demoTag")).toBeVisible();
  await expect(page.locator("#vmSummary")).toContainText("6 of 6");
  const reads = await page.evaluate(() => window.productReads);
  await page.locator('nav a[href="#evidence"]').click();
  await expect(page.locator("#reqBody tr")).toHaveCount(8);
  await page.click("#exitSample");
  await expect(page.locator("#loading")).toContainText("access denied");
  expect(await page.evaluate(() => window.productReads)).toBeGreaterThan(reads);
  expect(Date.now() - began).toBeLessThan(300_000);
});

test("Compiled Forge UI consolidates four independent jobs and displays complete job history", async ({ page }) => {
  await host(page, plan.map(({ job }) => make(job)));
  await expect(page.locator("#total")).toHaveText("4");
  await expect(page.locator("#sharedSummary")).toHaveText("4 of 4 expected jobs received");
  await expect(page.locator(".gate.ready")).toBeVisible();
  await page.locator('nav a[href="#import"]').click();
  await page.locator("#executionHistory summary").click();
  await expect(page.locator("#historyBody tr")).toHaveCount(4);
  await expect(page.locator("#expectedJobList li")).toHaveCount(4);
});

test("Selecting history is explicit and newer failed builds never inherit older passing jobs", async ({ page }) => {
  const old = {
    build: "previous",
    buildStartedAt: new Date(Date.now() - 86_400_000).toISOString(),
  };
  await host(page, [
    ...plan.map(({ job }) => make(job, old)),
    make("unit", { status: "Failed" }),
  ]);
  await expect(page.locator("#total")).toHaveText("1");
  await expect(page.locator("#sharedBuild")).toHaveValue("current");
  await expect(page.locator(".gate.hold")).toBeVisible();
  await page.selectOption("#sharedBuild", "previous");
  await expect(page.locator("#total")).toHaveText("4");
  await expect(page.locator(".gate.review")).toBeVisible();
  await page.click("#reviews");
  await expect(page.locator("#issueList")).toContainText("earlier build");
});

test("Retry history exposes the earlier passing attempt and the current failure", async ({ page }) => {
  await host(page, [
    ...plan.map(({ job }) => make(job)),
    make("unit", { status: "Failed", attempt: 2 }),
  ]);
  await expect(page.locator("#total")).toHaveText("4");
  await expect(page.locator(".gate.hold")).toBeVisible();
  await page.locator('nav a[href="#import"]').click();
  await page.locator("#executionHistory summary").click();
  await expect(page.locator("#historyBody tr")).toHaveCount(5);
  await expect(page.locator("#historyBody")).toContainText("Superseded");
  await expect(page.locator("#historyBody")).toContainText("1 failed");
});

test("Manual results download as an incremental run and repeated file import is idempotent", async ({ page }) => {
  await page.goto(pathToFileURL("preview.html").href);
  await expect(page.locator("#total")).toHaveText("20");
  await page.locator('nav a[href="#import"]').click();
  await page.locator("#buildContext summary").click();
  await page.click("#useSharedBuild");
  await page.fill("#localProvider", "Manual review");
  await page.fill("#localJob", "sit-review");
  await page.fill("#localExecution", "manual-execution-1");
  await page.fill("#localAttempt", "2");
  await page.fill("#localRanAt", now);
  const file = {
    name: "manual-sit.csv", mimeType: "text/csv",
    buffer: Buffer.from(
      "id,title,status,test_level,execution_type,requirement_ids\n" +
      "MAN-1,Review checkout,Passed,sit,manual,SHOP-101\n",
    ),
  };
  await page.setInputFiles("#reportFile", file);
  await page.click("#acceptStage");
  const ready = page.waitForEvent("download");
  await page.click("#saveRun");
  const bundle = JSON.parse(await readFile(await (await ready).path(), "utf8"));
  expect(bundle.schema).toBe("release-evidence/3");
  expect(bundle.build).toBe("build-482");
  expect(bundle.reports[0].job).toBe("sit-review");
  expect(bundle.reports[0].attempt).toBe(2);
  expect(bundle.reports[0].tests[0].execution_type).toBe("Manual");
  await page.setInputFiles("#reportFile", file);
  await expect(page.locator("#fileNotice")).toContainText("duplicate");
  await expect(page.locator("#acceptStage")).toBeDisabled();
  await page.locator('nav a[href="#overview"]').click();
  await expect(page.locator("#total")).toHaveText("1");
});
