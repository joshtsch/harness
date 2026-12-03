# ADR-0020: Bitwarden Secrets Manager for application and deployment secrets

**Status:** accepted
**Date:** December 2, 2026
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
