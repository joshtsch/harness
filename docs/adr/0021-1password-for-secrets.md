# ADR-0021: 1Password for secrets, key custody and app variables

**Status:** accepted
**Date:** December 16, 2026
**Authors:** User and Claude
**Tags:** security, secrets, infrastructure, providers
**Supersedes:** ADR-0020; the provider choice in ADR-0011
**Amends:** ADR-0019 (assignments)
**Originating issue:** [#340](https://github.com/joshtsch/harness/issues/340)

## Context

Bitwarden held three roles: the password vault behind key custody and secure
records (ADR-0011), the configuration backup, and Secrets Manager for
application and deployment secrets (ADR-0020). On 2026-12-16 the user moved
all of them to 1Password, on the Families plan, after
comparing Infisical, Keeper and 1Password. Its service accounts and `op run`
cover what `bws run` did, and the desktop app's unlock replaces Bitwarden
session tokens.

A secrets manager still does not protect a value from the process it is
injected into (ADR-0019). This ADR changes where values live, not who may
read them.

### Verified 1Password facts

Checked on 2026-12-16 against the official developer docs, now served from
`www.1password.dev`:

| Fact | Source |
| --- | --- |
| Up to 100 service accounts per account. The docs do not state plan gating, but the owner's Families account offers them: its web app opens the Create a Service Account wizard (checked in the account on 2026-12-16, [#341](https://github.com/joshtsch/harness/issues/341)). | [Service accounts](https://www.1password.dev/service-accounts/) |
| Individual, Families and Teams: 1,000 reads and 100 writes per hour per token (Business: 10,000 and 1,000). Daily, reads and writes combined, for the whole account and shared by every service account: 1,000 for Individual and Families, 5,000 for Teams, 50,000 for Business. | [Rate limits](https://www.1password.dev/service-accounts/rate-limits/) |
| Most CLI commands make one request; `op read` and `op item get` make three unless given IDs. The docs do not say how many requests `op run` makes per reference. | [Use with 1Password CLI](https://www.1password.dev/service-accounts/use-with-1password-cli/) |
| Access is per vault, with `read_items`, `write_items` and `share_items`. Built-in Personal, Private and Employee vaults and the default Shared vault can never be granted. Vault access and permissions cannot change after creation. | [Get started](https://www.1password.dev/service-accounts/get-started/) |
| The CLI reads the token from `OP_SERVICE_ACCOUNT_TOKEN` (CLI 2.18.0 or later). The token is shown once, can expire, can be rotated, and revocation takes effect at once. | [Get started](https://www.1password.dev/service-accounts/get-started/), [Manage](https://www.1password.dev/service-accounts/manage-service-accounts/) |
| `op run` resolves `op://` references from environment variables or `--env-file` and passes the values only to the child process. | [Load secrets into the environment](https://www.1password.dev/cli/secrets-environment-variables/) |
| `op inject` writes plaintext values into an output file. | [Load secrets into config files](https://www.1password.dev/cli/secrets-config-files/) |
| References are `op://<vault>/<item>/[<section>/]<field>`, case-insensitive; names may hold letters, digits, `-`, `_`, `.` and spaces. Any other character needs the item's ID. | [Secret reference syntax](https://www.1password.dev/cli/secret-reference-syntax/) |
| 1Password Environments store key-value pairs outside vaults; service accounts can read them with `op run --environment <id>`. An owner or administrator must turn on the Environments policy. The docs do not state plan availability, but the owner's Families account offers them: its desktop app shows Developer › Environments, and its service account wizard has an Environment access step (checked in the account on 2026-12-16, [#341](https://github.com/joshtsch/harness/issues/341)). | [Environments](https://www.1password.dev/environments/) |

## Decision

1Password is the single provider for harness and project secrets, the values
that guard them, and the variables apps read at run time. Bitwarden is retired
once nothing reads it.

### Workload layout

| Item | Value |
| --- | --- |
| Vault | One per workload, named after the harness project. Never Personal, Private, Employee or the default Shared vault. |
| Service account | `<project>-read`: `read_items` on that vault only. A workload that must write gets a separate account, and the exception is recorded here. |
| Token | At `~/.config/harness/op/<project>.token` with mode 600, one file per machine. Its master copy is an item in the owner's Private vault, which no service account can read. |
| Variables | One item, `runtime`, with one field per variable whose label is exactly the environment variable name the app reads. Multiline values keep their newlines. |
| References file | `.env.op` in the project, one `NAME=op://<vault>/runtime/NAME` line per variable. It holds references only, never values. |

Changing a vault's access means creating a new service account and revoking
the old one, because access is fixed at creation.

### App variables default to 1Password

Any variable an app reads at run time lives in its workload's `runtime` item,
secret or not, so one `op run` supplies the whole configuration. Only values
that belong in the code, such as public build-time constants, stay out.

### Injection

- Use `op run --env-file .env.op -- <command>` with `OP_SERVICE_ACCOUNT_TOKEN`
  set from the token file for that one process. Agents run
  `pnpm secrets:run <project> -- <command>`
  ([#343](https://github.com/joshtsch/harness/issues/343)), which reads the
  token file itself. Agents never read the token file: Claude Code deny rules
  and the secret guard block it. The value never appears in the command text.
- Never use `op inject` or write values to files. Agents run only `op run`,
  `op whoami` and `op service-account ratelimit`; the secret guard enforces
  this ([#342](https://github.com/joshtsch/harness/issues/342)).
  Values still reach the process `op run` starts: that is the accepted tier 3
  exposure.
- Users and the owner add and edit values in the 1Password app. Agents never
  create, read or print them.

### Hosted runs read copies

The Families plan allows 1,000 service-account requests a day across the whole
account. Hosted apps therefore never fetch from 1Password per request or per
cold start. Their values are copied to the platform's own secrets (Cloudflare
Worker secrets, Vercel, HCP Terraform, GitHub Actions) by the owner, through
`pnpm secrets:sync`
([#344](https://github.com/joshtsch/harness/issues/344),
[hosted copies](../agents/project-configuration.md#hosted-copies)). Local runs and
scripts read at run time. If the daily limit is reached, revisit the plan,
not the layout.

### Key custody and secure records

ADR-0011's design stands with 1Password as the provider: distinct primary and
recovery age identities, exact item names, dual-recipient encryption, staged
rotation, and the offline recovery export. The custody items, secure records
and the encrypted configuration backup live in the owner's Private vault.
Harness commands reach them through `op` with desktop app integration, so each
use needs the owner's unlock. The custody adapter clears
`OP_SERVICE_ACCOUNT_TOKEN` for its `op` calls, so a token set in the shell
cannot make `op` sign in as a service account, which cannot see the Private
vault. No session token is stored, and no service account can read them.

### Custody store

Custody notes, secure records and the configuration backup sit behind one
custody store module, so the next provider switch is one new adapter
([#349](https://github.com/joshtsch/harness/issues/349),
[#350](https://github.com/joshtsch/harness/issues/350)):

- Its interface reads and writes identities and records. It takes no session:
  each adapter authenticates itself on first use.
- A missing item returns `undefined`. A missing CLI, a refused unlock, a
  malformed item or a duplicate name throws without printing the item's
  contents. Writes refuse to overwrite an item unless the caller sets
  `replace`.
- Scripts get the store from one factory, which picks the adapter from
  `HARNESS_CUSTODY_PROVIDER`. The default is `1password` from #350 on; until
  the owner migrates, commands fail and name the migration and the
  `bitwarden` override, which is removed with #348. The
  migration opens both adapters explicitly and copies items
  through the interface.
- Workload variables use service account tokens, per-workload vaults and the
  daily request cap. Ordinary runtime injection keeps values in the workload
  process. For owner-run HCP sync, the workload process sends the resolved
  values through a private process pipe to the owner process for the HCP
  request. The owner token stays in the owner process.

### Custody tiers

ADR-0019's tiers are unchanged. Tier 3 values may live in a workload vault.
Tier 4 values, such as keys that can move money, the `TFE_TOKEN` user token,
Supabase service-role keys and database passwords, stay in the owner's Private
vault or another vault no service account can read.

Owner-run commands that need a tier 4 value read it themselves as the owner,
with inherited service account, Connect and session variables dropped, so the
desktop app unlock authenticates the read. `pnpm secrets:sync --to hcp` reads
the HCP Terraform user token only from the Private vault item
`HCP Terraform` (field `credential`). It ignores exported `TFE_TOKEN` values
([#374](https://github.com/joshtsch/harness/issues/374)). The secret guard keeps
agents from running those commands.

## Consequences

### Positive

- One vendor for custody, records, backups and app variables, with biometric
  unlock instead of session tokens.
- No three-project or three-machine-account limit. The cost is the Families
  subscription the user chose, not a per-project charge.
- Service accounts cannot reach the owner's Private vault, so tier 4 items are
  out of machine reach by construction.

### Negative

- The 1,000-a-day request cap is shared by every workload. Heavy local loops
  or a misconfigured hosted fetch can exhaust it for all of them.
- Service-account access cannot be edited, so every scope change means a new
  token on each machine.
- Migrating custody items and secure records needs a verified copy before the
  Bitwarden originals are removed
  ([#345](https://github.com/joshtsch/harness/issues/345)).
- Machines still authenticate with static tokens; there is no workload
  identity for CI.

## Alternatives Considered

### Stay on Bitwarden

Rejected by the user. The Secrets Manager free tier allows three projects and
three machine accounts, and custody needed a stored session token or a
per-command unlock.

### Infisical or Keeper

Compared by the user and not chosen.

### 1Password Environments instead of vault items

Deferred. Environments fit app variables and service accounts can read them,
and the owner's Families account offers them once an owner turns on the
Environments policy. Vault items with `op run --env-file` already cover every
workload, so moving to Environments needs its own decision that supersedes
this one.

### 1Password Connect server

Rejected. It is a self-hosted server and does not support Environments.

## Implementation

Tracked under [#83](https://github.com/joshtsch/harness/issues/83): #341
owner setup, #342 guard hook, #343 `secrets:run`, #344 `secrets:sync`,
[#345](https://github.com/joshtsch/harness/issues/345) custody, secure
records and the configuration backup through the custody store (#349, #350),
[#347](https://github.com/joshtsch/harness/issues/347) the harness's tier 3
tokens, and
[#348](https://github.com/joshtsch/harness/issues/348) retiring Bitwarden.
Until each task lands, the Bitwarden code and docs it names stay in use.
