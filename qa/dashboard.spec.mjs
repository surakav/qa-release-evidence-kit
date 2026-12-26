import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
const preview = pathToFileURL("preview.html").href;
const check = (title, fn) =>
  test("[DEMO-7] " + title, async ({ page }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(preview);
    await expect(page.locator("#total")).toHaveText("20");
    await fn(page);
    expect(errors).toEqual([]);
  });
check(
  "Mismatch between expected and reported build prompts review",
  async (p) => {
    await p.click("#settings");
    await p.fill("#expected", "wrong-build");
    await p.click("#editForm .primary");
    await p.click("#reviews");
    await expect(p.locator("#issueList")).toContainText("Build mismatch");
  },
);
check(
  "Blocking finding opens its linked issue and two matching tests",
  async (p) => {
    await p.click("#blocks");
    await p.locator(".finding summary").first().click();
    await p.locator(".detail .go").first().click();
    await p.locator("#previewDialog button").first().click();
    await p.locator(".detail [data-req]").first().click();
    await expect(p.locator("#testBody tr")).toHaveCount(2);
  },
);
check(
  "Protect local imports when leaving a version and isolate the next export",
  async (p) => {
    await p.selectOption("#version", "203");
    await expect(p.locator(".gate.ready")).toBeVisible();
    await p.click(".upload-jump");
    await p.setInputFiles("#reportFile", "examples/manual.csv");
    await p.click("#acceptStage");
    await expect(p.locator("#fileNotice")).toBeVisible();
    await p.selectOption("#version", "205");
    await p.click("#leave [value=cancel]");
    await expect(p.locator("#version")).toHaveValue("203");
    await p.selectOption("#version", "205");
    await p.click("#leave [value=continue]");
    await expect(p.locator("#total")).toHaveText("0");
    await p.setInputFiles("#reportFile", "examples/junit.xml");
    await p.click("#acceptStage");
    await expect(p.locator("#fileNotice")).toBeVisible();
    await p.click("#reviewImported");
    await expect(p.locator(".gate.hold")).toBeVisible();
    await expect(p.locator("#total")).toHaveText("2");
    await p.click("#export");
    const download = p.waitForEvent("download");
    await p.click("#exportHTML");
    const report = await readFile(await (await download).path(), "utf8");
    expect(report).toContain("Fix Version 205");
    expect(report).not.toContain("build-482");
  },
);
for (const width of [320, 390, 800, 1024, 1440])
  check("No page overflow at " + width + "px across five views", async (p) => {
    await p.setViewportSize({ width, height: 820 });
    for (const name of [
      "overview",
      "evidence",
      "tests",
      "import",
      "automation",
    ]) {
      await p.evaluate((hash) => (location.hash = hash), name);
      await p.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      expect(
        await p.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        ),
        name,
      ).toBeLessThanOrEqual(1);
    }
  });
for (const mode of [
  "live adapter",
  "denied",
  "no versions",
  "wrong version",
  "bad CI",
])
  check(
    "[level:integration] Compiled Forge UI with simulated bridge / " + mode,
    async (p) => {
      await p.addInitScript((mode) => {
        window.__bridge = {
          callBridge: async (name, data) => {
            if (name === "getContext")
              return { extension: { project: { id: "101", key: "OPS" } } };
            if (name === "navigate") {
              window.last = data.url;
              return;
            }
            if (name !== "fetchProduct") return;
            const issue = {
              key: "OPS-4",
              fields: {
                summary: "Trial <script>",
                priority: { name: "Highest" },
                status: { name: "Closed", statusCategory: { key: "done" } },
              },
            };
            const bundle = {
              schema: "release-evidence/1",
              versionId: mode === "wrong version" ? "12" : "8",
              projectId: "101",
              build: "trial-8",
              ranAt: new Date().toISOString(),
              tests: [{ id: "P1", title: "[OPS-4] Works", status: "passed" }],
            };
            const file = data.restPath.includes("/attachment/");
            const obj = file
              ? bundle
              : data.restPath.includes("/version?")
                ? {
                    values:
                      mode === "no versions"
                        ? []
                        : [{ id: "8", name: "Pilot 8" }],
                    isLast: true,
                  }
                : data.fetchRequestInit.body.includes("labels =")
                  ? {
                      issues: [
                        {
                          key: "OPS-7",
                          fields: {
                            attachment: [
                              {
                                id: "1",
                                size: 500,
                                created: "2026-02-02",
                                filename: "evidence-8-demo.json",
                              },
                            ],
                          },
                        },
                      ],
                    }
                  : { issues: [issue] };
            return {
              status: mode === "denied" ? 403 : 200,
              body: file
                ? btoa(mode === "bad CI" ? "{broken" : JSON.stringify(obj))
                : JSON.stringify(obj),
              isAttachment: file,
              headers: { "content-type": "application/json" },
            };
          },
        };
      }, mode);
      await p.goto(pathToFileURL("static/index.html").href);
      await expect(p.locator("#demoTag")).toBeHidden();
      if (mode === "live adapter") {
        await expect(p.locator(".gate.ready")).toBeVisible();
        await p.click("#scopeCount");
        await p.click("#reqBody [data-key]");
        expect(await p.evaluate(() => window.last)).toBe("/browse/OPS-4");
      } else {
        await expect(p.locator("body")).toContainText(
          mode === "denied"
            ? /access denied/i
            : mode === "no versions"
              ? /No non-archived versions/i
              : /Could not load CI evidence/i,
        );
        await expect(p.locator(".gate.ready")).toBeHidden();
        if (mode === "wrong version" || mode === "bad CI") {
          await p.click("#reviews");
          await expect(p.locator("#issueList")).toContainText(
            "CI evidence unavailable",
          );
        }
      }
    },
  );

check(
  "V-model links filter results and manual defaults can close a required evidence gap",
  async (p) => {
    await expect(p.locator("#vmSummary")).toContainText("6 of 6 test levels");
    await p
      .locator(
        '#vmGrid button[data-level="End-to-end (E2E)"][data-method="Automated"]',
      )
      .click();
    await expect(p.locator("#levelFilter")).toHaveValue("End-to-end (E2E)");
    await expect(p.locator("#methodFilter")).toHaveValue("Automated");
    await expect(p.locator("#testBody tr").first()).toContainText(
      "End-to-end (E2E)",
    );
    await p.locator('nav a[href="#overview"]').click();
    await p.click("#vmIssues");
    await expect(p.locator("#vmGrid")).toContainText("SHOP-103");
    await p.click("#settings");
    await p.check("#vmStrict");
    await p.click("#editForm .primary");
    await expect(p.locator("#vmSummary")).toContainText("of 48 required");
    await expect(p.locator("#vmGrid")).toContainText("Missing");
    await p.click("#reviews");
    await expect(p.locator("#issueList")).toContainText("V-model evidence gap");
    await p.locator('nav a[href="#import"]').click();
    await p.selectOption("#ctxTestLevel", "System integration (SIT)");
    await p.selectOption("#ctxExecutionType", "Manual");
    await p.setInputFiles("#reportFile", {
      name: "sit.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        "id,title,status,requirement_ids\nM-1,Manual system integration,Passed,SHOP-103",
      ),
    });
    await p.click("#acceptStage");
    await expect(p.locator("#fileNotice")).toHaveText("1 file imported.");
    await p.locator('nav a[href="#overview"]').click();
    await p.click("#vmLevels");
    await p
      .locator(
        '#vmGrid button[data-level="System integration (SIT)"][data-method="Manual"]',
      )
      .click();
    await expect(p.locator("#testBody")).toContainText(
      "Manual system integration",
    );
  },
);

check(
  "[level:system] Complete coverage and export across automated and manual intake",
  async (p) => {
    // Exercise the assembled app against the offline release fixture.
    await p.selectOption("#version", "205");
    await expect(p.locator("#total")).toHaveText("0");
    await p.locator('nav a[href="#import"]').click();
    await p.locator("#buildContext").evaluate((el) => (el.open = true));
    await p.fill("#localBuild", "system-test");
    await p.fill("#localRanAt", new Date().toISOString());
    const csv = [
      "id,title,status,test_level,execution_type,requirement_ids",
      "U1,Verify session rules,Passed,unit,automated,SHOP-101",
      "I1,Verify session interface,Passed,integration,automated,SHOP-101",
      "S1,Verify protected flow,Passed,system,automated,SHOP-102",
      "SIT1,Verify external response,Passed,sit,automated,SHOP-103",
      "SIT2,Inspect external receipt,Passed,sit,manual,SHOP-103",
      "E1,Run complete workflow,Passed,e2e,automated,SHOP-103",
      "A1,Review acceptance criterion,Passed,uat,manual,SHOP-103",
    ].join("\n");
    await p.setInputFiles("#reportFile", {
      name: "system-fixture.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(csv),
    });
    await p.click("#acceptStage");
    await expect(p.locator("#fileNotice")).toHaveText("1 file imported.");
    await p.locator('nav a[href="#overview"]').click();
    await expect(p.locator("#vmSummary")).toContainText("6 of 6");
    await expect(p.locator(".gate.ready")).toBeVisible();
    await p.click("#settings");
    await p.check("#vmStrict");
    await p.click("#editForm .primary");
    await expect(p.locator(".gate.review")).toBeVisible();
    await expect(p.locator("#vmSummary")).toContainText("6 of 18");
    await p.click("#export");
    const download = p.waitForEvent("download");
    await p.click("#exportMD");
    const report = await readFile(await (await download).path(), "utf8");
    expect(report).toContain("6 of 18 required issue and level pairs pass");
    expect(report).toContain("System integration (SIT)");
    expect(report).toContain("Inspect external receipt");
    expect(report).not.toContain("build-482");
  },
);

check(
  "Drag and drop previews formats, waits for confirmation, and downloads one scoped bundle",
  async (p) => {
    await p.selectOption("#version", "205");
    await expect(p.locator("#total")).toHaveText("0");
    await p.locator('nav a[href="#import"]').click();
    await p.locator("#buildContext").evaluate((el) => (el.open = true));
    await p.fill("#localBuild", "demo-release");
    await p.fill("#localRanAt", new Date().toISOString());
    await p.locator("#dropArea").evaluate((el) => {
      const clip = new DataTransfer();
      clip.items.add(
        new File(
          [
            "id,title,status,test_level,execution_type,requirement_ids\nM,Approve workflow,Passed,uat,manual,SHOP-101",
          ],
          "manual.csv",
          { type: "text/csv" },
        ),
      );
      clip.items.add(
        new File(
          [
            '<testsuite><testcase name="[SHOP-103] [level:unit] [mode:automated] Verify guard"/></testsuite>',
          ],
          "developer.xml",
          { type: "text/xml" },
        ),
      );
      el.dispatchEvent(
        new DragEvent("drop", {
          dataTransfer: clip,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    const queued = p.locator("#stagedList");
    await expect(queued).toContainText("Generic test CSV");
    await expect(queued).toContainText("Acceptance (UAT)");
    await expect(queued).toContainText("JUnit XML");
    await expect(queued).toContainText("Unit");
    await expect(p.locator("#importsList")).not.toContainText("developer.xml");
    await p.click("#acceptStage");
    await expect(p.locator("#fileNotice")).toHaveText("2 files imported.");
    const download = p.waitForEvent("download");
    await p.click("#saveBundle");
    const file = await download;
    expect(file.suggestedFilename()).toBe("evidence-205-demo-release.json");
    const bundle = JSON.parse(await readFile(await file.path(), "utf8"));
    expect(bundle.schema).toBe("release-evidence/2");
    expect(bundle.versionId).toBe("205");
    expect(bundle.reports.map((r) => r.tests[0].status)).toEqual([
      "Passed",
      "Passed",
    ]);
    expect(bundle.reports.map((r) => r.job)).toEqual([
      "manual.csv",
      "developer.xml",
    ]);
    await p.locator("#buildContext").evaluate((el) => (el.open = true));
    await p.fill("#localBuild", "another-build");
    await p.setInputFiles("#reportFile", {
      name: "other.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("id,title,status\nOther,Separate run,Passed"),
    });
    await p.click("#acceptStage");
    await expect(p.locator("#fileError")).toContainText("Use one common build");
    await expect(p.locator("#importsList")).not.toContainText("other.csv");
  },
);
