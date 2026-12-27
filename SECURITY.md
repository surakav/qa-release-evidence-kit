# Security and evidence handling

Report a vulnerability using [GitHub private vulnerability reporting](https://github.com/surakav/qa-release-evidence-kit/security/advisories/new). Include the affected version, a minimal fictional reproduction and the expected permission boundary. Keep credentials, private Jira data and active access links out of reports.

The Forge UI requests Jira read access through the current user. Its release baseline is limited to visible issues. Shared results associated with issues outside the visible Fix Version are withheld from the dashboard and export. A Jira attachment is readable by people who can access that issue and its attachments. Use a separate, restricted evidence issue and review JSON before attaching it. The browser has no background upload or evidence store.

The optional CLI uses environment-supplied credentials for an explicit Jira action. The supported destination is the configured Jira Cloud site or Atlassian API gateway. Store tokens in a secret manager and limit the account to the required project permissions. Do not copy tokens into environment example files or Git history.

Incremental evidence uses append-only Jira attachments with a common build and expected job contract. Each viewer's Jira access controls shared evidence reads. Execution history is filtered against visible release issues before display. See [the ingestion permission boundary](docs/ingestion.md). The application implements no product analytics by default. Pilot timing and feedback are recorded manually with consent outside Git.

Review advisories using `npm audit` and `npm audit --omit=dev`. Audit output is a point-in-time check. Keep the application dependencies updated, and verify restrictions with authorized users on a test site before wider distribution.

