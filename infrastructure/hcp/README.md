# HCP Terraform control plane

This module manages the existing `harness` HCP Terraform workspace in the
control-plane organization. That workspace stores the repository's
infrastructure state. This module's own state belongs to the manually created
`platform-bootstrap` workspace in the same organization. It manages the
bootstrap workspace's project inventory variables, but not that workspace's
resource or settings.
See the [infrastructure workspace policy](../../docs/agents/infrastructure.md).

The control-plane organization remains an existing HCP administrative resource.
Project organizations declared through private `hcp_organization` metadata
are created by Terraform. Their required admin contact emails are sensitive
inputs. Terraform manages `project_organization_admin_emails` as a sensitive
HCL variable in the protected `platform-bootstrap` workspace, keyed by
organization name.
Do not put contact emails in project metadata. Terraform state may contain
organization contact details, so keep state in the protected remote backend.

## State and credentials

Use the existing `platform-bootstrap` workspace for remote state and locking.
For provider authentication, use the [protected user-token input](#protected-provider-authentication)
below. Existing installations without that input retain the provider's
`TFE_TOKEN` environment or CLI credential fallback. Never commit the token or
a local state file.

The `cloud` integration uses the existing organization from
`TF_CLOUD_ORGANIZATION` and pins the workspace to `platform-bootstrap`.
Onboarding derives that organization from `TF_VAR_tfe_organization`. For manual
initialization, first confirm that this organization already contains the
intended workspace, then run:

```sh
export TF_CLOUD_ORGANIZATION="$TF_VAR_tfe_organization"
unset TF_WORKSPACE
cd infrastructure/hcp
terraform init -input=false
```

### Existing remote-backend installations

Replacing the legacy `remote` backend with `cloud` retains the same HCP
organization, workspace, state, and locking. Before initialization, record the
existing workspace ID and state lineage/serial privately; verify they are
unchanged afterward. Run `terraform init` once with interactive input to approve
this same-workspace connection migration; unattended `-input=false` runs cannot
approve that first transition. Later onboarding runs initialize noninteractively.
Stop if initialization selects a different workspace or
requests creation of a new one. No state push, move, or resource import is
needed for this connection change. See HashiCorp's
[remote-backend migration guide](https://developer.hashicorp.com/terraform/cli/cloud/settings#migrate-remote-backend).

To roll back the connection, restore the previous `backend "remote"` block and
initialize it with the same private organization and `platform-bootstrap`
workspace settings. Resource state remains in that workspace. The legacy
backend cannot accept explicit run variables, so inventory updates require the
cloud path described here.

## First adoption

The `platform-bootstrap` workspace is created manually. The `harness` workspace
already exists, so adopt it into the bootstrap workspace's remote state before
planning. Check the state first; only import resources that are absent from it.

```sh
terraform state list
terraform import tfe_workspace.harness "$TF_VAR_tfe_organization/harness"
terraform import tfe_workspace_settings.harness "$TF_VAR_tfe_organization/harness"
```

Both imports only record the existing resources in Terraform state. Then plan
and review any proposed changes to workspace metadata or execution mode:

```sh
terraform plan
```

Apply only after reviewing the plan:

```sh
terraform apply
```

`prevent_destroy` protects the managed workspace from accidental Terraform
removal.

## Repository workspaces

`project_workspace_names` manages additional repository workspaces in the
control-plane state. Its empty default creates none. Set `hcp_workspace` on
each registered Terraform project in merged harness configuration. Optionally
set private `hcp_organization` as directed by the
[infrastructure organization policy](../../docs/agents/infrastructure.md#state-and-execution).
Projects without that field stay in the control-plane organization. Then run
`pnpm hcp:projects plan` and `pnpm hcp:projects apply` from the harness root,
yourself, in a terminal outside any agent session.
The command supplies the complete workspace and organization inventory for that
run. The `tfe_variable` resources persist it in the `platform-bootstrap`
workspace for later remote runs, keeping private project and organization names
out of tracked files and public issue/plan summaries.
Set the existing `TF_VAR_tfe_organization` in the local environment and
use an HCP account with plan/apply access. The TFE provider token must be a user
token for an account with organization-creation rights and the required
workspace permissions in every selected organization. An
[organization-scoped token](https://developer.hashicorp.com/terraform/cloud-docs/users-teams-organizations/api-tokens)
is insufficient for cross-organization work. Store the token in the
`platform-bootstrap` workspace through the protected input workflow below.
`plan` makes no changes;
`apply` shows its plan and prompts for approval.
The command writes an ignored `onboarding.auto.tfvars` file with mode `0600`
and passes it explicitly with `-var-file` to both plan and apply. HCP's saved
workspace variables override automatically loaded tfvars files; explicit run
inputs override those saved values, making the current merged inventory
authoritative. See [HCP variable precedence](https://developer.hashicorp.com/terraform/cloud-docs/variables#precedence).
The file is removed afterward. If the command is interrupted and
the file remains, inspect and remove it before retrying; the next run refuses
to overwrite it. Use `--config-root <path>` when the private project overlay is
in another harness checkout.
Use organization isolation only as allowed by the
[infrastructure organization policy](../../docs/agents/infrastructure.md#state-and-execution).
It does not change the one-workspace-per-repository default.
The existing `tfe_workspace.harness` address remains unchanged; project names
cannot collide with it or `platform-bootstrap`.

Keep every managed name in the merged configuration after apply. The onboarding
command refuses an empty list, and `prevent_destroy` blocks accidental workspace
removal. Removing a name or renaming a
workspace is a migration, not routine cleanup. Do not remove the resource blocks
to bypass that protection. Keep state version recovery available and review any
removal, rename, or state operation explicitly.

The first managed run creates the project inventory HCP variables. If any
already exist, import them into `tfe_variable.project_workspace_names`,
`tfe_variable.project_workspace_organizations`, or
`tfe_variable.project_organization_names` before applying. A project
organization or workspace created outside this control plane also needs to be
imported into its corresponding resource address before apply. Configure
`project_organization_admin_emails` through the protected input workflow below
before planning any new organization. Its keys must cover every organization
being created.

### Plans on pull requests

`hcp_vcs_directory` in a project's entry connects its workspace to the project's
GitHub repository. HCP Terraform then plans each pull request into the default
branch that changes that directory, and plans again after the merge. That plan
waits for someone to confirm it in HCP: the control plane turns automatic apply off.
Without the field, a workspace stays as it is.

**Decide this first: a pull request's plan runs its code with the workspace's
credentials before anyone has reviewed it.** Terraform code can run programs while
it plans, and a run's token can read and overwrite the workspace's state. HCP gives
a workspace's plans and applies the same variables, and separate plan credentials
exist only for
[some providers](https://developer.hashicorp.com/terraform/cloud-docs/dynamic-provider-credentials).
So connect a repository only when everyone who can push to it is trusted with those
credentials. HCP never plans pull requests from forks.

Such code could also send the credentials out. Disconnecting doesn't undo that: after
a plan you don't trust, replace every credential the workspace holds.

The owner does this in order, in a terminal outside any agent session:

1. Finish every `terraform apply` of that repository that still runs from a terminal.
   HCP refuses one while the workspace is connected.
2. Authorize HCP's GitHub App, and install it for that repository only. Neither the
   provider nor the API can do this. In the workspace's **Settings > Version Control**,
   choose GitHub.com and complete GitHub's pages. If none asks which repositories, the
   app isn't installed yet: choose **Add another organization** in the account menu.
   Then leave without saving: a connection made there is undone by the next
   `pnpm hcp:projects apply`. See the [GitHub App guide](https://developer.hashicorp.com/terraform/cloud-docs/vcs/github-app#authorizing).
   The [stored provider token](#protected-provider-authentication) must be a user token
   of the person who authorized it. Organization and team tokens can't make the connection.
3. In the settings of `platform-bootstrap`, check that its remote state isn't shared
   with that workspace or the whole organization. Its state holds the stored provider
   token, and a plan that can read it can confirm runs.
4. Give the repository a `.terraformignore` at its root that keeps out everything but
   its Terraform. Once the workspace has a working directory, `terraform plan` in a
   terminal uploads the whole checkout, local `.env` files included.
5. Add the field to the project's entry in `projects.local.yml`:

   ```yaml
   hcp_vcs_directory: infrastructure
   ```

6. Run `pnpm hcp:projects plan`. It must change only that workspace, in place, and
   add or update `tfe_variable.project_workspace_vcs`. Then run `pnpm hcp:projects apply`.
7. Start the first run by hand in HCP, and check that it plans what you expect.

**To disconnect,** remove the field, then run `pnpm hcp:projects plan` and `apply`
again, not a setup wizard: the wizards refuse a plan that destroys anything. The plan
must change only that workspace, in place, and `tfe_variable.project_workspace_vcs[0]`:
destroyed if no other workspace is connected, otherwise updated. The workspace keeps
its state and variables. The merged configuration is the complete list of connections,
so running the command where the field is missing also disconnects: read the plan.

**If every plan fails with "no Github App Installation found",** the app was
uninstalled, the stored provider token belongs to someone who hasn't authorized it, or
the owner in the project's `remote` isn't written exactly as on GitHub, including upper
and lower case. While any workspace is connected, this stops every run of the command,
credential changes too. Fix the cause, or remove the field to get past it.

Checked 1 January 2027 against `hashicorp/tfe` 0.81.0: `tfe_workspace` covers the
connection, and `tfe_github_app_installation` finds the installation by the
repository owner's name.

### Protected provider authentication

CLI authentication and the remote provider credential are separate. A local
login can start a remote run while that run's workspace credential lacks
organization-creation permissions. Only user tokens can create organizations;
use a user token with access to every organization managed by this control plane.

For the first run or token rotation, the user exports `TFE_TOKEN` from protected
custody in their own shell. It is human-only under
[secret custody tiers](../../docs/adr/0019-secret-custody-tiers.md), so never
store it in `.env`. Run
`node --env-file=.env --import tsx scripts/hcp-projects.ts plan`, then run
`apply` after reviewing the plan. Onboarding places it in the private temporary
tfvars as the sensitive `tfe_provider_token` input. The remote provider uses
that input immediately, and `tfe_variable.provider_token[0]` persists it as a
sensitive Terraform workspace variable for later runs. Without a configured
input, the provider retains its environment/CLI authentication fallback and no
token variable resource is created.

After a successful apply, remove the local `TFE_TOKEN` override so subsequent
runs use the protected workspace input. A stale local token would supersede a
later rotation. The pre-existing remote `TFE_TOKEN` environment variable is
outside this resource's ownership; an explicit `tfe_provider_token` takes
precedence. Removing the protected input later is a credential migration:
`prevent_destroy` guards its resource.

The token exists in uploaded configuration and protected Terraform state as
well as the workspace variable. Restrict those surfaces to authorized
administrators, never print the token, and rotate it through protected inputs.
HCP masks sensitive variables, so Terraform cannot detect a value changed
outside Terraform. If `tfe_provider_token` already exists in HCP, import it
before applying, using the CLI import prerequisites below and locally supplied
`TF_VAR_tfe_provider_token` from protected custody:

```sh
terraform import 'tfe_variable.provider_token[0]' "$TF_VAR_tfe_organization/platform-bootstrap/$PROVIDER_TOKEN_VARIABLE_ID"
```

### Protected organization contacts

For the first run or a contact rotation, supply the complete contact map as JSON
in `TF_VAR_project_organization_admin_emails` through protected process inputs or
the ignored harness-root `.env`. Load it with `node --env-file=.env --import tsx
scripts/hcp-projects.ts plan` (and then `apply` after plan approval); ordinary
`pnpm hcp:projects` does not load `.env` automatically. Keep actual contact
values out of commands, tracked files, and public logs.

Onboarding validates the input without echoing it and includes it in the
mode-`0600` temporary tfvars uploaded to the protected remote run. Terraform
persists the map through `tfe_variable.project_organization_admin_emails` with
`sensitive = true` and `hcl = true`. A plan alone does not persist it. After a
successful apply, unset the local override or remove it from `.env`; later runs
omit that input and use the protected workspace value. Leaving an old local
override present would supersede later rotations.

Import an existing workspace variable before the first apply, using the local
credentials and complete input prerequisites below. Supply its ID through a
private shell variable:

```sh
terraform import tfe_variable.project_organization_admin_emails "$TF_VAR_tfe_organization/platform-bootstrap/$CONTACT_VARIABLE_ID"
```

`prevent_destroy` protects the variable. Its value also exists in the protected
remote state and uploaded run configuration; HCP's sensitive flag redacts it
from plan output and prevents later API reads of its value. The provider cannot
detect an out-of-band change to a sensitive value. Rotate through Terraform
with a new complete input map, and keep state and configuration access limited
to authorized administrators. Provider behavior is documented in the
[`tfe_variable` reference](https://registry.terraform.io/providers/hashicorp/tfe/0.81.0/docs/resources/variable).

### Protected project inputs

The control plane manages provider credentials and literal Terraform inputs for
registered project workspaces with `tfe_variable.project_input`. The complete
inventory is one JSON object. It holds tier 4 secrets
([ADR-0019](../../docs/adr/0019-secret-custody-tiers.md)), so keep it as the
notes of a Bitwarden secure note, never in `.env` or another file in the harness:

```json
{
  "example-infrastructure": {
    "environment": { "EXAMPLE_PROVIDER_TOKEN": "<from protected custody>" },
    "terraform": { "region": "example-region" }
  }
}
```

Workspace names must match the merged registered inventory. Variable names must
be identifiers and values must be strings. The two categories are `environment`
and `terraform`; omitted categories are empty. Each individual value is a literal
string (`hcl = false`) and sensitive, including private account metadata.
Arbitrary HCL expressions are outside this interface.

`scripts/hcp-inputs-note-wizard.sh` builds or updates the note and runs the
plan and apply. Run it yourself, outside any agent session. It reads which
inputs platform-bootstrap manages (names only, from Terraform state), asks for
each value with the note's current value as the default, offers new inputs,
refuses a map that leaves out a managed input, saves the note, and refuses to
apply a plan that destroys or replaces anything. It clears any `TFE_TOKEN` in
your shell. Its first stage can also replace the stored provider token, for when
it expired or a plan fails with `unauthorized`. It checks that the new user token
works and owns the `TF_VAR_tfe_organization` organization; the plan then checks
the other managed organizations. It passes the token to that run's plan and apply
only, on a file descriptor rather than in the environment. This follows [protected provider authentication](#protected-provider-authentication).

To do it by hand, edit the note in Bitwarden, then pipe it in yourself, in a
terminal outside any agent session. `--variables-file -` reads the map from standard input, so it
never lands on disk outside the run's temporary tfvars:

```sh
bw get notes "<note name>" | node --env-file=.env --import tsx scripts/hcp-projects.ts plan --variables-file -
```

Run `apply` the same way after reviewing the plan. `--variables-file` also
takes a path, and refuses to run when `TF_VAR_project_workspace_variables` is
set too. That variable still works for a protected process environment. Agents
never run these commands: the [secret guard](../../docs/agents/skills-and-plugins.md#claude-code-settings)
blocks `bw` and `hcp:projects` in Claude Code sessions. Runs that change no
project inputs omit the map, and Terraform keeps the persisted one.

The CLI validates the map without echoing it, escapes HCL template
markers in temporary input, and removes its mode-`0600` tfvars after the run.
Inspect existing variables and attached variable sets before applying; import
existing workspace variables instead of creating duplicates. Do not override
inherited provider credentials without reviewing their ownership and precedence.
An individual variable address is the JSON-encoded tuple
`[workspace, category, key]`, where category is `environment` or `terraform`:

```sh
terraform import 'tfe_variable.project_input["[\"example-infrastructure\",\"environment\",\"EXAMPLE_PROVIDER_TOKEN\"]"]' "$PROJECT_ORGANIZATION_NAME/$PROJECT_WORKSPACE_NAME/$PROJECT_VARIABLE_ID"
```

Use the local import prerequisites below, plus the complete protected project
input map, when adopting existing variables. If the bootstrap aggregate already
exists, import `tfe_variable.project_workspace_variables` with the bootstrap
organization/workspace/variable ID before applying.

After reviewing and applying the plan, Terraform persists the complete inventory
as the sensitive HCL variable `project_workspace_variables` in `platform-bootstrap`.
Template markers are escaped in this persisted aggregate as well. If you
supplied the map through `TF_VAR_project_workspace_variables`, unset it after
successful persistence so subsequent runs use that protected input. For
rotations, supply a new complete map including unchanged inputs for
all managed workspaces. Omitting an existing managed input is blocked by
`prevent_destroy`; to remove one on purpose, follow
[Retiring project inputs](#retiring-project-inputs). Changing a variable's
category or key also changes its address, so it is a retirement plus a new input.

Values exist in encrypted remote state and uploaded run configuration, as well as
the destination workspace. Sensitive flags redact values from routine output;
they do not eliminate those stored copies. Restrict bootstrap state and run
access accordingly. The provider cannot detect out-of-band edits to sensitive
values; rotate through Terraform. Keep application inputs out of public project
configuration and issues. This step configures execution inputs only; it does
not provision application resources or release an application.

### Retiring project inputs

Retire a managed input when the project's Terraform root no longer reads it,
for example after the project drops a provider, or when the root reads it as
optional and it should fall back to its default, such as household-finance's
`tailnet_site_url`. Every other managed input
keeps `prevent_destroy`, and an omission that is not listed still fails the plan.

Supply two inputs for the run, in your own terminal:

- The new complete project inputs map, without the retired inputs: edit the
  Bitwarden note and pipe it with `--variables-file -`, as in
  [Protected project inputs](#protected-project-inputs). The command refuses a
  retirement without it.
- `HCP_RETIRE_PROJECT_INPUTS`: a JSON array of `[workspace, category, key]`
  entries naming exactly the inputs to retire, where category is `environment`
  or `terraform`. It holds names only, never values.

```sh
export HCP_RETIRE_PROJECT_INPUTS='[["example-infrastructure","environment","EXAMPLE_PROVIDER_TOKEN"]]'
bw get notes "<note name>" | node --env-file=.env --import tsx scripts/hcp-projects.ts plan --variables-file -
```

Before Terraform plans, the command refuses an entry that is malformed, listed
twice, names an unregistered workspace, or is still in the new map. After
`terraform init` it reads `terraform state list` and refuses an entry with no
managed `tfe_variable.project_input` instance. It then prints the inputs the
run retires. Review that list and the plan: each listed input appears once as
`tfe_variable.retired_project_input[...]` to be destroyed, moved from its
`project_input` address, and nothing else is destroyed. Run `apply` with the
same inputs, then unset `HCP_RETIRE_PROJECT_INPUTS`.
Destroying a variable deletes it from the project workspace and the value
cannot be recovered from HCP, so keep the source credential in protected
custody until the provider account is retired as well.

How it works: [lifecycle arguments](https://developer.hashicorp.com/terraform/language/meta-arguments/lifecycle)
such as `prevent_destroy` accept only literal values, and a
[`removed` block](https://developer.hashicorp.com/terraform/language/block/removed)
names a whole resource: Terraform 1.16 rejects an instance key there with
"Resource instance keys not allowed". The command instead writes a temporary, ignored
`onboarding-retire.tf` with one instance-level
[`moved` block](https://developer.hashicorp.com/terraform/language/block/moved) per
entry, from `tfe_variable.project_input[...]` to the undeclared
`tfe_variable.retired_project_input[...]`. Terraform plans to destroy an object
moved to an address that is not in configuration, and that address has no
`prevent_destroy`. Terraform also refuses a move whose source is still declared
("Moved object still exists"), and ignores one whose source is absent from
state, which is why the command checks state first. The file is uploaded with
the run, like the temporary tfvars, and removed afterward. Never declare a
`retired_project_input` resource. If an interrupted run leaves the file behind,
every later run refuses to start, with or without a retire list, until you
inspect and remove it. The rejected alternatives were a
second, unprotected resource for retirable inputs (it would need a static
`moved` block per input and leave those inputs unguarded meanwhile) and
`terraform state mv` (it changes state before any reviewed plan).

### CLI import prerequisites

CLI import runs the provider locally, even with remote state. Supply a local
`TFE_TOKEN` user token from protected custody, with the same cross-organization
permissions described above. Workspace environment variables are not available
to this local provider process.

Before importing, load the complete intended inventory into local environment
variables `TF_VAR_project_workspace_names`,
`TF_VAR_project_workspace_organizations`, and
`TF_VAR_project_organization_names`, using JSON values derived from the same
merged project configuration used by onboarding. Load
`TF_VAR_project_organization_admin_emails` from protected custody as a JSON map,
and retain `TF_VAR_tfe_organization` for the existing control-plane organization.
Remote workspace variables alone do not supply these local import inputs.
Keep values inside the process environment; never print them or paste them into
shell command arguments, tracked files, or public logs. Unset the temporary
inventory, contact, and token variables when adoption is complete.

Initialize the remote backend as described under State and credentials. Keep
these local inputs present for each `terraform state list` and `terraform import`
command below. The onboarding CLI removes its temporary tfvars after each run,
so invoking it beforehand does not leave import inputs behind. An omitted
inventory leaves the default project resource maps empty and cannot import a
project instance.

For an existing project organization, inspect state before adoption. Import it
before planning so Terraform does not attempt to recreate it:

```sh
terraform import "tfe_organization.project[\"$PROJECT_ORGANIZATION_NAME\"]" "$PROJECT_ORGANIZATION_NAME"
```

For an existing project workspace, inspect state before adoption. Import both
its workspace and settings into the selected map key before planning. Set the
organization slug in a private shell variable for dedicated organizations; for
a workspace in the shared organization, set it from
`TF_VAR_tfe_organization`. Do not paste resolved identities into issues or
logs:

```sh
terraform import "tfe_workspace.project[\"$PROJECT_WORKSPACE_NAME\"]" "$PROJECT_ORGANIZATION_NAME/$PROJECT_WORKSPACE_NAME"
terraform import "tfe_workspace_settings.project[\"$PROJECT_WORKSPACE_NAME\"]" "$PROJECT_ORGANIZATION_NAME/$PROJECT_WORKSPACE_NAME"
```

New workspaces use remote execution. Configure provider credentials through the
[protected project inputs](#protected-project-inputs) workflow. Application
resources belong to the owning repository's Terraform root, not this control
plane. Existing resource adoption must not replace or destroy a workspace.

Validate the control-plane configuration without backend initialization or live
writes:

```sh
terraform init -backend=false -input=false
terraform fmt -check -recursive
terraform validate
terraform test
```

Mock-provider tests require Terraform 1.7 or newer. The resource configuration
retains its existing Terraform 1.6 minimum.

Mock plans prove empty-default behavior, repository isolation, remote execution,
and rejection of harness/bootstrap collisions and invalid names.
`src/__tests__/hcp-input-retirement.terraform.test.ts` copies this root,
applies mock project inputs, and plans with generated retirement moves. It
proves that only listed inputs are destroyed, that an unlisted omission still
fails, and that a still-supplied input cannot be retired. It needs a local
Terraform with registry access and skips when Terraform is absent. Live planning
still requires the existing remote backend and control-plane credentials.
Both project workspaces and organizations have `prevent_destroy`. Terraform's
[`expect_failures` test support](https://developer.hashicorp.com/terraform/language/tests)
matches custom-condition failures, while this lifecycle guard emits a core
diagnostic. A mock apply followed by a plan that removed the project inventory
produced Terraform's `Instance cannot be destroyed` error; the Terraform test
runner cannot treat that core diagnostic as an expected failure.
