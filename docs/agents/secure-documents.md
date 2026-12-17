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

The harness exposes explicit `secure:init`, `secure:login`, `secure:custody`, `secure:migrate`, `secure:migrate-1password`, `secure:rotate`, `secure:list`, `secure:read`, and `secure:write` commands; the README contains the invocation examples.

Every command except `secure:init` and `secure:login` reaches custody notes, secure records and the configuration backup only through the custody store (`src/custody-store.ts`). `openCustodyStore()` picks the adapter from `HARNESS_CUSTODY_PROVIDER`; the default is `1password`, and `bitwarden` remains as an override until [#348](https://github.com/joshtsch/harness/issues/348) retires it. When the custody notes are missing, commands fail with a message that names `pnpm secure:migrate-1password` and the `bitwarden` override. Each adapter authenticates on first use. A missing item reads as absent; a missing CLI, refused unlock, malformed item or duplicate name fails closed without printing the item's contents; writes refuse to overwrite an item unless the caller replaces it explicitly. A new provider is one new `CustodyVault` adapter that passes the contract suite in `tests/custody-store.test.ts`.

The 1Password adapter keeps custody notes and secure records as Secure Notes in the owner's `Private` vault, found by exact title, and calls `op` through the desktop app integration, so each use needs the owner's unlock. It removes `OP_SERVICE_ACCOUNT_TOKEN`, `OP_CONNECT_*` and `OP_SESSION_*` from the environment of its own `op` calls, so it always acts as the owner (it keeps `OP_ACCOUNT`), and never passes item contents as arguments. To create an item it writes them to a `0600` template file in a private temporary directory and removes it after the call, because `op` ignores a template on Node's stdin pipe and would create an untitled item. To edit an item it passes JSON on stdin, then reads the item back to verify the change. The Bitwarden adapter accepts an explicit Bitwarden session or interactive unlock. `secure:login` is a Bitwarden-only helper: it stores only the short-lived session token in a user-scoped, `0600` temporary file outside the repository so separate harness processes can reuse it; it never writes the session to tracked or scratch state. `secure:custody export`, `secure:custody import`, and `secure:rotate` require explicit confirmation flags. `age` is a harness prerequisite and is checked by `pnpm check:prereqs` and `pnpm init:harness`.

Set `HARNESS_SECURE_AGE_IDENTITY` for reads and `HARNESS_SECURE_AGE_RECIPIENTS` for writes. The value must be a comma-separated list containing both the primary and recovery recipients. Set `HARNESS_SECURE_DOCUMENTS_DIR` only when explicitly using another encrypted directory. The commands require the external `age` executable and fail closed when it is unavailable.

Run `pnpm secure:custody -- setup` before the first new write. It creates or
validates both identities in the custody store and verifies both custody notes. Run
`pnpm secure:init` only when an external age identity must be initialized; it
restricts the identity file to owner read/write permissions and prints only the
public recipient plus session-local environment exports. Keep the identity in
an external secret store or another user-protected location; never copy it into
the repository, issue tracker, or wiki.

Secure-record writes encrypt the note with age and store the ciphertext in a
custody store Secure Note named `Harness Secure Record: <record-id>`. The local
`.md.age` file remains as a compatibility mirror during migration; reads and
lists prefer the custody store and can still read local-only records.

### Moving custody from Bitwarden to 1Password

The owner runs `pnpm secure:migrate-1password` once, in their own terminal. It
opens both adapters explicitly, copies both custody notes and every secure
record, including the configuration backup, through the custody store, then
verifies that each copy in 1Password decrypts with both identities read back
from 1Password. It prints item names only. An item that already exists in
1Password with the same contents is skipped, so the command can be rerun; one
with other contents stops the migration without overwriting it. The Bitwarden
copies stay until the owner confirms cleanup in #348. Until the custody notes
are in the store, nothing writes to it: only `secure:custody -- setup` creates
keys (`drill`, `export` and `secure:migrate` require existing notes), and
`secure:write`, `config:backup` and provider-account backups require the
primary custody note. Do not run `setup` against 1Password before migrating:
it would create a new pair that the migration then refuses to overwrite.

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
