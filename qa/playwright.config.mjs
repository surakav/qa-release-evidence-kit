import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: ".",
  testMatch: "dashboard.spec.mjs",
  retries: 0,
  workers: 1,
  reporter: [
    ["list"],
    ["json", { outputFile: "../artifacts/playwright.json" }],
  ],
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
  use: { viewport: { width: 1366, height: 900 } },
  forbidOnly: true,
});
