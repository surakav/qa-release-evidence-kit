# Contributing

Use fictional Jira projects, issue keys, people and reports. Keep tenant configuration, credentials, actual run results and generated build files outside the source tree.

Use Node 24. Run `npm ci`, `npx playwright install chromium` and `npm run qa`. Record security-sensitive changes in test cases using synthetic fixtures. Cover failed tests, empty releases and restricted Jira visibility, and check the read-only app against the offline preview.

Run `npm run privacy:check` before each commit, push, pull request, release and publication. Review names, addresses, employer information and customer data manually in addition to the scan. Use a reviewed generic author/committer identity in the repository's local Git configuration. The supplied gate recognizes `QA Release Evidence Kit contributors` with `contributors@users.noreply.github.com` and blocks other identities for review. Configure commit and push hooks with `npm run privacy:hooks`.

Keep third-party notices with imported assets. Identify their source and license before adding them. Contributors should only supply work they have permission to license. Maintainers review changes before merging them into the official release. Deployment credentials stay in publisher-managed configuration.

