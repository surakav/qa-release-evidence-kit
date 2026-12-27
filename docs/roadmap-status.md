# Roadmap candidate status

## Onboarding and ingestion

The local candidate adds a fictional first-use tour, build selection, independent append-only run consolidation, expected-job checks, retry history, manual run downloads and optional CI upload examples for all four providers plus local use.

The dashboard retains its existing Jira read scope. Shared evidence lives on a restricted Jira issue. Uploads require an explicitly configured CLI action or deliberate manual attachment in Jira. The storage and authorization decision is described in [the ingestion contract](ingestion.md).

## Acceptance before rollout

Local tests cover all supported formats and existing behaviors, the incremental contract, concurrent uploads, duplicate and conflicting attempts, build isolation, missing/late jobs, permission filtering, hostile input, sanitized exports and the privacy gate.

A separate authorized Jira development installation, generated administrator installation link, fresh-site five-minute walkthrough and live CI-provider acceptance remain pending. Follow [the private acceptance plan](pilot-acceptance.md) and keep site identities and results outside Git.

The one-minute synthetic walkthrough can be regenerated with `npm run walkthrough`. The app implements no product analytics by default. Pilot metrics require consent and private manual recording.

## Next milestone

After onboarding and consolidation pass live acceptance, add build comparisons, versioned shared release policies and human decision records with immutable evidence snapshot references. Cross-build intelligence and approval records are pending implementation.

MIT and third-party notices are preserved. Commit/push hooks and `npm run privacy:check` inspect source, index, history and Git identities. Manual review remains necessary for names, employer information and customer-specific context that pattern scanners cannot identify reliably.
