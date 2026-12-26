export const manualCSV = `id,title,status,risk,requirement_ids,notes
M01,Check keyboard sign-in,passed,high,REQ-01,Keyboard works
M02,Validate expired sessions,passed,critical,REQ-02,Redirect confirmed
M03,Review report accessibility,passed,medium,REQ-04,Labels present
M04,Export large report,blocked,medium,REQ-05,Test environment unavailable
M05,Verify email notifications,passed,low,REQ-06,Sample inbox confirmed`;
export const requirementsCSV = `id,title,risk,owner,state
REQ-01,User can sign in,high,QA,in scope
REQ-02,Session protection and logout,critical,Security QA,in scope
REQ-03,Restricted data is not exposed,critical,Security QA,in scope
REQ-04,Accessible report overview,medium,QA,in scope
REQ-05,Export reliable reports,medium,QA,in scope
REQ-06,Notify stakeholders,low,QA,in scope
REQ-07,Audit entries retained,critical,Product QA,in scope
REQ-08,Parallel device synchronization,high,Product QA,open risk`;
const make = (
  id,
  title,
  results,
  projectName = "chromium",
  expectedStatus = "passed",
) => ({
  id,
  title,
  tests: [
    {
      projectName,
      expectedStatus,
      results: results.map((status, retry) => ({
        status,
        retry,
        duration: 750 + retry * 400,
      })),
      annotations: [],
    },
  ],
});
export const playwrightJSON = JSON.stringify(
  {
    config: { reporter: [["json"]] },
    suites: [
      {
        title: "Account & reports",
        specs: [
          make("a", "[REQ-01] Valid credentials sign in", ["passed"]),
          make("b", "[REQ-01] Incorrect credentials rejected", ["passed"]),
          make("c", "[REQ-02] Log out clears session", ["passed"]),
          make("d", "[REQ-02] Anonymous requests blocked", ["passed"]),
          make("e", "[REQ-03] Restricted data cannot be read", ["failed"]),
          make("f", "[REQ-04] Dashboard opens from keyboard", ["passed"]),
          make("g", "[REQ-05] Export file contents", ["failed", "passed"]),
          make("h", "[REQ-05] Export error path", ["passed"], "firefox"),
          make("i", "[REQ-06] Notify on test completion", ["passed"]),
          make("j", "[REQ-06] Notification disabled respected", ["skipped"]),
        ],
      },
    ],
  },
  null,
  2,
);
