import assert from "node:assert/strict";
import {
  parseInput,
  combineInputs,
  breakdown,
  outcome,
} from "./ui/formats.mjs";
import { SAMPLES } from "./ui/samples.mjs";
import { analyze, reportHTML, reportMarkdown } from "./ui/evidence.mjs";
for (const s of SAMPLES.filter((x) =>
  ["playwright", "csv", "json", "requirements", "mocha"].includes(x.format),
)) {
  for (const format of [s.format, "auto"]) {
    const r = parseInput(s.content, {
      format,
      filename: s.filename,
      context: s.context,
    });
    assert.equal(r.format, s.format);
    assert.equal(r.tests.length || r.requirements.length, s.expected);
    assert(r.tests.every((t) => t.input === s.filename));
  }
}
const csv = parseInput(
  "Test ID,Summary,Test Status,Platform,Framework,Environment\nX1,Sign in,PASS,Mobile,Appium,Staging",
  { filename: "xray-mapped.csv" },
);
assert.equal(csv.tests[0].platform, "Mobile");
assert.equal(csv.tests[0].framework, "Appium");
assert.equal(csv.tests[0].status, "Passed");
assert.equal(outcome("NotExecuted"), "Skipped");
assert.equal(outcome("what"), "Unknown");
assert.throws(() => parseInput("broken", { format: "auto" }), /headers/);
assert.throws(
  () => parseInput('{"foo":3}', { format: "auto" }),
  /Unsupported JSON/,
);
assert.throws(
  () =>
    parseInput("id,title,status\n1,a,passed\n1,b,failed", { format: "csv" }),
  /Duplicate test identity/,
);
const b = SAMPLES.find((x) => x.format === "requirements"),
  req = parseInput(b.content, { filename: b.filename });
assert.throws(() => combineInputs([req, req]), /Duplicate requirement/);
const real = parseInput(SAMPLES.find((s) => s.format === "csv").content, {
    filename: "sample.csv",
  }),
  a = analyze(real.tests, [], req.requirements);
assert.equal(breakdown(a.tests, "platform").length, 2);
const mr = reportMarkdown(a, {
  inputs: [{ name: "sample.csv", format: "CSV", tests: 2, requirements: 0 }],
});
const html = reportHTML(a, {
  inputs: [{ name: "sample.csv", format: "CSV", tests: 2, requirements: 0 }],
});
assert(mr.includes("sample.csv"));
assert(
  html.includes("Platform breakdown") &&
    html.includes("Input sources") &&
    html.includes("sample.csv"),
);
assert(mr.includes("Mobile"));
console.log(
  "PASS: explicit + automatic Playwright/Mocha/generic CSV/JSON/requirements detection, alias and context mapping, unknown outcomes, duplicate rows/requirements, report source/context exports.",
);
