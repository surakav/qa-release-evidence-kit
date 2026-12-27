import { DOMParser } from "@xmldom/xmldom";
import { parseInput } from "../ui/formats.mjs";
import {
  BUNDLE_SCHEMA,
  hasBundleShape,
  makeSharedBundle,
  reconcileReportScope,
  records,
  serializeBundle,
} from "../ui/bundle.mjs";
import { readFile, stat } from "node:fs/promises";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { RUN_SCHEMA, canonical, makeRun, readEvidence } from "../ui/ingestion.mjs";
globalThis.DOMParser = class extends DOMParser {
  constructor() {
    super({
      onError: (_level, message) => {
        throw Error("Invalid XML: " + message);
      },
    });
  }
};
export async function makeBundle(paths, env) {
  const mode = env.EVIDENCE_MODE || "combined";
  if (!["combined", "incremental"].includes(mode))
    throw Error("EVIDENCE_MODE must be combined or incremental.");
  const {
    JIRA_PROJECT_ID: projectId,
    JIRA_VERSION_ID: versionId,
    BUILD_ID: build,
    EVIDENCE_RUN_AT: ranAt,
  } = env;
  if (
    !paths.length ||
    ![projectId, versionId].every((s) => /^\d+$/.test(s)) ||
    !build?.trim() ||
    !ranAt ||
    !Number.isFinite(Date.parse(ranAt)) ||
    Date.parse(ranAt) > Date.now() + 300000
  )
    throw Error(
      "Supply report paths and JIRA_PROJECT_ID, JIRA_VERSION_ID, BUILD_ID and EVIDENCE_RUN_AT (ISO timestamp).",
    );
  const byPath = JSON.parse(env.EVIDENCE_CONTEXT || "{}");
  if (
    !byPath ||
    Array.isArray(byPath) ||
    typeof byPath !== "object" ||
    Object.keys(byPath).some((p) => !paths.includes(p))
  )
    throw Error(
      "EVIDENCE_CONTEXT must map exact input paths to report defaults.",
    );
  if (paths.length > 200) throw Error("Supply at most 200 report files.");
  const sources = [],
    seen = new Set();
  let inputBytes = 0;
  for (const path of paths) {
    const size = (await stat(path)).size;
    if (size > 20 * 1024 * 1024 || (inputBytes += size) > 40 * 1024 * 1024)
      throw Error("File or batch exceeds the import limit.");
    const bytes = await readFile(path);
    const raw = new TextDecoder(
      bytes[0] === 255 ? "utf-16le" : bytes[0] === 254 ? "utf-16be" : "utf-8",
      { fatal: true },
    ).decode(bytes);
    if (seen.has(raw)) throw Error("Duplicate input file.");
    seen.add(raw);
    const context = Object.hasOwn(byPath, path) ? byPath[path] : {};
    const allowed = new Set([
      "testLevel",
      "executionType",
      "platform",
      "environment",
      "framework",
      "browser",
      "os",
      "device",
      "provider",
      "job",
      "executionId",
      "ranAt",
      "build",
      "attempt",
    ]);
    if (
      !context ||
      Array.isArray(context) ||
      typeof context !== "object" ||
      Object.entries(context).some(
        ([k, v]) => !allowed.has(k) || typeof v !== "string",
      )
    ) {
      throw Error("Invalid report defaults for " + path);
    }
    let envelope;
    if (raw.trim().startsWith("{")) {
      try {
        envelope = JSON.parse(raw);
      } catch {
        /* The format parser reports malformed JSON. */
      }
    }
    if (hasBundleShape(envelope)) {
      if (Object.keys(context).length)
        throw Error("Combined evidence already contains source metadata.");
      const imported = readEvidence(
        envelope,
        projectId,
        versionId,
        basename(path),
        build,
      );
      sources.push(
        ...([BUNDLE_SCHEMA, RUN_SCHEMA].includes(envelope.schema)
          ? imported.sources
          : [
              {
                provider: "Legacy CI",
                job: "Legacy bundle",
                executionId: imported.build,
                build: imported.build,
                ranAt: imported.ranAt,
                format: "Combined evidence",
                tests: records(imported.tests),
              },
            ]),
      );
      continue;
    }
    const report = parseInput(raw, { filename: basename(path), context });
    if (!report.tests.length)
      throw Error(
        "Only test reports are accepted. Jira supplies the baseline.",
      );
    sources.push({
      provider: context.provider || env.EVIDENCE_SOURCE || "Report file",
      job: context.job || env.EVIDENCE_JOB || basename(path),
      executionId: context.executionId || env.EVIDENCE_EXECUTION_ID || build,
      attempt: Number(context.attempt || env.EVIDENCE_ATTEMPT || "1"),
      build: reconcileReportScope(report, {
        projectId,
        versionId,
        build: context.build || build,
      }),
      ranAt: context.ranAt || ranAt,
      format: report.formatName,
      tests: records(report.tests),
    });
  }
  const scope = { projectId, versionId, build, ranAt };
  return serializeBundle(mode === "incremental"
    ? makeRun({
        ...scope,
        buildStartedAt: env.EVIDENCE_BUILD_STARTED_AT,
        expectedJobs: JSON.parse(env.EVIDENCE_EXPECTED_JOBS || "[]"),
      }, sources)
    : makeSharedBundle(scope, sources));
}

export async function upload(body, env, send = fetch, { verify = false } = {}) {
  const {
    JIRA_SITE: site,
    JIRA_TICKET: ticket,
    JIRA_EMAIL: email,
    JIRA_API_TOKEN: token,
    JIRA_CLOUD_ID: cloud,
  } = env;
  if (!email || !token || !/^[A-Z][A-Z0-9_]*-\d+$/.test(ticket))
    throw Error("Set JIRA_EMAIL, JIRA_API_TOKEN and JIRA_TICKET.");
  if (
    cloud
      ? !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(cloud)
      : !/^https:\/\/[a-z0-9-]+\.atlassian\.net$/i.test(site)
  )
    throw Error(
      "Use JIRA_CLOUD_ID for scoped tokens or JIRA_SITE=https://example.atlassian.net.",
    );
  const base =
    (cloud ? "https://api.atlassian.com/ex/jira/" + cloud : site) +
    "/rest/api/3";
  const root = base + "/issue/" + ticket;
  const headers = {
    Authorization:
      "Basic " + Buffer.from(email + ":" + token).toString("base64"),
    Accept: "application/json",
  };
  const sendJira = (url, init = {}) =>
    send(url, {
      ...init,
      headers: { ...headers, ...init.headers },
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    });
  const check = await sendJira(root + "?fields=labels,project,attachment");
  if (!check.ok)
    throw Error("CI ticket lookup failed (HTTP " + check.status + ").");
  const { fields } = await check.json();
  const input = JSON.parse(body);
  const bundle = input.schema === RUN_SCHEMA ? makeRun(input, input.reports) : input;
  const payload = bundle.schema === RUN_SCHEMA ? serializeBundle(bundle) : body;
  const parsed = readEvidence(
    bundle,
    bundle.projectId,
    bundle.versionId,
    "attachment.json",
  );
  serializeBundle(bundle);
  if (
    fields.project?.id !== bundle.projectId ||
    !fields.labels?.includes("release-evidence-ci")
  )
    throw Error("CI ticket project or label does not match.");
  const run = bundle.schema === RUN_SCHEMA;
  const fingerprint = run
    ? createHash("sha256").update(canonical(bundle)).digest("hex")
    : "";
  const filename = "evidence-" + bundle.versionId + "-" +
    (run ? "run-" + fingerprint : Date.now()) + ".json";
  if (run) {
    if (!Array.isArray(fields.attachment))
      throw Error("Evidence attachment permissions could not be verified.");
    const existingRuns = fields.attachment.filter((a) => a.filename === filename);
    for (const existing of existingRuns) {
      if (!/^\d+$/.test(String(existing.id))) throw Error("Invalid attachment metadata.");
      const prior = await sendJira(
        base + "/attachment/content/" + existing.id + "?redirect=false",
      );
      if (!prior.ok) throw Error("Existing evidence could not be verified.");
      if (canonical(JSON.parse(await prior.text())) !== canonical(bundle))
        throw Error("An existing run conflicts with this upload.");
    }
    if (existingRuns.length) return parsed.tests.length;
  }
  const form = new FormData();
  form.append("file", new Blob([payload], { type: "application/json" }), filename);
  const response = await sendJira(root + "/attachments", {
    method: "POST",
    headers: { "X-Atlassian-Token": "no-check" },
    body: form,
    redirect: "error",
  });
  if (!response.ok)
    throw Error("Upload failed (HTTP " + response.status + ").");
  if (verify) {
    const attachments = await response.json();
    const saved =
      Array.isArray(attachments) &&
      attachments.find((a) => a.filename === filename);
    if (!saved || !/^\d+$/.test(String(saved.id))) {
      throw Error("Jira did not return the evidence attachment ID.");
    }
    const readback = await sendJira(
      base + "/attachment/content/" + saved.id + "?redirect=false",
    );
    if (!readback.ok)
      throw Error("Attachment readback failed (HTTP " + readback.status + ").");
    if ((await readback.text()) !== payload)
      throw Error("Uploaded attachment does not match the verified bundle.");
    console.log("Evidence attachment verified.");
  }
  return parsed.tests.length;
}
async function main() {
  const [mode, ...paths] = process.argv.slice(2);
  if (!["--upload", "--dry-run"].includes(mode))
    throw Error("Choose --dry-run or --upload and supply report paths.");
  const body = await makeBundle(paths, process.env);
  if (mode === "--upload")
    console.log("Uploaded " +
      (await upload(body, process.env, fetch, { verify: true })) + " results.");
  else process.stdout.write(body + "\n");
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  main().catch(() => {
    console.error("Evidence operation failed. Check report format, build metadata and Jira permissions.");
    process.exitCode = 1;
  });
}
