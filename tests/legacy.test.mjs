import test from "node:test";
test("[DEMO-6] Analyze sample outcomes, coverage and safe exports", async () => {
  await import("../test.mjs");
});
test("[DEMO-6] Validate format aliases, duplicate inputs and report context", async () => {
  await import("../test-formats.mjs");
});
