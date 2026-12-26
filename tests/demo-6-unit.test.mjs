import test from "node:test";
import assert from "node:assert/strict";
import { readBundle } from "../ui/jira.mjs";

test("[DEMO-6] [level:unit] [mode:automated] Reject a blank CI build ID", () => {
  const bundle = {
    schema: "release-evidence/1",
    projectId: "81100",
    versionId: "82200",
    build: " ",
    ranAt: new Date().toISOString(),
    tests: [
      { id: "fixture-1", title: "Example result", status: "Passed" },
    ],
  };

  assert.throws(
    () => readBundle(bundle, "81100", "82200", "test.json"),
    /CI build or execution timestamp is invalid/,
  );
});
