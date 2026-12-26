import { manualCSV, requirementsCSV, playwrightJSON } from "./demo.mjs";
const JUNIT = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="Mobile regression" tests="3" failures="1">
 <testsuite name="Android checkout" tests="2" failures="1">
  <properties><property name="platform" value="Mobile"/><property name="device" value="Pixel 8"/><property name="os" value="Android 15"/><property name="framework" value="Appium"/><property name="environment" value="Staging"/></properties>
  <testcase classname="checkout.Mobile" name="[REQ-01] Sign-in on Android" time="1.25"/>
  <testcase classname="checkout.Mobile" name="[REQ-03] Private view on app resume" time="0.9"><failure message="Unexpected redacted demo screen"/></testcase>
 </testsuite>
 <testsuite name="iOS checkout" tests="1"><properties><property name="platform" value="Mobile"/><property name="device" value="iPhone 15"/><property name="os" value="iOS 18"/><property name="framework" value="Appium"/><property name="environment" value="Staging"/></properties><testcase classname="checkout.iOS" name="[REQ-06] Notify when done" time="1.1"><skipped message="Test device unavailable"/></testcase></testsuite>
</testsuites>`;
const NUNIT = `<?xml version="1.0" encoding="utf-8"?>
<test-run id="desktop-12" testcasecount="2" total="2" passed="1" failed="1">
 <test-suite type="Assembly" name="Desktop.Tests" result="Failed"><properties><property name="platform" value="Desktop"/><property name="os" value="Windows 11"/><property name="device" value="Windows QA VM"/><property name="environment" value="Staging"/></properties>
  <test-case id="n1" name="[REQ-04] Keyboard navigation" fullname="Desktop.Tests.Keyboard" result="Passed" duration="0.145"/>
  <test-case id="n2" name="[REQ-05] Report export" fullname="Desktop.Tests.Export" result="Failed" duration="0.624"><failure><message>Export failed in fictional demo</message></failure></test-case>
 </test-suite>
</test-run>`;
const TESTNG = `<?xml version="1.0" encoding="UTF-8"?>
<testng-results total="3" passed="1" failed="1" skipped="1"><suite name="Checkout"><test name="Browser matrix"><class name="example.Checkout">
 <test-method is-config="true" name="beforeTest" status="PASS" duration-ms="10"/>
 <test-method name="[REQ-01] Login" signature="login()" status="PASS" duration-ms="123"/>
 <test-method name="[REQ-03] Access guard" signature="guard()" status="FAIL" duration-ms="40"><exception><message>Example assertion</message></exception></test-method>
 <test-method name="[REQ-05] Export" signature="export()" status="SKIP" duration-ms="0"/>
</class></test></suite></testng-results>`;
const TRX = `<?xml version="1.0" encoding="UTF-8"?>
<TestRun id="run-12" name="Desktop.Tests" xmlns="http://microsoft.com/schemas/VisualStudio/TeamTest/2010">
<Results>
 <UnitTestResult executionId="e1" testId="t1" testName="[REQ-02] Lock session" computerName="Desktop QA VM" duration="00:00:00.8000000" outcome="Passed"/>
 <UnitTestResult executionId="e2" testId="t2" testName="[REQ-05] Export" computerName="Desktop QA VM" duration="00:00:01.1000000" outcome="Failed"><Output><ErrorInfo><Message>Example failure</Message></ErrorInfo></Output></UnitTestResult>
</Results><TestDefinitions><UnitTest id="t1" name="Lock session"><TestMethod className="Desktop.SessionTests"/></UnitTest><UnitTest id="t2" name="Export"><TestMethod className="Desktop.ExportTests"/></UnitTest></TestDefinitions><ResultSummary outcome="Failed"><Counters total="2" passed="1" failed="1"/></ResultSummary>
</TestRun>`;
const MOCHA = JSON.stringify(
  {
    stats: { tests: 3, passes: 1, failures: 1, pending: 1 },
    tests: [
      {
        title: "Sign in",
        fullTitle: "Demo [REQ-01] Sign in",
        file: "spec.js",
        duration: 20,
      },
      {
        title: "Reject unknown user",
        fullTitle: "Demo [REQ-03] Reject unknown user",
        file: "spec.js",
        duration: 30,
        err: { message: "Example failure" },
      },
      {
        title: "Export",
        fullTitle: "Demo [REQ-05] Export",
        file: "spec.js",
        duration: 0,
      },
    ],
    passes: [
      { title: "Sign in", fullTitle: "Demo [REQ-01] Sign in", file: "spec.js" },
    ],
    failures: [
      {
        title: "Reject unknown user",
        fullTitle: "Demo [REQ-03] Reject unknown user",
        file: "spec.js",
      },
    ],
    pending: [
      { title: "Export", fullTitle: "Demo [REQ-05] Export", file: "spec.js" },
    ],
  },
  null,
  2,
);
const CSV =
  "id,title,status,risk,requirement_ids,framework,platform,device,os,browser,environment,project,run_id,notes\nM1,[REQ-01] Sign-in,passed,high,REQ-01,Manual,Web,Laptop,Windows 11,Chrome,Staging,Smoke,run-001,Example checked\nM2,[REQ-04] Screen reader,blocked,medium,REQ-04,Manual,Mobile,iPhone 15,iOS 18,Safari,Staging,Accessibility,run-002,Device unavailable";
const JSON_SAMPLE = JSON.stringify(
  {
    tests: [
      {
        id: "A1",
        title: "[REQ-02] Auth endpoint",
        status: "passed",
        risk: "critical",
        requirement_ids: ["REQ-02"],
        framework: "API test runner",
        platform: "API",
        environment: "Staging",
        project: "Smoke",
        run_id: "run-03",
        duration_ms: 95,
      },
      {
        id: "D1",
        title: "[REQ-05] Export",
        status: "failed",
        risk: "medium",
        requirement_ids: ["REQ-05"],
        framework: "Manual",
        platform: "Desktop",
        os: "Windows 11",
        device: "QA VM",
        environment: "Staging",
      },
    ],
  },
  null,
  2,
);
export const SAMPLES = [
  {
    format: "playwright",
    label: "Playwright",
    filename: "sample-playwright.json",
    content: playwrightJSON,
    mime: "application/json",
    expected: 10,
    context: { platform: "Web", environment: "Staging" },
  },
  {
    format: "junit",
    label: "JUnit / Appium",
    filename: "sample-junit.xml",
    content: JUNIT,
    mime: "application/xml",
    expected: 3,
    context: {},
  },
  {
    format: "nunit",
    label: "NUnit",
    filename: "sample-nunit.xml",
    content: NUNIT,
    mime: "application/xml",
    expected: 2,
    context: {},
  },
  {
    format: "testng",
    label: "TestNG",
    filename: "sample-testng.xml",
    content: TESTNG,
    mime: "application/xml",
    expected: 3,
    context: { platform: "Web", framework: "TestNG", environment: "Staging" },
  },
  {
    format: "trx",
    label: "Microsoft TRX",
    filename: "sample-dotnet.trx",
    content: TRX,
    mime: "application/xml",
    expected: 2,
    context: { platform: "Desktop", environment: "Staging" },
  },
  {
    format: "mocha",
    label: "Mocha JSON",
    filename: "sample-mocha.json",
    content: MOCHA,
    mime: "application/json",
    expected: 3,
    context: { platform: "Web", environment: "Staging" },
  },
  {
    format: "csv",
    label: "Test CSV",
    filename: "test-results-template.csv",
    content: CSV,
    mime: "text/csv",
    expected: 2,
    context: {},
  },
  {
    format: "json",
    label: "Test JSON",
    filename: "test-results-template.json",
    content: JSON_SAMPLE,
    mime: "application/json",
    expected: 2,
    context: {},
  },
  {
    format: "requirements",
    label: "Requirements & risks",
    filename: "requirements-template.csv",
    content: requirementsCSV,
    mime: "text/csv",
    expected: 8,
    context: {},
  },
];
export const DEMO_FILES = [
  SAMPLES[0],
  SAMPLES[1],
  SAMPLES[2],
  {
    format: "csv",
    label: "Manual testing",
    filename: "sample-manual.csv",
    content: manualCSV,
    mime: "text/csv",
    expected: 5,
    context: { platform: "Web", framework: "Manual", environment: "Staging" },
  },
  SAMPLES[8],
];
