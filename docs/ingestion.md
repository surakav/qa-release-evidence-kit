# Incremental release evidence

The local candidate reads append-only Jira run attachments and consolidates them when the reviewer refreshes. Deployment and fresh-site acceptance are pending approval.

## Permission boundary

The Forge dashboard requests `read:jira-work` and uses `requestJira` under the current user's Jira access. Each project has one visible evidence issue with the label `release-evidence-ci`. Keep that issue outside the Fix Version.

The optional uploader uses a separately configured account with Browse Projects and Create attachments permission on the evidence issue. Use issue security to limit readers. Store its email and token in the CI secret store, then pass environment variables to the uploader.

Jira attachments are the shared store. The app adds no Forge storage, backend write resolver, external destination or browser upload. Jira attachments support concurrent append operations, so independent jobs can upload without reading and rewriting each other's results. Report data stays in the customer-controlled Jira issue.

Anyone who can read an attachment can read its raw contents. Issue filtering in the dashboard and exports is additional presentation filtering. Separate sensitive evidence using Jira's issue access controls.

## Common contract

New runs use `release-evidence/3`. Existing `release-evidence/1` and `release-evidence/2` combined bundles retain their legacy reading behavior when incremental runs are absent.

| Field | Meaning |
| --- | --- |
| projectId, versionId | Numeric Jira scope from the app |
| build | Tested artifact or build identity, shared by all jobs |
| buildStartedAt | One ISO timestamp captured by the build stage and shared by every job |
| ranAt | Actual execution timestamp with a timezone |
| expectedJobs | Common list of provider/job pairs, optionally with an ISO dueAt deadline |
| reports | Each job's provider, job, executionId, attempt, build, ranAt, format and normalized tests |
| test identity | Case ID within source, job, execution and attempt, plus report context |

`examples/expected-jobs.json` contains a fictional plan. Replace its provider and job names for your pipeline. Every job for one build must use the same plan and build start time. A different artifact needs a new build ID. Explicit retries increment the attempt for the same provider/job.

Each run can contain 1–200 reports and at most 10,000 test cases within 2 MB. The dashboard reads up to 100 incremental attachments and 8 MB per Fix Version, with four requests in flight. Archive older builds privately when the limit is reached. Limit failures require review.

## Reconciliation

- Builds remain separate. The default is the greatest declared build start time. A delayed upload for an older build cannot replace it.
- The build selector can open older builds. Reviewing an earlier build produces an advisory finding.
- For each provider/job, the greatest explicit attempt is current. Earlier attempts stay visible in execution history, including their failed counts.
- Identical job attempts deduplicate. A changed result with the same attempt is a conflict. Conflicting current variants stay visible and force review.
- A new build starts with its own jobs. Missing results are never filled from another build.
- Missing expected jobs, late executions, conflicting plans or build times, and unverifiable attachments produce review findings. Completeness is unverified when the expected plan is absent.
- Results linked to issues outside the viewer's visible Fix Version are withheld from dashboard data, source history and exports.

Execution time is producer-supplied. Deadlines compare that execution time with the plan. The system does not independently attest when a test actually ran.

## Upload behavior

The uploader checks project, evidence-issue label and attachment access before posting. Run filenames use a SHA-256 content digest. An existing identical attachment is verified and reused. Readback verifies a new upload's bytes.

Two concurrent identical requests can both append before either sees the other. The dashboard deduplicates their logical result, preserving one current execution. This is logical idempotency with append-only Jira attachments.

If a request fails after Jira accepts the attachment, rerun the same upload. Keep execution time, execution ID and attempt stable for that retry. Use a higher attempt only when tests actually run again.

Once incremental attachments exist for a version, they supply the shared view. Older combined attachments stay on the Jira issue. Upload the intended jobs through the incremental contract when migrating, then check completeness.

## Manual sharing

Import a CSV or another supported report in Sources. Expand build and source details, name the job and execution, and set its attempt. Use **Use reviewed shared build** to deliberately copy the selected build's identity and start time.

Select **Download run**, review the JSON and attach it to the evidence issue using Jira. The next refresh consolidates it with matching jobs. This path uses the reviewer's existing Jira attachment permissions and needs no CI credentials.

## Acceptance status

Automated tests simulate concurrent Jira uploads, readback, duplicate requests, retries, restricted issues and multiple builds. A separate authorized Jira development installation and a fresh-site administrator walkthrough remain release gates. Build comparisons and release decision records follow that acceptance.

[Jira attachment API and permissions](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-attachments/) · [Forge distribution](https://developer.atlassian.com/platform/forge/distribute-your-apps/)
