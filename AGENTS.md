# Privacy and Git safety

Never share or publish personal email, phone numbers, home addresses, employer information, private account or tenant identifiers, API keys or tokens, passwords, credentials, or other sensitive personal information.

Before every Git commit, push, pull request, release, or repository publication, inspect staged changes, tracked files, Git author/committer metadata, and all history that will be exposed. Run `npm run privacy:check` and review the diff for personal and customer information. If sensitive data is found or inspection is incomplete, stop and reject the operation. Describe what needs removal without revealing the sensitive value.

Preserve MIT and third-party notices. Use fictional fixtures. Keep configuration, private evidence, generated reports and credentials outside Git. Deployment, publication, Marketplace submission and prospect contact require explicit approval.
