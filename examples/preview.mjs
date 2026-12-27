import { DEMO_FILES } from "../ui/samples.mjs";
import { makeRun } from "../ui/ingestion.mjs";
import { parseInput } from "../ui/formats.mjs";
export const preview = true;
export async function project() {
  return { id: "10100", key: "SHOP" };
}
export async function openIssue(key) {
  document.getElementById("issuePreview").textContent =
    key + " is fictional. In Jira this link opens the issue.";
  document.getElementById("previewDialog").showModal();
}
const versions = [
  { id: "204", name: "Checkout 2.4", releaseDate: "2027-01-15" },
  { id: "205", name: "Checkout 2.5" },
  { id: "203", name: "Checkout 2.3", released: true },
];
const stamp = (days) => new Date(Date.now() - days * 86400000).toISOString();
const key = (i) => "SHOP-" + (100 + i);
function issue(i, title, priority, owner, done = true) {
  return {
    key: key(i),
    fields: {
      summary: title,
      priority: { name: priority },
      assignee: { displayName: owner },
      labels: [],
      updated: stamp(5),
      issuetype: { name: i === 3 ? "Bug" : "Story" },
      status: {
        name: done ? "Done" : "In progress",
        statusCategory: { key: done ? "done" : "indeterminate" },
      },
    },
  };
}
const scope = [
  issue(1, "Sign in to a customer account", "High", "Platform team"),
  issue(2, "End expired sessions", "Highest", "Quality team"),
  issue(3, "Restrict access to private data", "Highest", "Quality team"),
  issue(4, "Support keyboard navigation", "Medium", "Experience team"),
  issue(5, "Export order reports", "Medium", "Experience team"),
  issue(6, "Send order notifications", "Low", "Platform team"),
  issue(7, "Retain audit entries", "Highest", "Security team"),
  issue(8, "Sync across devices", "High", "Security team", false),
];
const map = (x) => x.replace(/REQ-0([1-8])/g, (_, n) => key(+n));
function bundle(v) {
  const build = v === "204" ? "build-482" : "build-461";
  const ranAt = stamp(1);
  const files = v === "204" ? DEMO_FILES.slice(0, 4) : DEMO_FILES.slice(0, 1);
  const sources = files.map((f, i) => {
    const parsed = parseInput(f.content, f);
    const cases = v === "204" ? parsed.tests : parsed.tests.slice(0, 4);
    return {
      provider: ["GitHub Actions", "Jenkins", "Local runner", "Manual review"][
        i
      ],
      job: f.filename,
      executionId: build + "-demo-" + (i + 1),
      build,
      ranAt,
      format: parsed.formatName,
      tests: cases.map((t, j) => ({
        id: i + "-" + j,
        title: map(t.title),
        test_level: ["unit", "integration", "system", "sit", "e2e", "uat"][
          j % 6
        ],
        execution_type:
          j % 6 === 5 || (j % 6 === 3 && i > 0) ? "Manual" : "Automated",
        requirement_ids: t.requirements.map(map),
        status: t.status,
        framework: t.framework,
        platform: t.platform,
        project: t.project,
        browser: t.browser,
        device: t.device,
        environment: t.environment,
      })),
    };
  });
  return makeRun(
    {
      projectId: "10100", versionId: v, build, ranAt,
      buildStartedAt: stamp(2),
      expectedJobs: sources.map(({ provider, job }) => ({ provider, job })),
    },
    sources,
  );
}

const reply = (x) => ({ ok: true, json: async () => x });
export async function request(url, opts) {
  if (url.includes("/version?"))
    return reply({ values: versions, isLast: true });
  if (url.includes("/attachment/content/"))
    return reply(bundle(url.split("/").pop().split("?")[0]));
  const { jql } = JSON.parse(opts.body);
  if (jql.includes("labels ="))
    return reply({
      issues: [
        {
          key: "SHOP-90",
          fields: {
            attachment: ["203", "204"].map((v) => ({
              id: v,
              filename: "evidence-" + v + "-run-example.json",
              size: 9000,
              created: stamp(1),
              author: { displayName: "QA pipeline" },
            })),
          },
        },
      ],
    });
  return reply({
    issues: jql.includes("= 203 ")
      ? scope.slice(0, 2)
      : jql.includes("= 205 ")
        ? scope.slice(0, 3)
        : scope,
  });
}
