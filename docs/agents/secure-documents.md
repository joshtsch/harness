# Secure Document Storage

Secure documents contain Restricted personal, medical, financial, account, or
plan-specific information. Apply [information classification](data-safety.md#information-classification)
before selecting storage: ordinary Private contact facts may use an approved
controlled source once its activation gates pass. Restricted records continue
to use this encrypted workflow and stay outside Git history, issue trackers,
logs, and general generated artifacts.

## Current default

Use the harness-local directory:

```text
<harness-root>/.secure-documents/
```

This directory is ignored by Git. It is local-only storage, not a backup or a substitute for encryption. Keep sensitive files encrypted at rest and do not place credentials in plaintext there.

The harness-level location is the default because it is available to every configured project without copying personal data into a child repository. Store project-specific references as sanitized pointers, not as the secure documents themselves.

## Future project-level cloud storage

The storage model should support an optional project-level cloud directory later. That integration must be explicit and scoped to one project, with credentials supplied by an external secret store or environment configuration. It must never place provider tokens, account identifiers, or downloaded personal records in `projects.yml`, `projects.local.yml`, or other tracked files.

Until that capability exists, agents must use `.secure-documents/` as the default and must not invent cloud paths or upload personal documents.

This section concerns encrypted secure-document storage. The separately accepted
[Private contact pilot](data-safety.md#approved-design-and-activation-status) does
not activate a cloud directory or permit uploading Restricted documents to Notion.

## Harness commands

The harness exposes explicit `secure:init`, `secure:login`, `secure:custody`, `secure:migrate`, `secure:rotate`, `secure:list`, `secure:read`, and `secure:write` commands; the README contains the invocation examples.

Every command except `secure:init` and `secure:login` reaches custody notes, secure records and the configuration backup only through the custody store (`src/custody-store.ts`). `openCustodyStore()` picks the adapter from `HARNESS_CUSTODY_PROVIDER`; the default and only provider is `bitwarden` until [#350](https://github.com/joshtsch/harness/issues/350) adds 1Password. Each adapter authenticates on first use. A missing item reads as absent; a missing CLI, refused unlock, malformed item or duplicate name fails closed without printing the item's contents; writes refuse to overwrite an item unless the caller replaces it explicitly. A new provider is one new `CustodyVault` adapter that passes the contract suite in `tests/custody-store.test.ts`.

The Bitwarden adapter accepts an explicit Bitwarden session or interactive unlock. `secure:login` is a Bitwarden-only helper: it stores only the short-lived session token in a user-scoped, `0600` temporary file outside the repository so separate harness processes can reuse it; it never writes the session to tracked or scratch state. `secure:custody export`, `secure:custody import`, and `secure:rotate` require explicit confirmation flags. `age` is a harness prerequisite and is checked by `pnpm check:prereqs` and `pnpm init:harness`.

Set `HARNESS_SECURE_AGE_IDENTITY` for reads and `HARNESS_SECURE_AGE_RECIPIENTS` for writes. The value must be a comma-separated list containing both the primary and recovery recipients. Set `HARNESS_SECURE_DOCUMENTS_DIR` only when explicitly using another encrypted directory. The commands require the external `age` executable and fail closed when it is unavailable.

Run `pnpm secure:custody -- setup` before the first new write. It creates or
validates both identities in Bitwarden and verifies both custody notes. Run
`pnpm secure:init` only when an external age identity must be initialized; it
restricts the identity file to owner read/write permissions and prints only the
public recipient plus session-local environment exports. Keep the identity in
an external secret store or another user-protected location; never copy it into
the repository, issue tracker, or wiki.

Secure-record writes encrypt the note with age and store the ciphertext in a
Bitwarden Secure Note named `Harness Secure Record: <record-id>`. The local
`.md.age` file remains as a compatibility mirror during migration; reads and
lists prefer Bitwarden and can still read local-only records.

For a plaintext source, write the encrypted record, read it back successfully,
and only then remove the plaintext source with explicit user confirmation:

```text
pnpm secure:init
pnpm secure:write -- <record-id> --input <plaintext-markdown-file>
pnpm secure:read -- <record-id> --authorize --actor harness
```

Project actors use `--actor project:<project-name>`. The harness resolves current business-line membership from `projects.yml`; a project cannot list or read another project's records.

## Portable record format

Use Markdown or YAML with stable field names so a record can move between systems. Keep the secure record separate from the wiki; the wiki may contain a redacted template, source-backed conclusions, and a pointer to the local record.

Recommended fields:

```yaml
provider:
plan_year:
plan_name:
coverage_region:
covered_relationships:
questions:
verification:
last_verified:
source_documents:
```

Never store member IDs, claim numbers, credentials, medical results, or screenshots in tracked repositories.
