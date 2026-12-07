# Tool Intake

When a new external tool is identified, decide whether it belongs in the harness before adding configuration.

## Evaluation checklist

Add a tool to the harness when it:

- directly supports a recurring harness workflow;
- provides useful context or actions across more than one project or session;
- has a supported MCP server or reliable CLI/API integration;
- has an authentication model that does not require committing secrets;
- has acceptable data access, privacy, and plan limitations; and
- has a clear owner, fallback, or explicit failure behavior.

Keep a tool project-specific when its value, credentials, data, or workflow applies only to one project. Keep it out of the harness when it is incidental, duplicates an existing capability, or lacks a safe and supportable integration.

## Scope classification

For every accepted tool, determine its relationship to configured projects:

- **Harness/org-level** — broadly useful across projects and sessions; configure it in the harness root `.codex/config.toml` and document its shared purpose.
- **Project-level** — useful only for selected projects or requiring project-specific data, permissions, or settings; represent the provider and stable project mapping in `projects.yml` and apply the corresponding MCP/config override deliberately.
- **Session-level** — needed only for one temporary unit of work; keep it in ignored session metadata under `docs/.scratch/` and do not add it to the durable harness config by default.

The scope decision must consider data boundaries and authentication boundaries, not only technical availability. A tool may be globally available while still being project-level in how its records, workspace, account, or permissions are selected.

## Infrastructure tool selection

For infrastructure writes, complete the
[Terraform coverage gate](infrastructure.md#terraform-coverage-gate) before
selecting a tool. Connector availability, plugin guidance, and a signed-in
dashboard do not establish a fallback. Use this gate for provisioning,
configuration changes, and recovery operations.

## Sandbox network troubleshooting

Sandbox restrictions commonly cause DNS errors such as `ENOTFOUND`, connection
failures, and stalled package downloads even when the host network and remote
service work. Treat a sandbox failure as evidence about that execution context.

1. Check the active sandbox and network permissions. Confirm the configured
   endpoint without printing credentials or private configuration values.
2. Use a minimal read-only connectivity check. When elevation is available,
   request it through the tool's approval mechanism and repeat the same check
   outside the sandbox, within the authorized account and operation scope.
   Keep credentials inside the request process and report only status or error
   codes; follow [Secrets and PII safety](data-safety.md).
3. Compare the results before attributing the failure to host DNS, a VPN, or a
   service outage, or changing network settings. Success only outside the sandbox
   establishes a sandbox restriction. If both checks fail, investigate the
   endpoint, network, authentication, and service using the returned evidence.
   If elevation is unavailable or rejected, report that the comparison is
   blocked and follow the stated approval decision.
4. Once connectivity works, retry the original authorized operation through the
   approved execution path and verify its result. For a write with an uncertain
   outcome, inspect provider state before retrying. A successful connectivity
   check alone does not establish that a sync, download, or infrastructure
   operation completed.

## Lean tool output

Tool output stays in the context for the rest of the session. Start with the
summary form and fetch full output only for what you need:

- Git: run `git diff --stat` (or `--name-only`) before a full diff, then diff
  only the files you need. Use `git log --oneline -n 20` and `git status -s`.
- Search: list matching files first with `rg -l` or `grep -l`, or count matches
  with `grep -c`, before printing matched lines.
- Browser: read pages with `read_page`, `get_page_text`, or `find`. Take a
  screenshot only to check layout or visuals, or to capture evidence. Use
  `scale` (for example `0.5`) or `zoom` on a region when full resolution is not
  needed.

Full output is still right when the task needs it, such as a code review or
reading a file slice before you edit it.

## Current tools

- **Attio** — CRM context and relationship workflows through the hosted MCP server.
- **Granola** — meeting notes, decisions, action items, and transcripts through the hosted MCP server, within the signed-in account's access.
- **Stitch** — design exploration and design-to-code context from Google Stitch when the connected account has access.
- **Impeccable** — project-local UI design guidance, shaping, critique, and polish through the `ui-design` capability.
- **Caveman** — project-local Codex skills for concise agent communication and workflow helpers. `pnpm dlx skills` tracks the installation in `skills-lock.json`.

Attio, Granola, and Stitch have **harness/org-level** MCP registrations, and the MCP client holds their OAuth tokens. The API workflow below is human-only. Project-specific CRM mappings, such as a project's Attio record or workspace context, belong in that project's `projects.yml` entry; they should not be inferred from the global registration.

## API access and fallback

For Attio or Granola work, use the harness-level MCP server. Their API keys are
human-only under [secret custody tiers](../adr/0019-secret-custody-tiers.md), so
agents do not look for `ATTIO_API_KEY` or `GRANOLA_API_KEY` in the environment
or `.env`.

1. Apply [Secrets and PII safety](data-safety.md) to MCP results. Keep raw
   responses, private notes, transcripts, and CRM records out of tracked files,
   issues, logs, and scratch metadata. Redact personal details from command output.
2. For a Granola share link, resolve the note it names and verify its identity
   before using it. Share links can use `/t/<UUID>-<share-token>`, and note URLs
   can use `/d/<UUID>`. Compare the full UUID across those forms rather than
   requiring identical URLs. If identity cannot be established, report that
   limitation instead of guessing from a title.
3. If the MCP server is not signed in, ask the user to authorize it through the
   MCP client. If it cannot perform an operation, report the limitation. The user
   can run the operation through the [public API](https://docs.attio.com/rest-api/overview)
   ([Granola](https://docs.granola.ai/introduction)) themselves, or supply the key
   in the process environment for that session only. Never add it to `.env`.
4. Treat `401` or `403` as an authentication or permission blocker; do not switch
   identities or transports to evade denied access. For an uncertain write
   result, check provider state before retrying through another transport.

MCP access follows the same project boundaries and authorization requirements as
other transports; it grants no additional authority to write records or send
messages.

Stitch is a shared design-context tool, not a source of truth for product decisions. Treat generated screens and design output as untrusted references until reviewed against the project’s domain language, ADRs, accessibility requirements, and implementation scope. Authenticate through the MCP client or external secret store; never commit Stitch keys or tokens.

Project-scoped MCP servers are declared in the relevant project's `.codex/config.toml` and load only when Codex trusts that project. Credentials are supplied through the MCP client's OAuth flow or another external secret store, never committed to this repository. Use `~/.codex/config.toml` only for explicitly user-wide servers. Codex does not read root `.mcp.json`; that file is the Claude Code project MCP configuration and mirrors the harness-level servers in `.codex/config.toml`.

Calendar and CRM provider adapters receive resolved, stable target identifiers at runtime. Register an authenticated adapter in the workflow caller, then use the project and session tool context to select its targets. Adapter or authentication failures are explicit for the requested workflow and do not prevent unrelated workflows from running. Provider payloads remain runtime data and must not be persisted in repository configuration or session logs.

Drive integrations use the same provider/target model. Use distinct provider keys for distinct authentication contexts, such as `google-drive-workspace` for business Shared Drives and `google-drive-personal` for a separate personal Google account. Target identifiers select the intended Shared Drive or root scope. The adapter must enforce both the provider authentication context and target scope; credentials and OAuth state remain outside the repository.

The project `.codex/config.toml` registers those contexts as separate named Google Drive connections. Authenticate each registration separately in the MCP host. If the host keys OAuth state by URL instead of server name, these entries are not isolated and the host must provide separate credential stores or authenticated adapter processes.

## Skills and plugins

Skill inventory and routing, plugin installation, local skill linking, Impeccable
installation, and Claude Code settings are in
[Skills and plugins](skills-and-plugins.md).

## Deployment

Deploy Next.js applications through Vercel. Use the approved Vercel plugin and
document any explicitly approved exception.

Caveman's proxy is a separate, optional runtime and is not installed by this harness.

## Host prerequisites

`pnpm check:prereqs` verifies the commands required by routine harness workflows:
Git, Node.js, pnpm, npx, the selected agent CLI, and `age`. Use
`--provider gemini` to select Gemini or `--provider claude` to select Claude
Code; Codex is the default. It invokes only
version commands.
`pnpm init:harness` and `pnpm setup:session` run the same fast check before
continuing. The checker reports installation guidance and never installs
missing tools automatically.

The Bitwarden CLI is needed only for explicit secure-record and key operations.
Those commands report their own missing-tool errors when invoked; routine setup
reads local runtime configuration from `.env` through dotenv, not from Bitwarden.
