# Personalized Agent Coding Harness

The harness coordinates agent-led work across independent Git repositories while keeping each repository's code and history separate.

## Core concepts

**Harness**:
The orchestration repository and CLI that configures projects, prepares sessions, and coordinates work. It does not own child-project code.
_Avoid_: Monorepo, parent project

**Project**:
An independent Git repository configured in the harness with its own remote, branches, issue tracker, and project-owned setup script.
_Avoid_: Package, module, child folder

**Session**:
One coordinated unit of work involving one or more configured projects and a shared purpose or coordinating issue.
_Avoid_: Run, task (when referring to the whole coordination unit)

**Worktree**:
An isolated checkout of one project created for a session, stored under the configured external worktree root.
_Avoid_: Clone, checkout (when referring to the isolated session workspace)

**Worktree root**:
The external directory containing managed project worktrees. Defaults to a sibling named `<harness-folder>-worktrees`; configured roots must resolve outside the harness tree.

**Worktree base**:
The branch against which a worktree's changes are intended to be integrated and assessed for merge status.
_Avoid_: Upstream (which identifies the branch receiving pushes)

**Stacked work**:
Work whose base is another feature branch rather than the project's default branch. Each branch retains its own base relationship.
_Avoid_: Shared branch, nested repository

**Issue**:
A record in a project's configured issue tracker that provides identity and context for tracked work.
_Avoid_: Ticket (except when naming a provider's terminology)

**Epic**:
A parent issue for high-level planning with non-technical stakeholders: an outcome decomposed into tasks or nested epics through GitHub sub-issues.
_Avoid_: Project (a GitHub Project is a planning view, not a parent issue)

**Deliverable issue**:
A task or subtask: a bounded issue that one pull request implements and verifies. A task holds the technical plan and belongs to an epic; a subtask is a task's sub-issue carrying implementation detail or splitting a task too large for one pull request.
_Avoid_: Story (unless naming a provider's terminology)

**Slice**:
The smallest coherent set of deliverable issues advancing one useful outcome, selected so each can be implemented and verified in parallel with the others. A slice may contain one issue when no useful compatible partner exists.
_Avoid_: Epic (which owns the larger outcome), batch (which need not be coherent or parallel)

**Initiative**:
A goal spanning one or more epics, often tracked in a GitHub Project.
_Avoid_: Epic (which is a parent issue for a bounded outcome)

**Theme**:
A cross-cutting grouping for related work that does not define parent-child hierarchy.
_Avoid_: Initiative (which describes a goal)

**Purpose**:
The short human-readable explanation of what a session or worktree is for.
_Avoid_: Description (when identity or naming is intended)

**Session goal**:
The explicit outcome the user wants one session to achieve, distinct from its issue-derived purpose.
_Avoid_: Issue title, completion status

**Change request**:
A provider-neutral proposal to integrate a project branch into its target branch, such as a GitHub pull request or GitLab merge request.
_Avoid_: MR, PR (in shared workflow language)

**Rule suggestion**:
A review-only proposal that turns a repeatable user or agent expectation into an enforceable backlog issue.
_Avoid_: Automatic issue, policy update

**Rule signal**:
A bounded user or agent statement supplied to the session adapter as evidence for a rule suggestion.
_Avoid_: Raw prompt, unbounded observation

## Lifecycle concepts

**Setup**:
Project preparation performed by `scripts/setup.sh`, designed to work both through the harness and when the project is opened independently.
_Avoid_: Bootstrap (unless referring specifically to the bootstrap phase)

**Verification**:
Checks owned by the harness that establish a project or worktree is ready for agent work.
_Avoid_: Test (verification may include tests but is broader)

**Bootstrap**:
The setup phase for dependencies and tooling that may be needed once per local project clone.

**Scratch state**:
Transient session, worktree, issue, handoff, log, and recovery metadata stored under ignored `docs/.scratch/`.
_Avoid_: Documentation (scratch state is not durable project knowledge)

**Conversational prose**:
Text exchanged inside the active agent session, including status updates and direct explanations.
_Avoid_: Human-facing prose

**Human-facing prose**:
Text intended to be read outside the active agent session, including wiki pages, emails, blog posts, issue descriptions, change requests, and durable documentation.
_Avoid_: Conversational prose

**Prose pass**:
A language-only editing step that improves human-facing prose without changing its technical meaning.
_Avoid_: Rewrite (when technical content must remain unchanged)

**Canonical configuration**:
The single human-maintained `projects.yml` source of truth for configured projects and harness defaults.
_Avoid_: Manifest (unless referring to a generated runtime representation)

**Public configuration**:
Tracked configuration that contains safe defaults and no private project inventory, account identifiers, or external records.
_Avoid_: Production configuration

**Local configuration**:
An ignored `projects.local.yml` overlay containing private project metadata for one harness installation.
_Avoid_: Secret (the file may contain sensitive metadata, but credentials remain external)

**Configuration overlay**:
The deep-merge result of public and local configuration, with local scalar values taking precedence and local lists replacing public lists.
_Avoid_: Configuration fork

**Configuration backup**:
An encrypted secure record in the custody store containing the complete local configuration for explicit restore.
_Avoid_: Runtime configuration, plaintext backup

**Reachable history**:
Git commits, trees, and blobs accessible from refs retained for publication.
_Avoid_: Entire repository (which may include unreachable local objects)

**Active branch**:
A branch containing unmerged work that the user has explicitly chosen to preserve during branch cleanup.
_Avoid_: Recent branch, default branch

**Publication gate**:
The final set of privacy, history, tracker, verification, and documentation checks required before repository visibility changes.
_Avoid_: Review (which covers one change or diff)

**Historical archive**:
A private, read-only repository preserving prior development history and tracker records after development moves to a replacement repository.
_Avoid_: Backup (which is a separate recovery copy)

**Publication snapshot**:
Audited source content used to establish a replacement repository's initial state without inheriting historical records.
_Avoid_: History rewrite (which changes existing history)

**Project creation**:
A controlled workflow that turns a project idea into a configured Project with an initial remote repository.
_Avoid_: Initialization (ambiguous with harness initialization)

**Project creation state**:
Transient evidence of project creation progress used to resume safely after an interruption.
_Avoid_: Setup state, manifest

## Business and tool context

**Information classification**:
The handling tier assigned to information according to its disclosure risk,
independent of its access scope and whether it identifies a person.
_Avoid_: Permission, record scope

**Public information**:
Information suitable for publication, subject to authorization to publish it.
_Avoid_: All non-sensitive information

**Private information**:
Ordinary personal or business information requiring controlled access.
_Avoid_: Unencrypted information, public information

**Restricted information**:
Secrets or information whose exposure could cause substantial harm and requires
the strongest handling protections.
_Avoid_: All PII, all personal information

**Access scope**:
The set of actors eligible to request information, separate from its handling
tier and from authorization for a particular use.
_Avoid_: Security level, permission

**Personal scope**:
An access scope for an individual's records, with cross-scope use requiring an
explicit grant.
_Avoid_: Harness scope, shared scope

**Processing approval**:
Authorization for a named agent, model, or tool service to process information
for a defined purpose and scope.
_Avoid_: Storage approval, connection availability

**Source-backed retrieval**:
Obtaining relevant facts from their authoritative source when needed rather
than retaining a second copy in memory.
_Avoid_: Memory capture, source migration

**Business line**:
An internal organizational or product grouping that may span one or more independent projects.
_Avoid_: Company, account, repository owner

**Business-line membership**:
The relationship between a project and zero or more business lines. A project may have no business-line membership when it is shared infrastructure or otherwise not tied to a business.
_Avoid_: Ownership, assignment

**Secure document**:
An encrypted personal, medical, financial, account, or project-sensitive document kept outside tracked repository content.
_Avoid_: Secret (too narrow), wiki page (not necessarily private)

**Secure record**:
A portable structured document containing facts and references that may be consumed by an authorized harness or project workflow.
_Avoid_: Note (too informal), memory (not necessarily encrypted or durable)

**Record scope**:
The access scope attached to a secure record.
_Avoid_: Permission (authorization is separate from eligibility)

**Project scope**:
A record scope limited to one configured project.
_Avoid_: Child scope

**Business-line scope**:
A record scope available to projects currently belonging to one business line.
_Avoid_: Business scope, company scope

**Harness scope**:
A record scope available to harness-level workflows, not projects by default.
_Avoid_: Global scope

**Shared scope**:
A record scope available to all projects and business lines, restricted to sanitized non-personal operational knowledge.
_Avoid_: Harness scope

**Encryption identity**:
The externally stored private key material required to decrypt secure records.
_Avoid_: Access token, credential (unless referring to a provider credential)

**Primary encryption identity**:
The encryption identity used for ordinary secure-record operations.
_Avoid_: Main key, working password

**Recovery encryption identity**:
A distinct encryption identity that can decrypt records when the primary identity is unavailable.
_Avoid_: Backup password, spare key

**Key-custody provider**:
An external system that stores and returns encryption identities without making them harness configuration.
_Avoid_: Cloud directory, key file

**Recovery export**:
An encrypted, separately stored copy of the recovery identity used for provider or account loss.
_Avoid_: Plaintext backup, key dump

**Custody store**:
The harness module that reads and writes custody notes and secure records through one adapter per key-custody provider, chosen by `HARNESS_CUSTODY_PROVIDER`: 1Password by default, Bitwarden as an override until it is retired.
_Avoid_: Secrets manager, vault (workload variables are separate)

**Custody note**:
A provider-managed secure note containing one canonical encryption identity and its identifying metadata.
_Avoid_: Password-manager entry, key file

**Dual-recipient encryption**:
Encryption of one secure record to both the primary and recovery encryption identities.
_Avoid_: Double encryption, backup encryption

**Recovery drill**:
A disposable end-to-end check that proves both encryption identities can decrypt a dual-recipient secure record before real records are migrated.
_Avoid_: Smoke test, backup test

**Key rotation**:
The controlled replacement of encryption recipients while preserving and verifying prior ciphertext until cleanup is confirmed.
_Avoid_: Key replacement, rekey

**Decrypted workspace**:
Temporary non-repository space where an authorized workflow may process a secure record after decryption.
_Avoid_: Worktree (which belongs to project code)

**Tool mapping**:
The configuration that connects a business line or project to a provider-neutral tool capability.
_Avoid_: Integration (when describing the business relationship)

**Tool target**:
An opaque, stable identifier for an external resource used by a tool mapping, such as a calendar or CRM record.
_Avoid_: Credential, record data

**Provider account**:
One login and bill that the user or a business line holds with an external provider, on a paid or free plan. Resources inside it are tool targets.
_Avoid_: Service, subscription, tool mapping

**Account holder**:
The personal scope or business line that owns and pays for a provider account.
_Avoid_: Payer, owner (when the account's resources are meant)

**Project override**:
Project-specific configuration that takes precedence over inherited business-line or user-scoped configuration for that project.
_Avoid_: Fork, replacement

**Decision category**:
A bounded subject area for user preferences, project overrides, and decision records, such as infrastructure, calendars, deployment, tooling, or documentation.
_Avoid_: Universal policy, undifferentiated memory

**Decision preference**:
A user-scoped default within a decision category that a relevant skill may retrieve and use as a suggestion.
_Avoid_: Policy, infrastructure mandate

**Decision record**:
The discoverable rationale and scope for a decision preference or project override.
_Avoid_: Transcript, exception note

## Agent Context

**Context layer**:
A bounded category of instructions or facts that shapes agent work. Layers are policy, domain, workflow, mode, skill, session, and memory.
_Avoid_: Prompt layer, context blob

**Policy**:
A non-negotiable safety, permission, or workflow constraint that applies across agent work.
_Avoid_: Preference, suggestion

Context layers resolve from highest to lowest precedence: policy, domain, workflow, mode, skill, session, then memory. Higher layers constrain lower layers. A conflict within one layer is unresolved and fails closed. A lower layer cannot override or promote itself over a higher layer.

**Layer contract**:
Each context layer has one purpose and exclusion boundary:

- `policy` defines non-negotiable safety, permission, and workflow limits. It excludes preferences and task-specific facts.
- `domain` defines canonical terms and relationships. It excludes execution procedure and session state.
- `workflow` defines lifecycle steps, checkpoints, and required evidence. It excludes domain meaning and personal preferences.
- `mode` defines session-wide operating posture. It excludes task-specific procedures and cannot override policy or workflow.
- `skill` defines one bounded task procedure. It excludes unrelated task behavior and cannot widen active authority.
- `session` defines current issue, project, worktree, tools, and transient state. It excludes durable policy and global memory.
- `memory` contains evidence-backed observations and candidate improvements. It excludes secrets, PII, transcripts, and authority to change higher layers.

**Domain context**:
Canonical vocabulary and conceptual relationships for the harness and its projects.
_Avoid_: Project instructions, implementation detail

**Workflow**:
The required lifecycle and checkpoints for completing a class of work.
_Avoid_: Mode, procedure

**Routine**:
A repeatable task pattern with a stable input and output contract.
_Avoid_: Schedule, automation

**Schedule**:
The timing or event policy that determines when a routine may run.
_Avoid_: Routine, trigger (when the full timing policy is intended)

**Automation**:
An authorized execution of a routine under its schedule and approval policy.
_Avoid_: Routine (the pattern), scheduler (the host capability)

**Routine candidate**:
An observed repeatable task pattern that has not yet been approved for recurring execution.
_Avoid_: Automation, promoted routine

**Dry run**:
An execution that prepares and validates a routine's outputs without applying external side effects.
_Avoid_: Preview (when validation and side-effect guarantees are intended)

**Side effect**:
A change to an external system or durable project state caused by routine execution.
_Avoid_: Output (which may be produced without changing state)

**Execution tier**:
The authority granted to a routine: observe, suggest, draft, or execute. Autonomous execution is deferred until its safety evidence is sufficient.
_Avoid_: Permission (which describes a specific capability rather than the routine's operating level)

**Mode**:
A session-wide operating posture that controls how the agent behaves, such as research, implementation, review, or triage.
_Avoid_: Skill, personality

**Implementation session**:
A session that changes code or documentation and opens the change request for that work.
_Avoid_: Author session

**Review session**:
A session paired with one implementation session that reviews its branch, before and after the change request opens, and sends findings back to it until none remain unresolved. It is a separate session, not the review mode of the implementation session.
_Avoid_: Reviewer agent, code-review run

**Orchestrator session**:
A session that coordinates one project's implementation and review sessions: it starts them, relays their questions to the user, previews their work, and merges and archives on the user's say-so. It does only orchestration; other work, including project code, goes to a session it starts.
_Avoid_: Supervisor, parent session (which names only the session-start relationship)

**Skill**:
A bounded procedure for performing a specific task within the active policy, workflow, and mode.
_Avoid_: Rule, mode

**Session context**:
Current issue, projects, worktrees, tools, and state for one coordinated unit of work.
_Avoid_: Global memory, prompt history

**Session-finalization hook**:
A harness-owned boundary that runs after a session's worktrees, artifacts, and observed state are finalized and prepares structured evidence for self-optimization review. It is best-effort and returns unsaved memory proposals; approved evidence capture remains separate from applying changes or enabling automations.
_Avoid_: Prompt hook, project hook, automation

**Memory**:
Evidence-backed observations, decision preferences, and candidate improvements retained for possible future use. Memory may suggest context but cannot override policy, explicit project configuration, or current user instructions.
_Avoid_: Transcript, automatic truth

**Memory proposal**:
An unsaved review package describing a proposed memory change, its destination, supporting evidence, and validation results. It becomes eligible for saving only after the user reviews and approves it.
_Avoid_: Saved memory, pending record

**Vault**:
An independently owned, organized body of knowledge with one authoritative home, independent of its storage provider. A vault may belong to the harness, a project, or an individual. Exports are snapshots; changing its authoritative home requires an explicit transfer.
_Avoid_: Central store (vaults can remain independent)

**Repository vault**:
A vault whose authoritative home is a Git repository, with knowledge maintained as files.
_Avoid_: Vault (when the storage provider matters)

**Notion vault**:
A vault whose authoritative home is a Notion knowledge root, organized through pages and, where supported, databases.
_Avoid_: Knowledge source (when referring specifically to an owned vault)

**Knowledge repository**:
An independent Git repository that owns a portable body of knowledge and its contribution/access lifecycle. The harness discovers it through registered project wiki metadata.
_Avoid_: Package, copied wiki

**Knowledge source**:
An authoritative body of knowledge reached through a registered repository or
provider, including a maintained vault or external material consulted without
maintaining it. Its ownership, classification, and access grants remain
independent of other sources.
_Avoid_: Repository (a provider source need not use Git)

**Authorized source set**:
The editable set of knowledge sources approved for a chat. Each source retains
its own access and processing grants. Selection permits relevant retrieval and
requested synthesis, not unrestricted transfer or saving.
_Avoid_: Exclusive chat mode, global memory access

**Knowledge provider**:
The mechanism that retrieves knowledge from its authoritative source while
preserving provenance and enforcing the source's access boundary.
_Avoid_: Vault (the source may be a controlled external service)

**Topic promotion**:
The reviewed extraction of a coherent vault topic into its own knowledge repository, including recommendation, authorization, registration, migration, verification, and authority cutover. It does not promote memory into policy.
_Avoid_: Automatic split, policy promotion

**Context manifest**:
An inspectable record of resolved context sources, exclusions, precedence decisions, conflicts, and estimated context cost.
_Avoid_: Prompt dump, log

**Observation**:
A structured record of an agent-work outcome, evidence, hypothesis, or repeated pattern that may support optimization.
_Avoid_: Fact, memory

**Candidate improvement**:
A proposed change derived from observations that has not yet been promoted into durable harness behavior.
_Avoid_: Automatic update, learning

**Optimization handoff**:
A review package that connects a candidate improvement to its session evidence, validation guidance, and rollback path.
_Avoid_: Promotion, applied change

**Promotion**:
The reviewed process that changes a candidate improvement into durable project or harness behavior.
_Avoid_: Deployment, self-modification

**Self-optimization**:
Evidence-based improvement of harness context, routing, workflow, or project-local guidance, subject to policy and review boundaries.
_Avoid_: Autonomous self-modification, self-learning

**Schedule adapter**:
A provider-specific translation from the harness schedule contract to a host scheduler's trigger and lifecycle controls.
_Avoid_: Scheduler (the host service itself)

## Agent capabilities

**Capability**:
A provider-neutral user intent with a defined input, output, authority, and verification contract.
_Avoid_: Skill, provider feature

**Provider skill**:
A provider-specific procedure that implements one harness capability.
_Avoid_: Capability, universal workflow

**Provider adapter**:
A translation layer that connects a provider's tools, invocation rules, and state model to a harness contract.
_Avoid_: Integration (when the provider translation boundary is intended)

**Capability policy**:
The harness-owned rules that select canonical capability implementations, permit companions, classify provider support, and reject ambiguous or retired routes.
_Avoid_: Skill registry, installation lock

## Portable sessions

**Remote continuation state**:
User-specific, durable harness state that lets work continue across sessions, machines, and agent providers.
_Avoid_: Scratch state, prompt history

**Session checkpoint**:
An explicit, resumable snapshot of a session's handoff, decisions, outputs, and related artifacts; it does not mean the work is complete.
_Avoid_: Session completion, transcript

**Session artifact**:
A typed record associated with a session, such as a handoff, decision set, evaluation, or output.
_Avoid_: Scratch file, loose attachment

**Deterministic artifact key**:
A stable, provider-neutral identifier that locates the same session artifact across machines and providers.
_Avoid_: Local filename, display name

**Active session**:
A resumable session that is not claimed by another session.
_Avoid_: Open session, available task

**In-progress session**:
A session claimed by one harness session through a time-bounded lease.
_Avoid_: Active session, locked file

**Inactive session**:
A resolved or superseded session retained as history and excluded from ordinary continuation routing.
_Avoid_: Archived scratch, deleted session

**Session claim**:
A lease identifying the session currently working on an in-progress session.
_Avoid_: Lockfile, ownership transfer

**Remote state backend**:
A durable store used through the harness continuation-state contract.
_Avoid_: Agent provider, local scratch directory
