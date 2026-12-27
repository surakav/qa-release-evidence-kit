import { plan } from "./vmodel.mjs";
import { readShared, MAX_BUNDLE_BYTES, records } from "./bundle.mjs";
import {
  MAX_RUN_ATTACHMENTS,
  MAX_RELEASE_BYTES,
  RUN_SCHEMA,
  reconcileRuns,
} from "./ingestion.mjs";
export const LIMIT = MAX_BUNDLE_BYTES;
export const MAX_ISSUES = 2000;
const id = (x) => {
  if (!/^\d+$/.test(String(x))) throw Error("Invalid Jira identifier.");
  return String(x);
};
export function jira(request) {
  async function json(path, init = {}) {
    const response = await request("/rest/api/3/" + path, {
      ...init,
      headers: { Accept: "application/json", ...init.headers },
    });
    if (!response.ok)
      throw Error(
        response.status === 403 || response.status === 401
          ? "Jira access denied. Check app consent and project permissions."
          : response.status === 429
            ? "Jira rate limited this request. Wait, then refresh."
            : "Jira returned HTTP " +
              response.status +
              ". Check access and refresh.",
      );
    return response.json();
  }
  async function versions(projectId) {
    const result = [];
    for (let p = 0; p < 100; p++) {
      const page = await json(
        "project/" +
          id(projectId) +
          "/version?startAt=" +
          result.length +
          "&maxResults=100",
      );
      if (!Array.isArray(page.values)) throw Error("Invalid version response.");
      result.push(...page.values);
      if (page.isLast === true || result.length >= page.total)
        return result
          .filter((v) => !v.archived)
          .sort((a, b) => Number(a.released) - Number(b.released));
      if (!page.values.length) break;
    }
    throw Error("Incomplete version list. Try again.");
  }
  async function search(jql, fields, limit = MAX_ISSUES) {
    const issues = [],
      tokens = new Set(),
      keys = new Set();
    let nextPageToken;
    do {
      const page = await json("search/jql", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jql, fields, maxResults: 100, nextPageToken }),
      });
      if (!Array.isArray(page.issues) || page.warningMessages?.length)
        throw Error(
          "Jira could not confirm the search scope. Review project fields and permissions.",
        );
      for (const i of page.issues) {
        if (!i.key || keys.has(i.key) || !i.fields)
          throw Error("Incomplete or changing Jira results. Refresh to retry.");
        keys.add(i.key);
        issues.push(i);
        if (issues.length > limit)
          throw Error(
            "Search exceeds " + limit + " issues. Narrow the release scope.",
          );
      }
      nextPageToken = page.nextPageToken;
      if (
        (page.isLast === false && !nextPageToken) ||
        tokens.has(nextPageToken)
      )
        throw Error("Incomplete Jira search. Refresh to retry.");
      tokens.add(nextPageToken);
    } while (nextPageToken);
    return issues;
  }
  async function scope(projectId, versionId) {
    return search(
      "project = " +
        id(projectId) +
        " AND fixVersion = " +
        id(versionId) +
        " ORDER BY key ASC",
      [
        "summary",
        "issuetype",
        "priority",
        "assignee",
        "status",
        "labels",
        "updated",
      ],
    );
  }
  async function ci(projectId, versionId, { build = "" } = {}) {
    const tickets = await search(
      "project = " +
        id(projectId) +
        ' AND labels = "release-evidence-ci" ORDER BY key ASC',
      ["attachment"],
      10,
    );
    if (!tickets.length) return null;
    if (tickets.length !== 1)
      throw Error(
        "More than one visible CI ticket. Keep the release-evidence-ci label on a single project ticket.",
      );
    const ticket = tickets[0];
    if (!Array.isArray(ticket.fields.attachment))
      throw Error(
        "CI attachments are unavailable. Check attachment settings and access.",
      );
    const prefix = "evidence-" + id(versionId) + "-";
    const attachments = ticket.fields.attachment
      .filter(
        (a) => a.filename?.startsWith(prefix) && a.filename.endsWith(".json"),
      )
      .sort(
        (a, b) =>
          Date.parse(b.created) - Date.parse(a.created) ||
          Number(b.id) - Number(a.id),
      );
    if (!attachments.length) return { key: ticket.key };
    const runs = attachments.filter((a) =>
      a.filename.startsWith(prefix + "run-"),
    );
    if (runs.length) {
      if (runs.length > MAX_RUN_ATTACHMENTS ||
          runs.some((a) => !Number.isFinite(a.size) || a.size < 0 ||
            a.size > LIMIT || !Number.isFinite(Date.parse(a.created))) ||
          runs.reduce((total, a) => total + a.size, 0) > MAX_RELEASE_BYTES)
        throw Error("Shared runs exceed the release limits or have invalid metadata.");
      const inputs = [];
      let rejected = 0;
      for (let start = 0; start < runs.length; start += 4) {
        const batch = await Promise.all(runs.slice(start, start + 4).map(async (a) => {
          try {
            const value = await json("attachment/content/" + id(a.id) + "?redirect=false");
            if (value?.schema !== RUN_SCHEMA) throw Error("Invalid run schema.");
            // Validate every attachment even when it belongs to a different build.
            reconcileRuns([value], projectId, versionId);
            return value;
          } catch {
            return null;
          }
        }));
        rejected += batch.filter((value) => !value).length;
        inputs.push(...batch.filter(Boolean));
      }
      if (!inputs.length) throw Error("Shared runs could not be read or verified.");
      const result = reconcileRuns(inputs, projectId, versionId, build);
      if (rejected) result.file.ingestionWarnings.push(
        "Some shared runs could not be read or verified. Review the evidence issue.",
      );
      return {
        ...result,
        key: ticket.key,
        author: "Independent job uploads",
        created: result.ranAt,
        file: { ...result.file, locked: true, fingerprint: "shared:" + result.build },
      };
    }
    const a = attachments[0];
    if (attachments.some((x) => !Number.isFinite(Date.parse(x.created))))
      throw Error("Invalid attachment date. Review the CI ticket.");
    if (!Number.isFinite(a.size) || a.size > LIMIT)
      throw Error("Latest CI bundle exceeds the 2 MB limit.");
    const bundle = await json(
      "attachment/content/" + id(a.id) + "?redirect=false",
    );
    const file = readBundle(bundle, projectId, versionId, a.filename);
    if (build && bundle.build !== build)
      throw Error("No evidence matches the selected build.");
    file.formatName = "Jira CI · " + ticket.key + " · " + bundle.build;
    return {
      file,
      key: ticket.key,
      author: a.author?.displayName || "Unknown uploader",
      created: a.created,
      build: bundle.build,
      ranAt: bundle.ranAt,
    };
  }
  return { versions, scope, ci };
}
export function readBundle(data, p, v, filename) {
  const parsed = readShared(data, p, v, filename);
  return { ...parsed, locked: true, fingerprint: "ci:" + filename };
}

// A shared report may name issues hidden from the viewer or outside the selected Fix Version.
export function refineSharedScope(file, items) {
  const keys = new Set(items.map((item) => item.key));
  const tests = file.tests.filter((t) =>
    t.requirements.every((req) => keys.has(req)),
  );
  const excluded = file.tests.length - tests.length;
  const sources = excluded
    ? file.sources?.flatMap((source) => {
        const visible = tests.filter(
          (t) =>
            t.evidenceSource === source.provider &&
            t.evidenceJob === source.job,
        );
        return visible.length ? [{ ...source, tests: records(visible) }] : [];
      })
    : file.sources;
  const history = file.history?.filter((entry) =>
    entry.requirements.every((key) => keys.has(key)),
  );
  return { ...file, tests, sources, history, excluded };
}

export function defaultRisk(priority) {
  const map = {
    highest: "Critical",
    critical: "Critical",
    blocker: "Critical",
    high: "High",
    major: "High",
    medium: "Medium",
    low: "Low",
    lowest: "Low",
    minor: "Low",
  };
  return Object.hasOwn(map, priority.toLowerCase())
    ? map[priority.toLowerCase()]
    : "Unspecified";
}
export function baseline(items, risks = new Map()) {
  return items.map(({ key, fields: f }) => {
    const priority = f.priority?.name || "Unspecified";
    const done = f.status?.statusCategory?.key === "done";
    const critical = f.labels?.includes("release-blocker");
    return {
      ...plan(f.labels),
      id: key,
      title: f.summary || key,
      risk: critical
        ? "Critical"
        : risks.get(priority) || defaultRisk(priority),
      owner: f.assignee?.displayName || "Unassigned",
      state: done ? "in scope" : "open risk",
      priority,
      category: f.issuetype?.name || "Issue",
      workflow: f.status?.name || "Unknown",
      updated: f.updated,
      critical,
    };
  });
}
export function assess(run, release) {
  const review = (title, detail, requirement) =>
    run.issues.push({ level: "Review", title, detail, requirement });
  if (release.ciError) review("CI evidence unavailable", release.ciError);
  if (release.importError)
    review(
      "Some imports failed",
      "Remove rejected inputs or retry with corrected reports before sign-off.",
    );
  if (release.ci?.file) {
    for (const warning of release.ci.file.ingestionWarnings || [])
      review("Shared evidence needs review", warning);
    const time = Date.parse(release.ci.ranAt);
    const oldest = Math.min(
      time,
      ...(release.ci.file.sources || []).map((s) => Date.parse(s.ranAt)),
    );
    if (release.ci.file.excluded)
      review(
        "Shared results outside visible scope",
        "Linked issues outside your visible Fix Version were excluded.",
      );
    if (release.expected && release.expected !== release.ci.build)
      review(
        "Build mismatch",
        "Expected " +
          release.expected +
          " but CI reported " +
          release.ci.build +
          ".",
      );
    if (Date.now() - oldest > release.age * 86400000)
      review(
        "CI evidence is older than " + release.age + " days",
        "Run the test suite against the intended build.",
      );
    const checked = new Map();
    for (const t of release.ci.file.tests) {
      const at = Date.parse(t.evidenceAt || release.ci.ranAt);
      for (const req of t.requirements)
        checked.set(req, Math.min(at, checked.get(req) ?? at));
    }
    for (const r of run.coverage)
      if (checked.has(r.id) && Date.parse(r.updated) > checked.get(r.id))
        review(
          "Issue updated since CI · " + r.id,
          "Check whether the change requires another test run.",
          r.id,
        );
  } else if (release.expected)
    review(
      "No matching CI build",
      "Expected " + release.expected + ". No CI bundle was loaded.",
    );
  if (run.issues.length && !run.blockers) run.status = "REVIEW";
  return run;
}
