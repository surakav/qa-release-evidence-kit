# QA Release Evidence Kit

QA Release Evidence Kit is a Jira Cloud app for reviewing test evidence against a Fix Version. It imports report files from your existing tools and works with Jira issues without a separate test-management app.

**MIT licensed source.** The original application code is available under [MIT](LICENSE). Dependencies and included assets retain their licenses as listed in [third-party notices](THIRD_PARTY_NOTICES.md). Marketplace availability awaits verification. This repository provides source and a fresh Forge registration template.

The local roadmap candidate adds a fictional first-use tour and automatic consolidation of independent job uploads. Fresh-site installation and development-site acceptance are pending approval.

## Start a review

1. Open **Release Evidence** in a Jira software project and select the Fix Version. Jira supplies the issues visible to you.
2. Open **Sources** and drop reports or select files. Check each detected format, test level and execution type. Set defaults for unlabelled results when appropriate. Select **Import into this tab**.
3. Open **Overview** for the advisory result. Use **V-model coverage → By issue** to inspect which issues have passing, missing or failing evidence. Select a populated cell to inspect the individual cases.

Link results to Jira by adding an issue key in square brackets to the original test title. A fictional example is `[DEMO-6] [level:integration] [mode:automated] Check the service response`. CSV and generic JSON can use `requirement_ids`, `test_level` and `execution_type`. Separate multiple issue keys in CSV with `|`. Sources has fictional reports and templates. The [manual template](qa/sit-manual-template.csv) starts with cases marked NotExecuted.

| Level | Report value |
| --- | --- |
| Unit | `unit` |
| Component integration | `integration` |
| System | `system` |
| System integration | `sit` |
| End-to-end | `e2e` |
| Acceptance | `uat` |

Supported formats include Playwright and Mocha JSON, JUnit, NUnit, TestNG and TRX XML, and generic CSV and JSON. These are report imports. Use existing tools to run or record the tests. No CI token is required for a tab-only import.

## Share one release build

Create one Jira issue outside the Fix Version with the label `release-evidence-ci`. Keep that issue visible to the intended reviewers. Limit attachment writes to trusted users or authorized automation. A Jira project can have one visible ticket with this label.

Set the same build ID while staging each batch of reports and record its source, execution ID and time. Select **Download combined bundle** in Sources. Review the JSON and attach it explicitly to the dedicated Jira issue. The filename starts with `evidence-<versionId>-`. Refresh the app to load the attachment. No background upload runs. Until shared, imported results are available only in the current tab.

For independent uploads, use the [incremental contract](docs/ingestion.md). Each job can attach a run for the same release/build without replacing other jobs. The dashboard shows missing jobs, explicit retry history and build selection. Use **Download run** for a manual report or configure the [optional CI uploader](docs/incremental-ci.md).

Legacy combined bundles keep their existing newest-attachment behavior when incremental runs are absent. An older valid legacy bundle does not replace a rejected newest attachment. Set **Expected CI build** in Review settings when you know which build is under review.

Required coverage can be configured per issue with labels. For instance, `rek-require-sit-automated` and `rek-require-sit-manual` together require both types. The all-levels option in Review settings applies to the current tab. Issues passing and levels represented measure different things. The release owner makes the final decision.

## Preview and verify

Use Node 24 and run the following in the candidate directory:

```sh
npm ci
npm run preview
```

Open the loopback address printed by the command. The preview uses fictional issues and sample results. For local checks and Chromium browser tests, run `npx playwright install chromium` and `npm run qa`. Generated files stay local.

Before any commit, push, pull request, release or publication, run `npm run privacy:check` and review the diff for personal and customer information. The gate inspects working files, index contents, author/committer identities and reachable history. It blocks incomplete checks. `npm run privacy:hooks` installs the local commit and push hooks. Keep any private review terms in the `PRIVACY_DENY_TERMS` environment variable. Pattern scanning complements manual review.

[Administrator installation](docs/installation.md) · [Private acceptance](docs/pilot-acceptance.md) · [CI uploads](docs/incremental-ci.md) · [Security](SECURITY.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)
