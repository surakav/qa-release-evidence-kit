import assert from "node:assert/strict";
import {
  parseCSV,
  parseManual,
  parseRequirements,
  parsePlaywright,
  analyze,
  reportHTML,
  reportMarkdown,
} from "./ui/evidence.mjs";
import { manualCSV, requirementsCSV, playwrightJSON } from "./ui/demo.mjs";
const pw = parsePlaywright(playwrightJSON),
  man = parseManual(manualCSV),
  req = parseRequirements(requirementsCSV);
assert.equal(pw.length, 10);
assert.equal(man.length, 5);
assert.equal(req.length, 8);
const a = analyze(pw, man, req);
assert.equal(a.tests.length, 15);
assert.equal(a.status, "BLOCK");
assert.equal(a.covered, 3);
assert.equal(a.counts.Flaky, 1);
assert.equal(a.counts.Failed, 1);
assert.equal(a.blockers, 3);
assert.equal(a.coverage.find((r) => r.id === "REQ-07").status, "Untested");
assert.equal(
  a.tests.find((t) => t.title.includes("Restricted")).risk,
  "Critical",
);
assert.equal(analyze([], [], []).status, "REVIEW");
const goodManual = parseManual(
  "id,title,status,risk,requirement_ids,notes\nM1,Test,Passed,low,REQ-1,done",
);
const goodReq = parseRequirements(
  "id,title,risk,owner,state\nREQ-1,Requirement,critical,QA,in scope",
);
assert.equal(analyze([], goodManual, goodReq).status, "READY FOR REVIEW");
assert.equal(analyze([], goodManual, []).status, "REVIEW");
assert.equal(analyze([], [], goodReq).status, "BLOCK");
assert.equal(
  parseCSV('a,b\n"comma, here","line\nbreak"').rows[0].a,
  "comma, here",
);
assert.throws(
  () => parseManual("id,title,status\n1,thing,passed\n1,duplicate,failed"),
  /Duplicate/,
);
assert.throws(() => parsePlaywright('{"foo":1}'), /suites/);
assert.throws(
  () => parseRequirements("id,title,risk\nREQ-A,a,low\nbad,row"),
  /columns/,
);
const special = analyze(
  [],
  parseManual("id,title,status\nx,<script>alert(1)</script>,failed"),
  [],
);
assert(!reportHTML(special).includes("<script>alert(1)</script>"));
assert(reportHTML(special).includes("&lt;script&gt;"));
assert(reportMarkdown(a).includes("BLOCK"));
const expected = parsePlaywright(
  JSON.stringify({
    suites: [
      {
        specs: [
          {
            title: "xfail",
            tests: [
              { expectedStatus: "failed", results: [{ status: "failed" }] },
            ],
          },
        ],
      },
    ],
  }),
);
assert.equal(expected[0].status, "Expected failure");
console.log(
  "PASS: sample counts and blocking gate, green and empty baseline, CSV quoting and validation, requirement mapping, flaky and expected failure status, escaped report export.",
);
