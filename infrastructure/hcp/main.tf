resource "tfe_workspace" "harness" {
  name         = var.harness_workspace_name
  organization = var.tfe_organization
  description  = "Remote state and Terraform runs for joshtsch/harness."

  lifecycle {
    prevent_destroy = true
  }
}

resource "tfe_workspace_settings" "harness" {
  workspace_id   = tfe_workspace.harness.id
  execution_mode = "remote"
}

resource "tfe_workspace" "project" {
  for_each     = var.project_workspace_names
  name         = each.value
  organization = lookup(var.project_workspace_organizations, each.key, var.tfe_organization)
  description  = "Repository infrastructure state managed by the shared control plane."
  depends_on   = [tfe_organization.project]

  # Without a connection these are the values the workspace already has, so it plans no change.
  auto_apply          = contains(keys(var.project_workspace_vcs), each.key) ? false : null
  speculative_enabled = true
  # Only changes in the working directory start a run.
  file_triggers_enabled = true
  working_directory     = try(var.project_workspace_vcs[each.key].working_directory, "")

  dynamic "vcs_repo" {
    for_each = [for workspace, vcs in var.project_workspace_vcs : vcs if workspace == each.key]
    content {
      identifier                 = vcs_repo.value.identifier
      branch                     = vcs_repo.value.branch
      github_app_installation_id = data.tfe_github_app_installation.project[split("/", vcs_repo.value.identifier)[0]].id
    }
  }

  lifecycle {
    prevent_destroy = true
    precondition {
      condition     = each.value != var.harness_workspace_name && each.value != "platform-bootstrap"
      error_message = "Project workspaces cannot reuse the harness or control-plane workspace."
    }
  }
}

# HCP's GitHub App, which the owner of each connected repository installs in a browser.
data "tfe_github_app_installation" "project" {
  for_each = toset([for vcs in values(var.project_workspace_vcs) : split("/", vcs.identifier)[0]])
  name     = each.value
}

resource "tfe_organization" "project" {
  for_each = var.project_organization_names
  name     = each.value
  email    = var.project_organization_admin_emails[each.key]

  lifecycle {
    prevent_destroy = true
  }
}

resource "tfe_workspace_settings" "project" {
  for_each       = var.project_workspace_names
  workspace_id   = tfe_workspace.project[each.key].id
  execution_mode = "remote"
}

data "tfe_workspace" "platform_bootstrap" {
  name         = "platform-bootstrap"
  organization = var.tfe_organization

  # Cross-input checks use preconditions to support Terraform 1.6.
  lifecycle {
    precondition {
      condition     = alltrue([for workspace in keys(var.project_workspace_variables) : contains(var.project_workspace_names, workspace)])
      error_message = "Protected project inputs must reference registered project workspaces."
    }
    precondition {
      condition     = alltrue([for workspace, organization in var.project_workspace_organizations : contains(var.project_workspace_names, workspace) && contains(var.project_organization_names, organization)])
      error_message = "Dedicated organization mappings must reference configured project workspaces and managed project organizations."
    }
    precondition {
      condition     = alltrue([for workspace in keys(var.project_workspace_vcs) : contains(var.project_workspace_names, workspace)])
      error_message = "GitHub connections must reference registered project workspaces."
    }
    precondition {
      condition     = !contains(var.project_organization_names, var.tfe_organization)
      error_message = "Project organizations must be distinct from the existing control-plane organization."
    }
  }
}

# Persist run-specific onboarding input for later remote plans.
resource "tfe_variable" "project_workspace_names" {
  workspace_id = data.tfe_workspace.platform_bootstrap.id
  key          = "project_workspace_names"
  value        = jsonencode(sort(tolist(var.project_workspace_names)))
  category     = "terraform"
  hcl          = true
  description  = "HCP workspaces for registered Terraform projects. Managed by project onboarding."

  lifecycle {
    prevent_destroy = true
  }
}

resource "tfe_variable" "project_workspace_organizations" {
  workspace_id = data.tfe_workspace.platform_bootstrap.id
  key          = "project_workspace_organizations"
  value        = jsonencode(var.project_workspace_organizations)
  category     = "terraform"
  hcl          = true
  description  = "Project workspace to dedicated HCP organization mapping. Managed by project onboarding."
}

# Exists only while a workspace is connected, so an installation without connections plans no change.
resource "tfe_variable" "project_workspace_vcs" {
  count        = length(var.project_workspace_vcs) > 0 ? 1 : 0
  workspace_id = data.tfe_workspace.platform_bootstrap.id
  key          = "project_workspace_vcs"
  value        = jsonencode(var.project_workspace_vcs)
  category     = "terraform"
  hcl          = true
  description  = "Project workspaces connected to their GitHub repository. Managed by project onboarding."
}

resource "tfe_variable" "project_organization_names" {
  workspace_id = data.tfe_workspace.platform_bootstrap.id
  key          = "project_organization_names"
  value        = jsonencode(sort(tolist(var.project_organization_names)))
  category     = "terraform"
  hcl          = true
  description  = "HCP organizations managed for registered projects. Managed by project onboarding."
}

resource "tfe_variable" "project_organization_admin_emails" {
  workspace_id = data.tfe_workspace.platform_bootstrap.id
  key          = "project_organization_admin_emails"
  value        = jsonencode(var.project_organization_admin_emails)
  category     = "terraform"
  hcl          = true
  sensitive    = true
  description  = "Protected organization contacts managed by project onboarding."

  lifecycle {
    prevent_destroy = true
  }
}

resource "tfe_variable" "provider_token" {
  # Only the presence flag is public; the token remains sensitive.
  count        = nonsensitive(var.tfe_provider_token != null) ? 1 : 0
  workspace_id = data.tfe_workspace.platform_bootstrap.id
  key          = "tfe_provider_token"
  value        = var.tfe_provider_token
  category     = "terraform"
  sensitive    = true
  description  = "Protected user credential for cross-organization control-plane operations."

  lifecycle {
    prevent_destroy = true
  }
}
