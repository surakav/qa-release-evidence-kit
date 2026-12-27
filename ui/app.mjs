import {
  analyze,
  escapeHtml as e,
  reportHTML,
  reportMarkdown,
  STATUS,
} from "./evidence.mjs";
import { FORMATS, parseInput, combineInputs, breakdown } from "./formats.mjs";
import { SAMPLES as templates } from "./samples.mjs";
import { LEVELS, MODES, applyPlan } from "./vmodel.mjs";
import {
  hasBundleShape,
  reconcileReportScope,
  executionTime,
  makeSharedBundle,
  serializeBundle,
  records,
} from "./bundle.mjs";
import {
  jira,
  baseline,
  assess,
  defaultRisk,
  refineSharedScope,
} from "./jira.mjs";
import { project, request, preview, openIssue } from "jira-host";
import * as sampleHost from "../examples/preview.mjs";
import { makeRun, readEvidence } from "./ingestion.mjs";
const SAMPLES = [
  {
    label: "Blank manual test template",
    filename: "manual-template.csv",
    mime: "text/csv",
    content:
      "id,title,status,test_level,execution_type,requirement_ids\nMAN-01,Review the service handoff,NotExecuted,sit,manual,\nMAN-02,Confirm acceptance criteria,NotExecuted,uat,manual,\n",
  },
  ...templates.filter((x) => x.format !== "requirements"),
];
let api = jira(request);
let sampleMode = false;
let jiraVersion = "";
const $ = (id) => document.getElementById(id);
let stageSettings = "";
let staged = [],
  stageErrors = [],
  selectedFiles = [];
let files = [],
  run,
  epoch = 0,
  release,
  space,
  versions = [];
const statuses = {
  Passed: "#119e79",
  Failed: "#e3505b",
  Flaky: "#edaa32",
  Skipped: "#9cabbe",
  Blocked: "#8660d9",
  "Expected failure": "#bf6c38",
  Unknown: "#414e63",
};
const count = (n, label) => n + " " + label + (n === 1 ? "" : "s");
let model,
  modelView = "levels";
let activeLevel = "Blocker",
  exactRequirement = null;
function updateTitle() {
  $("reportTitle").textContent = release.version.name;
  $("dateText").textContent = release.version.releaseDate
    ? "Release date " + release.version.releaseDate
    : "Unscheduled";
  $("mode").textContent = release.version.released ? "Released" : "Unreleased";
  $("demoTag").hidden = !(preview || sampleMode);
  $("trySample").hidden = preview || sampleMode;
  $("exitSample").hidden = !sampleMode;
  $("onboarding").hidden = Boolean(release.ci?.file || files.some((f) => !f.locked));
  $("scopeCount").textContent = count(
    release.items.length,
    "visible Jira issue",
  );
  $("tagExample").textContent =
    "[" + (release.items[0]?.key || space.key + "-123") + "]";
  const ci = release.ci;
  const local = files.find((f) => !f.locked);
  $("ciText").textContent = release.ciError
    ? local
      ? "Local preview · shared evidence unavailable"
      : "Could not load CI evidence"
    : local
      ? "Local preview · " + (local.build || "build unverified")
      : ci?.file
        ? "CI · " +
          ci.build +
          " · " +
          new Date(ci.ranAt).toLocaleDateString("en-GB") +
          " · " +
          ci.key
        : ci
          ? "No CI run for this version"
          : "No visible CI ticket";
  $("ciValues").textContent = [
    "JIRA_PROJECT_ID=" + space.id,
    "JIRA_VERSION_ID=" + release.version.id,
    "JIRA_TICKET=" + (ci?.key || space.key + "-<ticket number>"),
  ].join("\n");
  $("reset").disabled = !files.some((f) => !f.locked) && !release.importError;
  $("sourceBadge").textContent = count(activeFiles().length, "source");
  $("saveBundle").disabled = !local;
  $("saveRun").disabled = !local;
  $("useSharedBuild").hidden = !ci?.file?.buildStartedAt;
  const builds = ci?.builds || [];
  $("sharedBuildRow").hidden = !builds.length || Boolean(local);
  $("sharedBuild").replaceChildren(...builds.map((b) => new Option(b.build, b.build)));
  $("sharedBuild").value = ci?.build || "";
  const expected = ci?.file?.jobs || [];
  $("sharedSummary").textContent = expected.length
    ? expected.filter((j) => ["Received", "Arrived late"].includes(j.state)).length +
      " of " + expected.length + " expected jobs received"
    : "Expected jobs are unconfigured";
}
const css = (s) => s.toLowerCase().replace(/\s+/g, "-");
const pill = (s) => '<span class="pill ' + css(s) + '">' + e(s) + "</span>";
function rowSegments(row) {
  return [row.passed, row.failed, row.other]
    .map(
      (n, i) =>
        '<span style="width:' +
        (n / Math.max(1, row.total)) * 100 +
        "%;background:" +
        [statuses.Passed, statuses.Failed, "#c4cfe0"][i] +
        '"></span>',
    )
    .join("");
}
function renderBreakdown() {
  if (!run) return;
  const grouped = breakdown(run.tests, $("groupBy").value);
  $("breakdownBody").innerHTML = grouped
    .map(
      (row) =>
        "<tr><td><strong>" +
        e(row.name) +
        "</strong></td><td>" +
        row.total +
        "</td><td>" +
        row.passed +
        "</td><td>" +
        row.failed +
        "</td><td>" +
        row.other +
        '</td><td><div class="small-bar" role="img" aria-label="' +
        row.passed +
        " passed, " +
        row.failed +
        " failed, " +
        row.other +
        ' other">' +
        rowSegments(row) +
        "</div></td></tr>",
    )
    .join("");
  $("breakdownEmpty").hidden = grouped.length > 0;
}
function activeFiles() {
  const local = files.some((f) => !f.locked);
  return local
    ? files.filter((f) => !f.locked || f.formatName === "Jira Fix Version")
    : files;
}
function render() {
  const currentFiles = activeFiles();
  const data = combineInputs(currentFiles);
  const local = currentFiles.filter((f) => !f.locked);
  const observed = local.flatMap((f) => f.sources || []);
  const actual = local.length
    ? {
        ...release,
        ci:
          observed.length && observed.every((s) => s.ranAt)
            ? {
                build: local[0].build,
                ranAt: observed[0].ranAt,
                file: { tests: data.tests, sources: observed },
              }
            : null,
      }
    : release;
  run = assess(
    analyze(data.tests, [], baseline(release.items, release.risks)),
    actual,
  );
  if (local.length && (!local[0].build || !actual.ci)) {
    run.issues.push({
      level: "Review",
      title: "Unverified local build",
      detail:
        "Confirm the build ID and execution time before relying on these results for sign-off.",
    });
    if (!run.blockers) run.status = "REVIEW";
  }
  model = applyPlan(run, release.requireAllLevels);
  renderModel();
  updateTitle();
  $("total").textContent = $("chartCount").textContent = run.tests.length;
  $("sourceCount").textContent =
    count(breakdown(run.tests, "framework").length, "framework") +
    " · " +
    count(breakdown(run.tests, "platform").length, "platform");
  $("passRate").textContent = run.passRate === null ? "—" : run.passRate + "%";
  $("passMeta").textContent = run.totalExecuted
    ? run.counts.Passed + " passed / " + run.totalExecuted + " executed"
    : "No executed tests";
  $("passVisual").style.width = (run.passRate ?? 0) + "%";
  const n = run.coverage.length;
  $("coverage").innerHTML = n ? run.covered + "<em> / " + n + "</em>" : "—";
  $("coverageMeta").textContent = n
    ? run.executedCoverage + " with execution evidence"
    : "No in-scope baseline";
  $("coverageVisual").innerHTML =
    n > 0 && n <= 16
      ? Array.from(
          { length: n },
          (_, i) =>
            '<span class="' + (i < run.covered ? "fill" : "") + '"></span>',
        ).join("")
      : '<span class="fill" style="flex:none;width:' +
        (n ? (run.covered / n) * 100 : 0) +
        '%"></span>';
  const review = files.length ? run.issues.length - run.blockers : 0;
  $("issueTotal").textContent = files.length ? run.issues.length : 0;
  $("issueMeta").innerHTML =
    '<b class="' +
    (run.blockers ? "danger" : "") +
    '">' +
    run.blockers +
    " blocking</b> · " +
    review +
    " for review";
  $("blocks").textContent = "Blocking (" + run.blockers + ")";
  $("reviews").textContent = "Review (" + review + ")";
  const state = !files.length
    ? "empty-state"
    : run.status === "BLOCK"
      ? "hold"
      : run.status === "REVIEW"
        ? "review"
        : "ready";
  $("gate").className = "gate " + state;
  $("gateTitle").textContent = {
    "empty-state": "Import evidence to begin",
    hold: "Hold release",
    review: "Review required",
    ready: "Ready for owner review",
  }[state];
  const critical = run.coverage.filter(
    (r) =>
      r.risk === "Critical" &&
      (r.status !== "Covered" || r.state === "open risk"),
  );
  const criticalIds = new Set(critical.map((r) => r.id));
  const unmatched = run.issues.filter(
    (i) =>
      i.level === "Blocker" &&
      i.test &&
      !i.test.requirements.some((id) => criticalIds.has(id)),
  );
  let reason =
    count(run.blockers, "blocking signal") +
    (critical.length && !unmatched.length
      ? " across " + count(critical.length, "critical Jira issue")
      : "") +
    ". ";
  const first = critical
    .slice(0, 3)
    .map((r) => r.id)
    .join(", ");
  reason += first
    ? "Check " +
      first +
      (critical.length > 3 ? " and other affected issues." : ".")
    : "Investigate critical tests before sign-off.";
  $("gateWhy").textContent =
    state === "hold"
      ? reason
      : state === "review"
        ? count(review, "finding") +
          " to review before sign-off. Check the evidence and resolve any gaps."
        : state === "ready"
          ? "No findings for the visible Jira scope. Final approval belongs to the release owner."
          : "Choose Import results to add test reports and a requirements baseline.";
  activeLevel = run.blockers ? "Blocker" : "Review";
  renderFindings();
  const visible = STATUS.filter((s) => run.counts[s]);
  let angle = 0;
  const segments = visible.map((s) => {
    const start = angle;
    angle += (run.counts[s] / run.tests.length) * 360;
    const gap = visible.length > 1 ? Math.min(1.7, (angle - start) * 0.12) : 0;
    return (
      statuses[s] +
      " " +
      start +
      "deg " +
      (angle - gap) +
      "deg,white " +
      (angle - gap) +
      "deg " +
      angle +
      "deg"
    );
  });
  $("bar").style.background = segments.length
    ? "conic-gradient(" + segments.join(",") + ")"
    : "#e7ebf3";
  $("bar").setAttribute(
    "aria-label",
    STATUS.map((s) => s + ": " + run.counts[s]).join(", "),
  );
  $("legend").innerHTML =
    visible
      .map(
        (s) =>
          '<button type="button" data-outcome="' +
          s +
          '" title="View tests"><i style="background:' +
          statuses[s] +
          '"></i>' +
          s +
          "<b>" +
          run.counts[s] +
          "</b><span>" +
          Math.round((run.counts[s] / run.tests.length) * 100) +
          "%</span></button>",
      )
      .join("") || "<p>No test results</p>";
  $("export").disabled = !run.tests.length && !n;

  $("reqBody").innerHTML = run.coverage
    .map(
      (r) =>
        '<tr><td><button class="textlink" data-key="' +
        e(r.id) +
        '">' +
        e(r.id) +
        "</button><small>" +
        e(r.title) +
        "</small><small>" +
        e(r.category) +
        " · " +
        e(r.workflow) +
        " · " +
        e(r.priority) +
        "</small></td><td>" +
        pill(r.risk) +
        "</td><td>" +
        pill(r.status) +
        (r.state === "open risk" ? "<small>Open risk</small>" : "") +
        "</td><td>" +
        (r.tests.length
          ? '<button class="textlink" data-req="' +
            e(r.id) +
            '">' +
            count(r.tests.length, "test") +
            "</button>"
          : "0") +
        "</td><td>" +
        e(r.owner) +
        "</td></tr>",
    )
    .join("");
  $("reqEmpty").hidden = run.coverage.length > 0;
  $("exportHTML").disabled = !run.tests.length && !run.coverage.length;
  $("exportMD").disabled = $("exportHTML").disabled;
  $("importsList").innerHTML = files.length
    ? files
        .map(
          (f, i) =>
            '<div class="import-row"><div class="import-doc"><div class="file-icon">' +
            e(f.filename.split(".").at(-1).toUpperCase().slice(0, 5)) +
            '</div><div class="import-copy"><strong>' +
            e(f.filename) +
            "</strong><small>" +
            e(f.formatName) +
            " · " +
            (f.tests.length
              ? f.tests.length + " test cases"
              : f.requirements.length + " requirements") +
            "</small><small>" +
            e(f.warnings.filter((w) => !w.startsWith("Detected ")).join(" ")) +
            (f.sources?.length
              ? "</small><small>" +
                e(
                  f.sources
                    .map((s) =>
                      [s.provider, s.job, s.executionId, s.ranAt]
                        .filter(Boolean)
                        .join(" · "),
                    )
                    .join(" | "),
                )
              : "") +
            "</small></div></div>" +
            (f.locked
              ? '<span class="pill">Jira</span>'
              : '<button class="remove" data-index="' +
                i +
                '" type="button" aria-label="Remove ' +
                e(f.filename) +
                '">Remove</button>') +
            "</div>",
        )
        .join("")
    : '<p class="empty">No files imported. Choose one or more reports above.</p>';
  renderBreakdown();
  renderTests();
  renderSharedHistory();
}
function renderSharedHistory() {
  const ci = files.some((f) => !f.locked) ? null : release.ci;
  const history = ci?.file?.history || [];
  $("executionHistory").hidden = !history.length;
  $("historyBody").innerHTML = history.map((entry) =>
    "<tr><td>" + e(entry.provider) + "<small>" + e(entry.job) +
    "</small></td><td>" + entry.attempt + "</td><td>" +
    e(entry.executionId) + "<small>" + e(entry.ranAt) +
    "</small></td><td>" + pill(entry.state) + "</td><td>" +
    entry.passed + " / " + entry.total +
    (entry.failed ? "<small>" + entry.failed + " failed</small>" : "") +
    "</td></tr>",
  ).join("");
  $("expectedJobList").replaceChildren(...(ci?.file?.jobs || []).map((job) => {
    const line = document.createElement("li");
    line.textContent = job.provider + " / " + job.job + " · " + job.state;
    return line;
  }));
}
function renderModel() {
  const { rows, issues, represented, planned, satisfied } = model;
  const byIssue = modelView === "issues";
  $("vmLevels").setAttribute("aria-pressed", String(!byIssue));
  $("vmIssues").setAttribute("aria-pressed", String(byIssue));
  $("vmSummary").textContent =
    represented +
    " of " +
    LEVELS.length +
    " test levels have results. " +
    (planned
      ? satisfied + " of " + planned + " required issue and level pairs pass."
      : "No V-model requirements configured for this release.");
  $("vmCaption").textContent = byIssue
    ? "Scroll the table to see all six levels. Passing requires every linked case to pass and all required execution types to be present."
    : "Counts show submitted cases. Issues passing counts visible Jira issues with passing evidence at that level.";
  const cell = (value, label = "") =>
    "<td>" +
    (label
      ? '<span class="vm-mobile-label" aria-hidden="true">' +
        e(label) +
        "</span>"
      : "") +
    value +
    "</td>";
  const button = (level, label, { mode = "", issue = "", tone = "" } = {}) =>
    '<button type="button" class="vm-result ' +
    tone +
    '" data-level="' +
    e(level) +
    '" data-method="' +
    e(mode) +
    '" data-issue="' +
    e(issue) +
    '">' +
    label +
    "</button>";
  const table = (heads, body) =>
    '<div class="vm-table ' +
    (byIssue ? "vm-issue-table" : "vm-level-table") +
    '" tabindex="0" role="region" aria-label="' +
    (byIssue ? "Coverage by Jira issue" : "Results by test level") +
    '"><table><thead><tr>' +
    heads.map((h) => '<th scope="col">' + e(h) + "</th>").join("") +
    "</tr></thead><tbody>" +
    body +
    "</tbody></table></div>";
  const issueBody = () =>
    issues
      .map(
        (i) =>
          "<tr>" +
          '<th scope="row"><button class="textlink" data-key="' +
          e(i.id) +
          '">' +
          e(i.id) +
          "</button><small>" +
          e(i.title) +
          "</small></th>" +
          i.cells
            .map((c) => {
              const status =
                c.status === "Missing" && !c.planned ? "No evidence" : c.status;
              const label =
                e(status) +
                (c.planned ? "<small>Required</small>" : "") +
                (c.missing.length
                  ? "<small>Missing " +
                    e(c.missing.join(" and ").toLowerCase()) +
                    "</small>"
                  : "");
              return cell(
                c.total
                  ? button(c.row.name, label, {
                      issue: i.id,
                      tone: "vm-" + status.toLowerCase(),
                    })
                  : '<span class="vm-empty">' + label + "</span>",
              );
            })
            .join("") +
          "</tr>",
      )
      .join("");
  const levelsBody = () =>
    rows
      .filter((r) => r.total || r.id !== "unclassified")
      .map(
        (r) =>
          "<tr>" +
          '<th scope="row">' +
          (r.total ? button(r.name, e(r.name)) : e(r.name)) +
          "<small>" +
          e(r.basis) +
          "</small></th>" +
          r.methods
            .map((m) =>
              cell(
                m.total
                  ? button(
                      r.name,
                      "<b>" +
                        m.total +
                        "</b><small>" +
                        m.passed +
                        " passed" +
                        (m.failed ? " · " + m.failed + " failed" : "") +
                        "</small>",
                      { mode: m.mode },
                    )
                  : '<span class="vm-empty" aria-label="0 cases">—</span>',
                m.mode,
              ),
            )
            .join("") +
          cell(r.total ? r.passed + " / " + r.total : "—", "Cases passed") +
          cell(
            r.id !== "unclassified" && issues.length
              ? r.verified + " / " + issues.length
              : "—",
            "Issues passing",
          ) +
          "</tr>",
      )
      .join("");
  $("vmGrid").innerHTML = byIssue
    ? issues.length
      ? table(["Jira issue", ...LEVELS.map((x) => x[1])], issueBody())
      : '<p class="empty">No visible issues for this Fix Version.</p>'
    : table(
        ["Test level", ...MODES, "Cases passed", "Issues passing"],
        levelsBody(),
      );
}
$("vmLevels").onclick = () => {
  modelView = "levels";
  renderModel();
};
$("vmIssues").onclick = () => {
  modelView = "issues";
  renderModel();
};
$("vmGrid").onclick = (ev) => {
  const b = ev.target.closest("[data-level]");
  if (!b) return;
  showTests("", b.dataset.issue || null, b.dataset.level, b.dataset.method);
  $("levelFilter").focus();
};
const allLevels = [...LEVELS.map(([, label]) => label), "Unclassified"];
for (const [id, label, values] of [
  ["levelFilter", "All levels", allLevels],
  ["methodFilter", "All execution types", MODES],
  ["ctxTestLevel", "From report or unclassified", allLevels],
  ["ctxExecutionType", "From report or unspecified", MODES],
]) {
  $(id).replaceChildren(
    new Option(label, ""),
    ...values.map((v) => new Option(v, v)),
  );
}
function renderTests() {
  if (!run) return;
  let query = $("testSearch").value.trim().toLowerCase(),
    filter = $("statusFilter").value;
  const found = run.tests.filter(
    (t) =>
      (!filter || t.status === filter) &&
      (!$("levelFilter").value ||
        (t.testLevel || "Unclassified") === $("levelFilter").value) &&
      (!$("methodFilter").value ||
        (t.executionType || "Unspecified") === $("methodFilter").value) &&
      (exactRequirement !== null
        ? t.requirements.includes(exactRequirement)
        : !query ||
          [
            t.title,
            t.full,
            t.project,
            t.id,
            t.framework,
            t.platform,
            t.device,
            t.os,
            t.browser,
            t.environment,
            t.input,
            ...t.requirements,
          ]
            .join(" ")
            .toLowerCase()
            .includes(query)),
  );
  $("testBody").innerHTML = found
    .map(
      (t) =>
        "<tr><td><strong>" +
        e(t.title) +
        "</strong><small>" +
        e(t.input || "Sample") +
        (t.evidenceJob
          ? "</small><small>" +
            e(
              [t.evidenceSource, t.evidenceJob, t.evidenceBuild, t.evidenceAt]
                .filter(Boolean)
                .join(" · "),
            )
          : "") +
        (t.notes ? " · " + e(t.notes.slice(0, 130)) : "") +
        "</small></td><td>" +
        e(t.testLevel || "Unclassified") +
        "<small>" +
        e(
          [
            t.executionType || "Unspecified",
            t.framework || t.source,
            t.project,
          ].join(" · "),
        ) +
        "</small></td><td>" +
        e(t.platform) +
        "<small>" +
        e(
          [t.device, t.os, t.browser, t.environment, t.runId]
            .filter((x) => x && x !== "Unspecified")
            .join(" · ") || "Context not supplied",
        ) +
        "</small></td><td>" +
        pill(t.status) +
        "<small>" +
        e(t.rawStatus || t.status) +
        "</small></td><td>" +
        pill(t.risk) +
        "</td><td>" +
        e(t.requirements.join(", ") || "Unmapped") +
        "</td></tr>",
    )
    .join("");
  $("testEmpty").hidden = !!found.length;
  $("resultsLabel").textContent =
    found.length + " of " + run.tests.length + " cases";
}
function clearNotices() {
  $("fileError").hidden =
    $("fileNotice").hidden =
    $("reviewImported").hidden =
      true;
  $("reportFile").value = "";
  clearStage();
  $("shareStatus").hidden = true;
  release.importError = false;
}
async function fingerprint(buffer, raw) {
  if (globalThis.crypto?.subtle) {
    const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", buffer));
    return (
      "sha256:" +
      Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join("")
    );
  }
  return "content:" + raw;
}

function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type })),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
$("formatSelect").innerHTML = Object.entries(FORMATS)
  .filter(([id]) => id !== "requirements")
  .map(([v, n]) => '<option value="' + e(v) + '">' + e(n) + "</option>")
  .join("");
$("statusFilter").innerHTML += STATUS.map(
  (s) => "<option>" + s + "</option>",
).join("");
$("reset").onclick = () =>
  confirmClear(() => {
    epoch++;
    files = files.filter((f) => f.locked);
    clearNotices();
    resetFilters();
    render();
  });
$("testSearch").oninput = () => {
  exactRequirement = null;
  renderTests();
};
$("statusFilter").onchange =
  $("levelFilter").onchange =
  $("methodFilter").onchange =
    renderTests;

document
  .querySelectorAll("[data-policy]")
  .forEach((b) => (b.onclick = () => $("policy").showModal()));
function toggleExport(open) {
  $("menu").hidden = !open;
  $("export").setAttribute("aria-expanded", open);
}
$("export").onclick = () => toggleExport($("menu").hidden);
document.addEventListener("click", (ev) => {
  if (!ev.target.closest("#export")) toggleExport(false);
});
document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape" && !$("menu").hidden) {
    toggleExport(false);
    $("export").focus();
  }
});
$("blocks").onclick = () => {
  activeLevel = "Blocker";
  renderFindings();
};
$("reviews").onclick = () => {
  activeLevel = "Review";
  renderFindings();
};
function resetFilters() {
  exactRequirement = null;
  $("testSearch").value = "";
  $("statusFilter").value =
    $("levelFilter").value =
    $("methodFilter").value =
      "";
}
function showTests(status = "", req = null, level = "", method = "") {
  resetFilters();
  exactRequirement = req;
  $("testSearch").value = req || "";
  $("statusFilter").value = status;
  $("levelFilter").value = level;
  $("methodFilter").value = method;
  renderTests();
  location.hash = "tests";
  tab(false);
}
$("allCases").onclick = () => showTests();
$("legend").onclick = (ev) => {
  const b = ev.target.closest("[data-outcome]");
  if (b) showTests(b.dataset.outcome);
};
$("reqBody").onclick = $("issueList").onclick = (ev) => {
  const b = ev.target.closest("[data-req]");
  if (b) showTests("", b.dataset.req);
};

$("groupBy").addEventListener("change", renderBreakdown);
$("formatSamples").innerHTML = SAMPLES.map(
  (s, i) =>
    '<button class="sample" data-sample="' +
    i +
    '" type="button">' +
    e(s.label) +
    "<small>" +
    e(s.filename) +
    "</small></button>",
).join("");
$("formatSamples").addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-sample]");
  if (!b) return;
  const s = SAMPLES[Number(b.dataset.sample)];
  download(s.filename, s.content, s.mime);
});
$("importsList").addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-index]");
  if (!b || files[Number(b.dataset.index)]?.locked) return;
  epoch++;
  files = files.filter((f, i) => i !== Number(b.dataset.index));
  if (!files.some((f) => !f.locked)) clearNotices();
  resetFilters();
  render();
});
function tab(req) {
  $("reqPane").hidden = !req;
  $("testPane").hidden = req;
  for (const [id, on] of [
    ["reqTab", req],
    ["testTab", !req],
  ]) {
    $(id).classList.toggle("active", on);
    $(id).setAttribute("aria-selected", String(on));
    $(id).tabIndex = on ? 0 : -1;
  }
}
function chooseTab(req) {
  tab(req);
  history.replaceState(null, "", req ? "#evidence" : "#tests");
}
$("reqTab").addEventListener("click", () => chooseTab(true));
$("testTab").addEventListener("click", () => chooseTab(false));
for (const id of ["reqTab", "testTab"])
  $(id).addEventListener("keydown", (ev) => {
    if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(ev.key)) {
      ev.preventDefault();
      const req = ev.key === "Home" || (ev.key !== "End" && id === "testTab");
      chooseTab(req);
      $(req ? "reqTab" : "testTab").focus();
    }
  });
tab(true);
function decode(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === 0xff && bytes[1] === 0xfe)
    return new TextDecoder("utf-16le", { fatal: true }).decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff)
    return new TextDecoder("utf-16be", { fatal: true }).decode(bytes);
  if (bytes[0] === 0x3c && bytes[1] === 0x00)
    return new TextDecoder("utf-16le", { fatal: true }).decode(bytes);
  if (bytes[0] === 0x00 && bytes[1] === 0x3c)
    return new TextDecoder("utf-16be", { fatal: true }).decode(bytes);
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}
function clearStage() {
  selectedFiles = [];
  staged = [];
  stageErrors = [];
  $("staged").hidden = true;
  $("acceptStage").disabled = true;
}
function showImportError(errors) {
  $("fileError").hidden = !errors.length;
  $("fileError").textContent = errors.join("\n");
}
function inputContext() {
  return Object.fromEntries(
    [
      "TestLevel",
      "ExecutionType",
      "Platform",
      "Framework",
      "Environment",
      "Device",
      "Os",
      "Browser",
      "RunId",
    ]
      .map((k) => [k[0].toLowerCase() + k.slice(1), $("ctx" + k).value.trim()])
      .filter(([, v]) => v),
  );
}
function showStage(entries, errors) {
  $("staged").hidden = false;
  $("stagedList").innerHTML =
    entries
      .map((f) => {
        const levels = [...new Set(f.tests.map((t) => t.testLevel))].join(", ");
        const methods = [...new Set(f.tests.map((t) => t.executionType))].join(
          ", ",
        );
        return (
          "<p><strong>" +
          e(f.filename) +
          "</strong><small>" +
          e(
            f.formatName +
              " · " +
              f.tests.length +
              " cases · " +
              levels +
              " · " +
              methods,
          ) +
          "</small></p>"
        );
      })
      .join("") || "<p>No usable files in this selection.</p>";
  $("acceptStage").disabled = !entries.length;
  showImportError(errors);
}
function settingsKey() {
  return JSON.stringify([
    inputContext(),
    ...[
      "formatSelect",
      "localBuild",
      "localProvider",
      "localExecution",
      "localRanAt",
      "localJob",
      "localAttempt",
      "localBuildStartedAt",
    ].map((id) => $(id).value),
  ]);
}
async function stageFiles(list) {
  if (!list.length || !release) return;
  const generation = ++epoch,
    entries = [],
    errors = [];
  staged = [];
  selectedFiles = list;
  stageSettings = settingsKey();
  $("fileNotice").hidden = $("reviewImported").hidden = true;
  $("acceptStage").disabled = true;
  const build = $("localBuild").value.trim();
  const date = $("localRanAt").value.trim();
  const context = inputContext();
  const format = $("formatSelect").value;
  const provider = $("localProvider").value.trim() || "Local file";
  const execution = $("localExecution").value.trim() || build;
  const job = $("localJob").value.trim();
  const attempt = Number($("localAttempt").value || "1");
  let duplicateFiles = 0;
  let bytes = 0,
    cases = 0;
  if (list.length > 200) errors.push("Choose at most 200 files at a time.");
  for (const f of list.slice(0, 200)) {
    if (generation !== epoch) return;
    try {
      if (f.size > 20 * 1024 * 1024 || (bytes += f.size) > 40 * 1024 * 1024)
        throw Error("File or batch exceeds the import limit.");
      const buffer = await f.arrayBuffer(),
        raw = decode(buffer);
      const fp = await fingerprint(buffer, raw);
      if (generation !== epoch) return;
      if ([...files, ...entries].some((x) => x.fingerprint === fp)) {
        duplicateFiles++;
        continue;
      }
      let data;
      if (raw.trim().startsWith("{")) {
        try {
          data = JSON.parse(raw);
        } catch {
          /* The format parser handles JSON errors. */
        }
      }
      let parsed;
      if (hasBundleShape(data)) {
        parsed = refineSharedScope(
          readEvidence(
            data,
            space.id,
            release.version.id,
            f.name,
            build || release.expected,
          ),
          release.items,
        );
        if (parsed.excluded)
          throw Error(
            "This bundle links tests to issues outside your visible release. Ask the report owner for a scoped bundle.",
          );
        if (
          release.ci?.file &&
          parsed.build === release.ci.build &&
          f.name === release.ci.file.filename
        )
          throw Error("This shared bundle is already loaded.");
      } else {
        const expected = release.expected;

        parsed = parseInput(raw, { format, filename: f.name, context });
        if (parsed.requirements.length)
          throw Error(
            "Jira already supplies the requirements for this version.",
          );
        const checkedBuild = reconcileReportScope(parsed, {
          projectId: space.id,
          versionId: release.version.id,
          build,
        });
        if (expected && checkedBuild !== expected)
          throw Error("Enter the expected build before importing raw reports.");
        const timestamp = date ? executionTime(date) : "";
        parsed.build = checkedBuild;
        parsed.sources = [
          {
            provider,
            job: job || f.name,
            attempt,
            executionId: execution || checkedBuild,
            build: checkedBuild,
            ranAt: timestamp,
            format: parsed.formatName,
            tests: records(parsed.tests),
          },
        ];
        parsed.tests = parsed.tests.map((t) => ({
          ...t,
          runId: t.runId || execution || checkedBuild,
          evidenceSource: provider,
          evidenceJob: job || f.name,
          evidenceBuild: checkedBuild,
          evidenceAt: timestamp,
        }));
      }
      cases += parsed.tests.length;
      if (cases > 30000)
        throw Error("The workspace limit is 30,000 test cases.");
      entries.push({ ...parsed, fingerprint: fp, locked: false });
    } catch (error) {
      errors.push(
        f.name + ": " + (error.message || "Unable to read the file."),
      );
    }
  }
  if (generation !== epoch) return;
  staged = entries;
  stageErrors = errors;
  showStage(staged, stageErrors);
  if (duplicateFiles) {
    $("fileNotice").hidden = false;
    $("fileNotice").textContent = duplicateFiles + " duplicate file(s) already present.";
  }
}
$("reportFile").addEventListener("change", (ev) =>
  stageFiles([...ev.target.files]),
);
for (const event of ["dragover", "dragleave", "drop"])
  $("dropArea").addEventListener(event, (ev) => {
    ev.preventDefault();
    $("dropArea").classList.toggle("dragging", event === "dragover");
    if (event === "drop") stageFiles([...ev.dataTransfer.files]);
  });
for (const id of [
  "formatSelect",
  "ctxTestLevel",
  "ctxExecutionType",
  "localBuild",
  "localProvider",
  "localExecution",
  "localRanAt",
  "localJob",
  "localAttempt",
  "localBuildStartedAt",
  ...Array.from(
    document.querySelectorAll("#contextDetails input,#contextDetails select"),
    (el) => el.id,
  ),
]) {
  $(id).addEventListener("change", () => {
    if (selectedFiles.length && stageSettings !== settingsKey())
      stageFiles(selectedFiles);
  });
}
$("discardStage").onclick = () => {
  epoch++;
  clearStage();
  $("reportFile").value = "";
  showImportError([]);
};
function prepareLocalBundle(local) {
  const first = local[0];
  const sources = local.flatMap((f) => f.sources || []);
  if (local.some((f) => !f.sources?.length))
    throw Error(
      "Convert legacy bundles from their original reports before recombining.",
    );
  return makeSharedBundle(
    {
      projectId: String(space.id),
      versionId: String(release.version.id),
      build: first.build,
      ranAt: sources[0]?.ranAt,
    },
    sources,
  );
}
$("acceptStage").onclick = () => {
  const previous = files.filter((f) => !f.locked);
  const active = [...previous, ...staged];
  const build = active[0]?.build;
  if (!staged.length) return;
  try {
    if (active.some((f) => f.build !== build) || (!build && previous.length))
      throw Error(
        "Use one common build. Clear local evidence before switching builds or importing another unverified batch.",
      );
    if (active.reduce((sum, f) => sum + f.tests.length, 0) > 30000)
      throw Error("The workspace limit is 30,000 test cases.");
    const cards = active.flatMap((f) => f.sources || []);
    const jobs = cards.map((s) =>
      (s.provider + "|" + s.job).trim().toLowerCase(),
    );
    if (new Set(jobs).size !== jobs.length)
      throw Error("A job already exists. Keep one attempt per source and job.");
    if (
      active.length > 1 &&
      build &&
      cards.every((s) => s.ranAt && s.executionId) &&
      active.every((f) => f.sources?.length)
    )
      prepareLocalBundle(active);
    files = [...files.filter((f) => f.locked), ...active];
    release.importError = stageErrors.length > 0;
    const count = staged.length;
    showImportError(stageErrors);
    clearStage();
    $("reportFile").value = "";
    resetFilters();
    render();
    $("fileNotice").hidden = $("reviewImported").hidden = false;
    $("fileNotice").textContent =
      count + " file" + (count === 1 ? "" : "s") + " imported.";
  } catch (error) {
    release.importError = true;
    showImportError([...stageErrors, error.message]);
    render();
  }
};
$("saveBundle").onclick = () => {
  const status = $("shareStatus");
  status.hidden = false;
  try {
    const bundle = prepareLocalBundle(files.filter((f) => !f.locked));
    const filename =
      "evidence-" +
      bundle.versionId +
      "-" +
      bundle.build.replace(/[^\w.-]/g, "-") +
      ".json";
    download(filename, serializeBundle(bundle), "application/json");
    status.textContent =
      "Bundle downloaded. Review its contents before attaching it to the evidence ticket.";
  } catch (error) {
    status.textContent = error.message;
  }
};
$("useSharedBuild").onclick = () => {
  const ci = release.ci;
  $("localBuild").value = ci.build;
  $("localBuildStartedAt").value = ci.file.buildStartedAt;
  if (selectedFiles.length) stageFiles(selectedFiles);
};
$("saveRun").onclick = () => {
  const status = $("shareStatus");
  status.hidden = false;
  try {
    const local = files.filter((f) => !f.locked);
    const combined = prepareLocalBundle(local);
    const bundle = makeRun({
      ...combined,
      buildStartedAt: $("localBuildStartedAt").value.trim(),
      expectedJobs: combined.build === release.ci?.build
        ? release.ci.file.expectedJobs || [] : [],
    }, local.flatMap((f) => f.sources));
    download("evidence-" + bundle.versionId + "-run-local-" + Date.now() + ".json",
      serializeBundle(bundle), "application/json");
    status.textContent = "Run downloaded. Review it and attach it to the evidence issue to consolidate with matching jobs.";
  } catch (error) {
    status.textContent = error.message;
  }
};
function metadata() {
  const visible = activeFiles();
  const local = visible.some((f) => !f.locked);
  const ci = local ? null : release.ci;
  const notes = [
    "Visible issues only · " +
      space.key +
      " · Fix Version " +
      release.version.id +
      " · synced " +
      release.synced,
    "Unfinished issues are open risks. Priority mapping: " +
      [...release.risks].map(([k, v]) => k + " = " + v).join(", ") +
      ". The release-blocker label forces critical risk.",
    "Maximum CI age: " +
      release.age +
      " days. Expected build: " +
      (release.expected || "not set") +
      ".",
    ci?.file
      ? "CI " +
        ci.build +
        " · " +
        ci.ranAt +
        " · " +
        ci.key +
        " · uploaded by " +
        ci.author
      : local
        ? "Tab-only evidence · " +
          (visible.find((f) => !f.locked).build || "unverified build")
        : release.ciError || "No shared CI evidence.",
  ];
  notes.push(...(ci?.file?.ingestionWarnings || []));
  return {
    demo: preview || sampleMode,
    model,
    name: space.key + " / " + release.version.name,
    date: new Date().toISOString().slice(0, 10),
    notes,
    inputs: visible.map((f) => ({
      name: f.filename,
      format: f.formatName,
      tests: f.tests.length,
      requirements: f.requirements.length,
    })),
  };
}
$("exportHTML").addEventListener("click", () =>
  download(
    "release-evidence-report.html",
    reportHTML(run, metadata()),
    "text/html",
  ),
);
$("exportMD").addEventListener("click", () =>
  download(
    "release-evidence-report.md",
    reportMarkdown(run, metadata()),
    "text/markdown",
  ),
);

function renderFindings() {
  const blocking = activeLevel === "Blocker";
  $("blocks").setAttribute("aria-pressed", blocking);
  $("reviews").setAttribute("aria-pressed", !blocking);
  const reqs = new Map(run.coverage.map((r) => [r.id, r]));
  const groups = new Map();
  for (const x of (files.length ? run.issues : []).filter(
    (i) => i.level === activeLevel,
  )) {
    const links = x.test?.requirements.filter((id) => reqs.has(id)) || [];
    const id =
      x.requirement ||
      (links.length === 1 &&
      (!blocking || reqs.get(links[0]).risk === "Critical")
        ? links[0]
        : null);
    if (!groups.has(id || x))
      groups.set(id || x, { req: reqs.get(id), items: [] });
    groups.get(id || x).items.push(x);
  }
  $("issueList").innerHTML =
    Array.from(groups.values(), ({ req, items }) => {
      const first = items[0],
        title = req ? req.title : first.title;
      const desc = req
        ? req.id + "  ·  " + req.owner + "  ·  " + count(items.length, "signal")
        : first.detail;
      const status = req
        ? items.some((i) => i.title.startsWith("Issue updated since CI"))
          ? "Review"
          : req.state === "open risk"
            ? "Open risk"
            : req.status
        : first.test?.status || activeLevel;
      const guide = req
        ? items.some((i) => i.title.startsWith("Issue updated since CI"))
          ? "Review the issue changes and confirm the build."
          : !req.tests.length
            ? "Add a test for this requirement and attach its result."
            : req.status === "Failing"
              ? "Investigate failed checks and rerun them before sign-off."
              : req.state === "open risk"
                ? "Record the risk decision with the release owner."
                : "Check the linked results and complete missing runs."
        : "";
      return (
        '<details class="finding"><summary><span><b>' +
        e(title) +
        "</b><small>" +
        e(desc) +
        "</small></span>" +
        pill(status) +
        '</summary><div class="detail">' +
        items
          .map(
            (i) =>
              "<p><b>" +
              e(i.title) +
              "</b><br>" +
              e(i.detail) +
              (i.test?.input ? "<br>" + e(i.test.input) : "") +
              "</p>",
          )
          .join("") +
        (guide ? "<p>" + guide + "</p>" : "") +
        (req
          ? '<button class="textlink go" data-key="' +
            e(req.id) +
            '">Open ' +
            e(req.id) +
            "</button>"
          : "") +
        (req?.tests.length
          ? '<button class="textlink" data-req="' +
            e(req.id) +
            '">View linked tests</button>'
          : "") +
        "</div></details>"
      );
    }).join("") ||
    '<p class="empty">' +
      (!files.length
        ? "No evidence loaded."
        : blocking
          ? "No blocking signals."
          : "No review items.") +
      "</p>";
}
function route() {
  const hash = location.hash.slice(1);
  const which =
    hash === "tests"
      ? "evidence"
      : ["import", "evidence", "automation"].includes(hash)
        ? hash
        : "overview";
  document
    .querySelectorAll("[data-page]")
    .forEach((p) => (p.hidden = p.dataset.page !== which));
  document
    .querySelectorAll("nav a")
    .forEach((a) =>
      a.hash === "#" + which
        ? a.setAttribute("aria-current", "page")
        : a.removeAttribute("aria-current"),
    );
  if (which === "evidence") tab(hash !== "tests");
  toggleExport(false);
  if (hash === "method" && !$("policy").open) $("policy").showModal();
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", route);
route();

function confirmClear(action) {
  if (!files.some((f) => !f.locked) && !selectedFiles.length) {
    action();
    return;
  }
  $("leave").returnValue = "cancel";
  $("leave").onclose = () => {
    if ($("leave").returnValue === "continue") action();
    else $("version").value = release.version.id;
  };
  $("leave").showModal();
}
async function load(id, refresh = false, selectedBuild = "") {
  const generation = ++epoch;
  const currentApi = api;
  const currentSample = sampleMode;
  $("report").hidden = true;
  $("loading").hidden = false;
  $("loading").textContent = "Loading release scope…";
  $("version").disabled = $("reload").disabled = true;
  $("sync").textContent = "";
  toggleExport(false);
  try {
    if (refresh || !space) {
      const nextSpace = await (currentSample ? sampleHost.project() : project());
      if (generation !== epoch) return;
      space = nextSpace;
      $("projectKey").textContent = space.key;
      const nextVersions = await currentApi.versions(space.id);
      if (generation !== epoch) return;
      versions = nextVersions;
      $("version").replaceChildren(
        ...versions.map(
          (v) => new Option(v.name + (v.released ? " · Released" : ""), v.id),
        ),
      );
    }
    if (!versions.length)
      throw Error(
        "No non-archived versions found. Enable releases and add a Fix Version, then refresh.",
      );
    const version =
      versions.find((v) => String(v.id) === String(id)) || versions[0];
    const same = release?.version.id === version.id;
    const requestedBuild = selectedBuild || (same ? release.selectedBuild : "") || "";
    $("version").value = version.id;
    const [items, result] = await Promise.all([
      currentApi.scope(space.id, version.id),
      currentApi
        .ci(space.id, version.id, { build: requestedBuild })
        .then((ci) => ({ ci }))
        .catch((err) => ({
          ciError: err.message || "Unable to read CI evidence.",
        })),
    ]);
    if (generation !== epoch) return;
    const synced = new Date().toISOString();
    const risks = new Map(
      items.map((i) => {
        const priority = i.fields.priority?.name || "Unspecified";
        return [
          priority,
          (same && release.risks.get(priority)) || defaultRisk(priority),
        ];
      }),
    );
    release = {
      version,
      items,
      ...result,
      risks,
      expected: same ? release.expected : "",
      requireAllLevels: same ? release.requireAllLevels : false,
      age: same ? release.age : 7,
      synced,
      selectedBuild: requestedBuild,
    };
    files = [
      {
        locked: true,
        filename: space.key + " / " + version.name,
        formatName: "Jira Fix Version",
        requirements: baseline(items, risks),
        tests: [],
        warnings: ["Visible issues only. Hidden issues cannot be assessed."],
      },
    ];
    if (release.ci?.file) {
      release.ci.file = refineSharedScope(release.ci.file, items);
      release.ci.file.warnings.push(
        "Uploaded by " + release.ci.author + " · " + release.ci.created,
      );
      files.push(release.ci.file);
    }
    clearNotices();
    resetFilters();
    if (!same)
      for (const x of document.querySelectorAll(
        "#contextDetails input,#contextDetails select,#ctxTestLevel,#ctxExecutionType,#localBuild,#localProvider,#localExecution,#localRanAt,#localJob,#localAttempt,#localBuildStartedAt",
      ))
        x.value = "";
    $("sync").textContent =
      (preview || sampleMode ? "Simulated data" : "Synced") +
      " · " +
      new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    render();
    $("loading").hidden = true;
    $("report").hidden = false;
  } catch (error) {
    if (generation !== epoch) return;
    $("onboarding").hidden = false;
    $("loading").textContent =
      error.message || "Jira could not load. Check permissions and refresh.";
  } finally {
    if (generation === epoch) {
      $("version").disabled = !versions.length;
      $("reload").disabled = false;
    }
  }
}
$("version").onchange = () => {
  const id = $("version").value;
  confirmClear(() => load(id));
};
$("reload").onclick = () => confirmClear(() => load($("version").value, true));
$("sharedBuild").onchange = () => {
  const build = $("sharedBuild").value;
  confirmClear(() => load($("version").value, false, build));
};
$("trySample").onclick = () => confirmClear(() => {
  jiraVersion = $("version").value;
  sampleMode = true;
  api = jira(sampleHost.request);
  space = release = null;
  versions = [];
  files = [];
  clearStage();
  location.hash = "overview";
  load();
});
$("exitSample").onclick = () => confirmClear(() => {
  sampleMode = false;
  api = jira(request);
  space = release = null;
  versions = [];
  files = [];
  clearStage();
  load(jiraVersion, true);
});
$("settings").onclick = () => {
  $("age").value = release.age;
  $("vmStrict").checked = release.requireAllLevels;
  $("expected").value = release.expected;
  $("priorities").innerHTML = Array.from(
    release.risks,
    ([priority, risk]) =>
      "<label>" +
      e(priority) +
      "<select>" +
      ["Critical", "High", "Medium", "Low", "Unspecified"]
        .map(
          (r) =>
            "<option " + (r === risk ? "selected" : "") + ">" + r + "</option>",
        )
        .join("") +
      "</select></label>",
  ).join("");
  $("editor").showModal();
};
$("editForm").onsubmit = (event) => {
  event.preventDefault();
  const keys = [...release.risks.keys()];
  document
    .querySelectorAll("#priorities select")
    .forEach((el, i) => release.risks.set(keys[i], el.value));
  release.expected = $("expected").value.trim();
  release.age = Number($("age").value);
  release.requireAllLevels = $("vmStrict").checked;
  $("editor").close();
  render();
};
$("cancel").onclick = () => $("editor").close();
document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("[data-key]");
  if (!b || !release.items.some((i) => i.key === b.dataset.key)) return;
  try {
    await (sampleMode ? sampleHost.openIssue(b.dataset.key) : openIssue(b.dataset.key));
  } catch {
    $("issuePreview").textContent =
      "Could not open " + b.dataset.key + ". Check Jira permissions.";
    $("previewDialog").showModal();
  }
});
load();
