# ADR-0020: Bitwarden Secrets Manager for application and deployment secrets

**Status:** superseded by ADR-0021 (1Password)
**Date:** December 2, 2026
**Amended:** December 7, 2026 (project runtime secrets and agent access)
**Authors:** User and Claude
**Tags:** security, secrets, infrastructure, providers
**Builds on:** ADR-0011, ADR-0019

## Context

Application and deployment secrets have no single source of truth. Values live
in platform environment variables (Vercel, Supabase, Cloudflare) and in the
user's Bitwarden password vault. Projects earn no revenue yet, so paid
infrastructure is out of scope.

A secrets manager does not protect secrets from agents. Any process that holds
a machine token can read every secret that token can reach (ADR-0019).

## Decision

Use the Bitwarden Secrets Manager **free tier** as the source of truth for
application and deployment secrets. Platform environment variables are synced
from it and remain what deploys read.

- One Secrets Manager project per workload. Each machine account is scoped to
  one project, read-only unless the workload must write.
- Machine-account access tokens are tier 3 under ADR-0019. They live in
  owner-only files under `~/.config/harness/`, never in a repository `.env`.
- Inject values with `bws run`, never by writing secrets to files.
- Existing ADR-0019 tier assignments are unchanged. A secret moves into
  Secrets Manager only when its tier allows a machine token to read it.

The free tier allows 2 users, 3 projects, and 3 machine accounts. Reaching
those limits is the trigger to revisit this decision, not to upgrade
automatically.

### Local runs and agents

- `bws run` injects every secret the token can reach as environment variables
  named by each secret's key, so a key must equal the variable name the app
  reads. A machine account scoped to one project needs no `--project-id`.
- Until `pnpm secrets:run` exists, the user or an agent runs
  `BWS_ACCESS_TOKEN="$(cat ~/.config/harness/bws/<project>.token)" bws run -- <command>`.
  The value never appears in the command text.
- The secret guard blocks every `bws` subcommand except `run` and `project`,
  so agents do not print values with `bws secret get` or `bws secret list`.
  Values still reach any process `bws run` starts. That exposure is the
  accepted tier 3 blast radius.
- Users and the owner add and edit secret values in the Bitwarden web app.
  Agents never create, read, or print them.

### Project runtime secrets

A project's runtime secrets use this layout. The names live in the project's
`.env.example` and its ignored local configuration, not in the harness.

| Item | Value |
| --- | --- |
| Secrets Manager project | One per workload, named after the harness project. |
| Machine account | `<project>-read`: read-only, on that project only. |
| Access token | One per machine, at `~/.config/harness/bws/<project>.token` with mode 600. Its master copy is a password-vault item. |
| Secret keys | Exactly the environment variable names the app reads. Multiline values such as PEM keys keep their newlines. |
| Local dev | The token command above, wrapping the project's dev command. Where local mode has no stand-in for a provider, the local app reads the real credential. |
| Hosted | Copied to the platform when a hosted deploy needs them: by the user until the planned `pnpm secrets:sync` ([#294](https://github.com/joshtsch/harness/issues/294)) exists. |

A financial API key is tier 3 only while its provider scope is read-only. A
key that can trade, transfer, or pay can move money. It is tier 4, stays in
the password vault, and never enters Secrets Manager. Non-secret settings the
same code reads, such as which account a key belongs to, may sit beside the
secrets so one `bws run` supplies the whole configuration.

## Consequences

### Positive

- One vendor for key custody (ADR-0011) and application secrets.
- No cost, and an open-source client and server.

### Negative

- Machines authenticate with static access tokens. There is no OIDC or
  workload identity for CI.
- No environments model, secret rotation, or dynamic secrets. Environments map
  to separate projects, which consume the three-project limit.
- Syncing into platform environment variables is manual or scripted.

## Alternatives Considered

### Infisical Cloud or self-hosted Infisical

Deferred. It has environments, OIDC machine identities, and rotation. Revisit
when the free-tier limits or static CI tokens become a problem.

### Self-hosted Infisical on Cloudflare

Rejected. Infisical needs a long-running Node server, Postgres, and Redis, so
Workers cannot run it. Containers need a paid Workers plan plus external
Postgres and Redis. Self-hosting also puts the store's master keys and patching
on the user, and an outage on the deploy platform would lock out its secrets.

### Doppler, 1Password service accounts, cloud-native secret managers

Not chosen. Doppler and 1Password need paid plans for this use. Cloud-native
managers tie secrets to a cloud the projects do not run on.

### Platform environment variables only

Rejected as the source of truth. Values drift across platforms with no single
place to rotate them. They remain the delivery mechanism.
