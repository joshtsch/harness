# Secrets and PII Safety

Keep secrets and personally identifiable information (PII) out of harness and
child-project repositories, issue comments, agent briefs, harness logs, scratch
metadata, MCP configuration, and general generated artifacts. Private-source
retrieval and approved exports follow the boundaries below; neither permits
copying PII into those surfaces.

## Information classification

Classify information separately from who may access it. PII is a data attribute,
not a security level. Non-personal business information may also need protection.

| Tier | Meaning | Storage |
| --- | --- | --- |
| Public | Reviewed as suitable for publication; publication still needs authorization. | Public documentation and repositories. |
| Private | Ordinary personal or business information requiring controlled access. | An approved source with provider-managed encryption and access controls. |
| Restricted | Secrets or information whose exposure could cause substantial harm. | The existing encrypted secure-record workflow or external secret custody. |

Ordinary names, email addresses, phone numbers, company/role, and neutral
relationship facts default to Private. Credentials, medical details, confidential
affiliations, and sensitive relationship notes default to Restricted. Context and
combinations can raise classification. A mixed record takes its highest tier
unless its fields are independently separated and retrieved. Review unclear cases
before disclosure; a summary does not automatically lower classification.

## Access and processing boundaries

Access scope is independent of classification: personal, project, business line,
harness, or shared. Personal records need explicit grants for cross-scope use;
harness access does not make them available to projects. Shared scope remains
limited to sanitized non-personal operational knowledge.

Before enabling Private retrieval, approve the authoritative source, eligible
scope, and processing services, then verify a retrieval path that enforces those
boundaries before content reaches the agent. With those prerequisites met, an
agent may retrieve the minimum relevant fields automatically for a user-requested
task within scope. Storage approval alone does not approve disclosure to a model
or tool. Other processors, onward tool disclosures, scheduled tasks, and background
access require separate approval. Messaging and source writes retain their own
authorization requirements. Restricted access retains explicit session authorization.

Necessary Private details may appear in direct answers for the requested task.
Exports need an approved destination and scope. Conversation and tool exchanges
may be retained by the approved agent service under its settings; this policy does
not promise ephemeral processing or deletion from service history. Keep Private
payloads out of harness logs, scratch files, general vaults, and unapproved exports.

## Approved design and activation status

The accepted pilot design uses a dedicated Private contact area in Notion for new
personal contact facts. Existing CRM and other authoritative sources stay in
place. Its initial processing allowlist is Codex using OpenAI models, for
user-requested tasks only. These are design approvals, not active source grants
or a configured service allowlist; private identifiers belong outside public policy.

The [knowledge gateway](knowledge-providers.md) validates personal scope,
processor restrictions, source sets, expiry, and reviewed Notion content.
Trusted native host binding and live source/connection grants remain unconfigured.
Keep the pilot disabled until those grants and the host boundary are verified. A filtered view,
selected output fields, or an agent instruction is not access isolation. Use a
suitably scoped connection or trusted retrieval gateway and keep Restricted notes
outside the pilot. Implementation must resolve revocation, stale sources, and
connector verification before activation. Existing secure-record scopes are
application checks after decryption, not separate cryptographic compartments.

The [architectural decision](../adr/0016-information-classification-and-private-retrieval.md)
records the trade-off; [memory integration](harness-memory.md#private-source-routing)
defines the routing boundary. Live source activation and content migration
retain their separate setup and review gates; implementing the gateway does not
authorize either operation.

## Secret custody tiers

Every harness secret has one custody tier, recorded with its agent path in
[ADR-0019](../adr/0019-secret-custody-tiers.md):

1. **Hardware-bound**: a non-exportable Secure Enclave key; each use needs Touch ID.
2. **Vendor OAuth MCP**: the MCP client holds the token and agents call tools.
3. **Scoped token**: a provider-restricted token in an owner-only file under
   `~/.config/harness/`, with an accepted blast radius.
4. **Human-only**: the user supplies it for a command they run; agents never receive it.

Do not add tier 1, 2, or 4 secrets to the harness `.env`. Assign a tier when
introducing a secret, and add a harness broker only when no vendor MCP server
fits and the operation needs client-side cryptography or input validation.
If a needed credential is unavailable to the agent, report the limitation; do
not search for the value.

Variables an app reads at run time, secret or not, live in the workload's
1Password vault ([ADR-0021](../adr/0021-1password-for-secrets.md)). Run the app
with `pnpm secrets:run <project> -- <command>`
([run-time variables](project-configuration.md#run-time-variables)), which runs
`op run --env-file .env.op` with the workload's service account token file.
Agents run only `op run`, `op whoami` and `op service-account ratelimit`; never
`op read`, `op item`, `op inject`, `op signin` or any other `op` command. Never
ask the user for a value: they add it in the 1Password app. Hosted apps get
copies through `pnpm secrets:sync`, which the owner runs; agents run only its
`--dry-run` ([hosted copies](project-configuration.md#hosted-copies)). Workloads not yet moved still use Bitwarden Secrets Manager with
`bws run`; never read their values with `bws secret`.

The 1Password Developer Tools plugin, installed at user scope, gives agents
MCP tools for 1Password Environments. Agents may call `authenticate` and the
`list_*` tools, which return names only. ADR-0021 has not adopted
Environments, so agents call `create_environment` or `rename_environment` only
when the owner asks. The owner's user settings (`~/.claude/settings.json`)
deny `append_secrets`, which would pass a value through the agent, and
`create_local_env_file`, which mounts values at a `.env` path that any
process, an agent included, can read once 1Password is unlocked. Keep both
denied wherever the plugin is installed.

Never run a command that reads or unlocks tier 4 secrets, such as `bw` or
`hcp:projects`, even when asked. Give the user the command to run in their own
terminal, outside any agent session, and ask only for the outcome. The
[secret guard](skills-and-plugins.md#claude-code-settings) enforces this in
Claude Code.

## Rules

- Keep API keys, OAuth tokens, passwords, private keys, and connection strings in the custody their tier assigns.
- Keep `.env` files and local credential material untracked; commit only safe templates such as `.env.example`.
- CI enforces this for the harness and every project with a generated `standards.yml`: each tracked `.env.op` must hold only blank lines and `NAME=op://<vault>/runtime/NAME` references (`pnpm check:references` here, an inline step in projects, and `pnpm standards local`), and every pull request runs gitleaks, pinned in `src/project-standards.ts`, over its own commits. Neither step is skipped by a local standards proof. A finding means the value moves to the workload's 1Password vault; it does not mean the check needs an exception.
- Claude Code [deny rules](skills-and-plugins.md#claude-code-settings) stop Claude from reading env files (`.env*`, `*.env`), Cloudflare Worker local secrets (`.dev.vars*`), Terraform variable and state files, and key files (`*.pem`, `*.key`, `*.p12`); only `.env.example` and `.dev.vars.example` stay readable, and only in the harness tree. The user's own settings also deny `~/.ssh/id_*` and CLI credential files such as `~/.config/harness/op/*.token` and `~/.config/gh/hosts.yml`. The secret guard blocks shell readers such as `cat`, `grep` or `source` that name any of these files. Tools that read their own credentials, such as `gh`, `wrangler`, `terraform` and `pnpm secrets:run`, still work. Neither stops `grep -r`, scripts, or sessions started outside the harness tree. Don't read their values by those routes either: check a file by path and exit code (`test -f .dev.vars`), and read a template with `git show HEAD:<path>`.
- Treat CRM records, meeting notes, transcripts, attendee details, email addresses, phone numbers, and customer-specific context as PII or sensitive business data unless explicitly confirmed otherwise.
- Do not copy MCP results from Attio or Granola into tracked files. Record only stable identifiers or redacted summaries when durable context is genuinely required.
- Redact secrets and PII from GitHub issues, PRs, comments, test fixtures, command output, and `docs/.scratch/` state.
- `pnpm check:sensitive` runs in the [Claude Code commit guard](skills-and-plugins.md#claude-code-settings) and in CI; run it yourself before committing elsewhere. It allows addresses whose whole domain is reserved for documentation or testing (`example.com`, `example.net`, `example.org`, and the `.example`, `.test`, `.invalid` and `.localhost` top-level domains), so use those in fixtures. Its email check also skips package patch filenames: a package name, an `@`, a full version number with an optional prerelease, then `.patch`. Its phone check skips dates (`YYYY-MM-DD`, and `DD-MM-YYYY` or `MM-DD-YYYY` with `-` or `/`), 14-digit `YYYYMMDDHHMMSS` migration timestamps, 13-digit epoch-millisecond timestamps starting with 1, UUIDs, decimals with one dot and four or more fraction digits (such as exact crypto quantities; a leading-zero integer part like an area code is still flagged), dotted versions (including numeric prereleases with a `-0`-style suffix), arithmetic that divides, multiplies or takes a remainder of a named value by a whole number inside brackets and then subtracts another (up to six digits each, no leading zeros, spaces around both operators; a bracketed area code and all-number arithmetic are still flagged), and SVG `viewBox` and path `d` values (including a `d` line of a multi-line tag that holds only path data). Its credential check skips a value that is only a CSS custom property name (`--` then a lowercase word and kebab-case words or short numbers). It cannot prove content safe, so review the complete diff.

Use environment-variable references for external identifiers that could reveal personal or sensitive account context. Keep the resolved values in local environment configuration or an external secret store, never in tracked YAML, MCP configuration, logs, or issue content.

## Tool intake implication

When adding a tool, determine whether its data is harness/org-level, project-level, or session-level and whether that scope could expose another project's or person's data. Prefer the narrowest scope that supports the workflow, and never encode credentials or raw records in repository configuration.
