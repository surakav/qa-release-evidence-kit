# Combined evidence artifacts

For independent job uploads and automatic consolidation, use [CI uploads in three steps](incremental-ci.md). The examples below retain the combined-artifact workflow for existing users.

1. **Run your tests and collect the reports.** Configure each runner to produce a supported format and retain failed runs. Include the Jira issue key in the test names or report metadata. Use the same release build ID across jobs and capture the actual execution time.
2. **Build one evidence artifact.** In a trusted packaging job, check out the candidate source and copy the downloaded reports into its working directory. Set `JIRA_PROJECT_ID`, `JIRA_VERSION_ID`, `BUILD_ID` and `EVIDENCE_RUN_AT` before bundling. Use the numeric Jira IDs from **CI setup**. Run the same command on every provider:

   ```sh
   npm ci
   mkdir -p evidence
   node scripts/ci.mjs --dry-run reports/unit.xml reports/sit.csv > evidence/evidence-${JIRA_VERSION_ID}-combined.json
   ```

3. **Review and attach.** Review the sanitized artifact, compare the build ID with the intended release and attach it to the designated Jira evidence ticket. Refresh Jira. The examples below store CI artifacts and never send evidence to Jira automatically.

### Provider snippets

Use these in an existing job with Node 24, the configured variables, and the reports already available. If tests run in the same job, retain their original exit status. Put packaging and artifact retention in steps that run after failures, without using `continue-on-error`, `allow_failure` or masking the actual test step.

**GitHub Actions**

```yaml
- name: Build evidence
  if: ${{ !cancelled() }}
  run: |
    npm ci
    mkdir -p evidence
    node scripts/ci.mjs --dry-run reports/unit.xml reports/sit.csv > "evidence/evidence-${JIRA_VERSION_ID}-combined.json"
- uses: actions/upload-artifact@v4
  if: ${{ !cancelled() }}
  with:
    name: release-evidence
    path: evidence/*.json
    if-no-files-found: warn
```

[GitHub artifact documentation](https://docs.github.com/en/actions/using-workflows/storing-workflow-data-as-artifacts)

**Jenkins Declarative Pipeline**

```groovy
post {
  always {
    sh '''
      npm ci
      mkdir -p evidence
      node scripts/ci.mjs --dry-run reports/unit.xml reports/sit.csv > "evidence/evidence-${JIRA_VERSION_ID}-combined.json"
    '''
    archiveArtifacts artifacts: 'evidence/*.json', allowEmptyArchive: true
  }
}
```

[Jenkins archiveArtifacts documentation](https://www.jenkins.io/doc/pipeline/steps/core/#archiveartifacts-archive-the-artifacts)

**GitLab CI**

```yaml
after_script:
  - npm ci
  - mkdir -p evidence
  - node scripts/ci.mjs --dry-run reports/unit.xml reports/sit.csv > "evidence/evidence-${JIRA_VERSION_ID}-combined.json"
artifacts:
  when: always
  paths:
    - evidence/
```

For required evidence, use a separate packaging job with `when: always` and make the conversion its main script. GitLab's after_script is useful for retaining failed-run evidence. [GitLab job artifacts](https://docs.gitlab.com/ci/jobs/job_artifacts/)

**Azure Pipelines**

```yaml
- bash: |
    set -e
    npm ci
    mkdir -p evidence
    node scripts/ci.mjs --dry-run reports/unit.xml reports/sit.csv > "evidence/evidence-${JIRA_VERSION_ID}-combined.json"
  condition: succeededOrFailed()
  env:
    JIRA_PROJECT_ID: $(JIRA_PROJECT_ID)
    JIRA_VERSION_ID: $(JIRA_VERSION_ID)
    BUILD_ID: $(BUILD_ID)
    EVIDENCE_RUN_AT: $(EVIDENCE_RUN_AT)
- publish: evidence
  artifact: release-evidence
  condition: succeededOrFailed()
```

[Azure Pipelines artifact documentation](https://learn.microsoft.com/en-us/azure/devops/pipelines/artifacts/pipeline-artifacts)

**Local tools**

Run the common command in the source directory with the same four settings and your own report paths. Alternatively, download the combined bundle from **Sources** after confirming a batch in the browser.

## Source metadata and merging

`EVIDENCE_CONTEXT` is optional JSON keyed by the exact input path. It can supply `provider`, `job`, `executionId`, `build`, `ranAt`, `testLevel`, `executionType` and environment defaults. Set per-job execution IDs and times for results collected from different systems. Omitting them uses the bundle build ID and execution time. For example:

```json
{
  "reports/unit.xml": {"provider":"Jenkins","job":"unit","executionId":"104","testLevel":"unit","executionType":"automated"},
  "reports/sit.csv": {"provider":"Manual","job":"sit-review","executionId":"review-104","testLevel":"sit","executionType":"manual"}
}
```

Use one report per logical job or shard and one attempt per source and job. Download intermediate bundles for the same release build and pass their paths to the same `--dry-run` command to merge them. The Jira project, Fix Version and build must match. Exact duplicate inputs, duplicate job names within a provider, and overlapping identities for the same execution are rejected. Retries belong in one reporter result or one selected attempt. Case IDs come from the reporter or its parser. Generic JSON can declare jira_project_id, jira_version_id and build_id. Generic case rows and JUnit or NUnit properties can declare build_id. The importer checks recognized declarations for conflicts. For formats that omit them, the producer supplies the build association. Source metadata has no independent signature.

The `release-evidence/2` envelope contains `projectId`, `versionId`, `build`, `ranAt` and `reports`. Each report supplies `provider`, `job`, `executionId`, `build`, `ranAt`, `format` and normalized cases in `tests`. Case fields include `id`, `title`, `status`, `requirement_ids`, `test_level`, `execution_type` and optional framework and environment. The browser also reads legacy version 1 bundles.

<details>
<summary>Troubleshooting and optional explicit upload</summary>

- A release with an unexpected build requires review. Verify the selected Fix Version, expected build and source timestamps before sign-off. Failed, skipped, flaky and missing outcomes stay visible.
- Keep one appropriately restricted evidence ticket per project. If different jobs attach separate bundles directly, the newest replaces the older attachment in the review. Merge artifacts first.
- An authorized operator can explicitly invoke `node scripts/ci.mjs --upload reports/unit.xml reports/sit.csv` after reviewing the dry run for the same inputs. Set `JIRA_TICKET`, `JIRA_CLOUD_ID`, `JIRA_EMAIL` and `JIRA_API_TOKEN` through your CI or local secret manager. The Jira account needs access to browse the ticket, add attachments and read the resulting attachment. The upload verifies the project and label and reads back the artifact. Keep credential values outside source, logs and examples.
- Check artifact access and review report names and test titles before sharing. The bundle omits free-text diagnostics and notes. It still contains titles and context.

</details>

