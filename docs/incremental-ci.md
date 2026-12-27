# CI uploads in three steps

These snippets run from a reviewed checkout of this app with reports already available. Run them in a trusted packaging job with Node 24. Tests continue to run in your existing tools.

## 1. Configure the Jira evidence issue

Create one issue outside the Fix Version, label it `release-evidence-ci`, and restrict readers and attachment writers. Give the uploader account Browse Projects and Create attachments permission on that issue.

Use the project and version IDs shown under **CI setup**. Store `JIRA_EMAIL` and `JIRA_API_TOKEN` in the CI secret store. Configure either `JIRA_SITE` or `JIRA_CLOUD_ID` for the supported token type.

## 2. Configure the common build and job metadata

| Variable | Value |
| --- | --- |
| EVIDENCE_MODE | `incremental` |
| JIRA_PROJECT_ID, JIRA_VERSION_ID, JIRA_TICKET | Selected release scope and dedicated evidence issue |
| BUILD_ID | Tested artifact/build identity, shared by every job |
| EVIDENCE_BUILD_STARTED_AT | ISO timestamp captured once by the build stage |
| EVIDENCE_EXPECTED_JOBS | Same JSON job plan in every job, using the example below |
| EVIDENCE_SOURCE, EVIDENCE_JOB | Provider and stable job/shard name matching the plan |
| EVIDENCE_EXECUTION_ID | Actual run or pipeline execution identity |
| EVIDENCE_ATTEMPT | Positive integer, incremented when tests rerun |
| EVIDENCE_RUN_AT | Actual execution timestamp with a timezone |

Use `examples/expected-jobs.json` as a starting plan. Replace its provider names for Jenkins, GitLab, Azure or local runners. Include the expected manual review job. Capture the build start time once and pass it to dependent jobs as a pipeline output or build artifact. Independent jobs need the same values.

## 3. Upload each job's report and refresh Jira

Select the snippet for your existing CI job. The uploader posts only when `--upload` is invoked. Use `--dry-run` to produce a local JSON artifact for review. Keep the original test job's exit status and failed report artifacts.

### GitHub Actions

```yaml
- name: Upload unit evidence
  if: ${{ !cancelled() }}
  env:
    EVIDENCE_MODE: incremental
    EVIDENCE_SOURCE: GitHub Actions
    EVIDENCE_JOB: unit
    EVIDENCE_EXECUTION_ID: ${{ github.run_id }}-unit
    EVIDENCE_ATTEMPT: ${{ github.run_attempt }}
    JIRA_EMAIL: ${{ secrets.JIRA_EMAIL }}
    JIRA_API_TOKEN: ${{ secrets.JIRA_API_TOKEN }}
  run: |
    npm ci
    node scripts/ci.mjs --upload reports/unit.xml
```

Inherit the shared release, build, plan and execution-time variables configured in step 2. This condition permits the upload after a failed test step while preserving that step's failure. [GitHub status conditions](https://docs.github.com/en/actions/reference/evaluate-expressions-in-workflows-and-actions#status-check-functions)

### Jenkins Declarative Pipeline

```groovy
post {
  always {
    withCredentials([usernamePassword(
      credentialsId: 'jira-evidence',
      usernameVariable: 'JIRA_EMAIL',
      passwordVariable: 'JIRA_API_TOKEN'
    )]) {
      sh '''
        npm ci
        node scripts/ci.mjs --upload reports/unit.xml
      '''
    }
  }
}
```

Set `EVIDENCE_MODE=incremental`, the shared variables and the Jenkins provider/job/execution/attempt values in the job environment. Credential bindings keep the stored token out of the source. [Jenkins post conditions](https://www.jenkins.io/doc/book/pipeline/syntax/#post)

### GitLab CI

```yaml
publish-unit-evidence:
  stage: evidence
  when: always
  needs:
    - job: unit
      artifacts: true
  variables:
    EVIDENCE_MODE: incremental
    EVIDENCE_SOURCE: GitLab CI
    EVIDENCE_JOB: unit
    EVIDENCE_EXECUTION_ID: $CI_JOB_ID
  script:
    - npm ci
    - node scripts/ci.mjs --upload reports/unit.xml
```

Add the evidence stage to the existing pipeline and retain the unit job's reports with `artifacts:when:always`. Supply the shared variables and explicit attempt in protected job configuration. Store the Jira credentials as masked CI variables. [GitLab job configuration](https://docs.gitlab.com/ci/yaml/)

### Azure Pipelines

```yaml
- bash: |
    set -e
    npm ci
    node scripts/ci.mjs --upload reports/unit.xml
  displayName: Upload unit evidence
  condition: succeededOrFailed()
  env:
    EVIDENCE_MODE: incremental
    EVIDENCE_SOURCE: Azure Pipelines
    EVIDENCE_JOB: unit
    EVIDENCE_EXECUTION_ID: $(Build.BuildId)-unit
    EVIDENCE_ATTEMPT: $(System.JobAttempt)
    JIRA_EMAIL: $(JIRA_EMAIL)
    JIRA_API_TOKEN: $(JIRA_API_TOKEN)
```

Supply the shared variables through the pipeline environment and map Jira credentials from secret variables. [Azure execution conditions](https://learn.microsoft.com/en-us/azure/devops/pipelines/process/conditions)

### Local or manual exports

```sh
npm ci
node scripts/ci.mjs --dry-run reports/manual.csv > evidence-run.json
node scripts/ci.mjs --upload reports/manual.csv
```

Set the same metadata in your local environment. The first command needs no Jira credentials. Alternatively, import the manual report in Sources, use **Download run**, review it and attach it through Jira.

<details>
<summary>Troubleshooting and migration</summary>

- Missing job findings require a matching provider/job pair in the expected plan. Use consistent names, build identity and start time.
- An upload retry reuses its execution ID, timestamp and attempt. A real rerun increments the attempt.
- Conflicting payloads under the same attempt require investigation. Correct the source and publish an explicit higher attempt after rerunning.
- Preserve test failures when configuring your pipeline. A successful evidence upload only confirms the evidence was transferred.
- Keep report artifacts and dry-run output in access-controlled storage. CLI failure output omits raw report contents and credentials.
- Legacy combined artifacts remain supported. Incremental evidence becomes the shared view once run attachments exist for the Fix Version.
- The candidate has local simulated acceptance. Live tests on each CI service and an authorized Jira development installation remain pending.

</details>

[Contract and permission boundary](ingestion.md)
