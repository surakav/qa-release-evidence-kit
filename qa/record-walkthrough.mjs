import { chromium } from "@playwright/test";
import { mkdir, rename } from "node:fs/promises";
import { pathToFileURL } from "node:url";

await mkdir("artifacts/walkthrough", { recursive: true });
const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1366, height: 900 },
  recordVideo: { dir: "artifacts/walkthrough", size: { width: 1366, height: 900 } },
});
const page = await context.newPage();
const began = Date.now();
async function caption(text) {
  await page.evaluate((text) => {
    let node = document.getElementById("walkthroughCaption");
    if (!node) {
      node = document.createElement("div");
      node.id = "walkthroughCaption";
      Object.assign(node.style, {
        position: "fixed", bottom: "20px", left: "50%", transform: "translateX(-50%)",
        zIndex: "9999", padding: "14px 22px", background: "#142545",
        color: "white", borderRadius: "10px", font: "600 16px Inter, sans-serif",
        maxWidth: "90vw", boxShadow: "0 6px 24px #14254530",
      });
      document.body.append(node);
    }
    node.textContent = text;
  }, text);
}
async function until(seconds) {
  await page.waitForTimeout(Math.max(0, seconds * 1000 - (Date.now() - began)));
}
try {
  await page.goto(pathToFileURL("preview.html").href);
  await page.locator("#vmGrid table").waitFor();
  await caption("Choose a release and review the advisory decision. Fictional data.");
  await until(8);
  await page.locator("#vmodel").scrollIntoViewIfNeeded();
  await caption("Compare manual and automated evidence across six test levels.");
  await until(18);
  await page.locator('nav a[href="#evidence"]').click();
  await caption("Trace each visible Jira issue to its test evidence.");
  await until(28);
  await page.click("#testTab");
  await caption("Inspect individual outcomes, test levels and execution methods.");
  await until(38);
  await page.locator('nav a[href="#import"]').click();
  await page.locator("#executionHistory summary").click();
  await page.locator("#executionHistory").scrollIntoViewIfNeeded();
  await caption("Review independently uploaded jobs and their execution history.");
  await until(48);
  await page.locator('nav a[href="#overview"]').click();
  await page.click("#export");
  await caption("Export the evidence for owner review. The decision stays advisory.");
  await until(60);
} finally {
  const video = page.video();
  await context.close();
  const path = await video.path();
  await rename(path, "artifacts/walkthrough/release-evidence-kit.webm");
  await browser.close();
}
console.log("Recorded the synthetic walkthrough in artifacts/walkthrough.");
