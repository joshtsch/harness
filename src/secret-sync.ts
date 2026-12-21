import { spawn } from "node:child_process";
import { delimiter, join } from "node:path";
import { custodyVault, runOnePassword } from "./custody-store-1password.js";
import type { SecretSyncTargets } from "./project-config.js";

// Copies resolved run-time variables to a hosting platform (ADR-0021, hosted copies).
// Values reach platform CLIs only on stdin and HCP Terraform only in request bodies; never argv, files or output.

export const syncTargets = ["workers", "vercel", "hcp", "github"] as const;
export type SyncTarget = (typeof syncTargets)[number];

export function isSyncTarget(value: string): value is SyncTarget {
  return (syncTargets as readonly string[]).includes(value);
}

/** Item holding the owner's HCP Terraform user token (tier 4), in the Private vault, which no service account can read. */
export const hcpTokenItem = "HCP Terraform";
export const hcpTokenReference = `op://${custodyVault}/${hcpTokenItem}/credential`;

/** Carries the 1Password token from the owner read to the resolved sync process. */
export const hcpSyncTokenEnv = "HARNESS_HCP_SYNC_TOKEN";

/** Keep owner settings, the token handoff and the Terraform token name out of workload copies. */
export const hcpSettings = ["TFE_TOKEN", "TFE_ADDRESS", "TF_VAR_tfe_organization", hcpSyncTokenEnv];

export interface HcpWorkspace {
  organization: string;
  workspace: string;
}

/** One line naming where the values go, for dry runs and progress output. */
export function describeTarget(target: SyncTarget, targets: SecretSyncTargets, hcp?: HcpWorkspace): string {
  switch (target) {
    case "workers": {
      const { worker, env } = targets.workers ?? {};
      return `Cloudflare Worker secrets (${worker ? `worker ${worker}` : "worker from the checkout's Wrangler config"}${env ? `, env ${env}` : ""})`;
    }
    case "vercel":
      return `Vercel ${targets.vercel?.environment} environment variables`;
    case "hcp":
      return `HCP Terraform workspace ${hcp?.organization}/${hcp?.workspace} (sensitive env variables)`;
    case "github":
      return `GitHub Actions secrets in ${targets.github?.repo}${targets.github?.environment ? `, environment ${targets.github.environment}` : ""}`;
  }
}

export interface PushOptions {
  target: SyncTarget;
  targets: SecretSyncTargets;
  values: Record<string, string>;
  cwd: string;
  env: NodeJS.ProcessEnv;
  hcp?: HcpWorkspace;
}

export async function pushSecrets({ target, targets, values, cwd, env, hcp }: PushOptions): Promise<void> {
  // A synced name such as GH_TOKEN or VERCEL_TOKEN must not change how the platform CLI signs in.
  const cliEnv = Object.fromEntries(Object.entries(env).filter(([name]) => !Object.hasOwn(values, name)));
  const names = Object.keys(values);
  switch (target) {
    case "workers": {
      const { worker, env: workerEnv } = targets.workers ?? {};
      const args = ["secret", "bulk", ...(worker ? ["--name", worker] : []), ...(workerEnv ? ["--env", workerEnv] : [])];
      // Wrangler is usually a project dependency rather than a global install; only it gets the checkout's bin first.
      const wranglerEnv = { ...cliEnv, PATH: [join(cwd, "node_modules", ".bin"), cliEnv.PATH].filter(Boolean).join(delimiter) };
      await runWithStdin("wrangler", args, JSON.stringify(values), cwd, wranglerEnv);
      return;
    }
    case "vercel":
      for (const name of names) await runWithStdin("vercel", ["env", "add", name, targets.vercel!.environment, "--force", "--yes"], values[name]!, cwd, cliEnv);
      return;
    case "github": {
      const { repo, environment } = targets.github!;
      for (const name of names) await runWithStdin("gh", ["secret", "set", name, "--repo", repo, ...(environment ? ["--env", environment] : [])], values[name]!, cwd, cliEnv);
      return;
    }
    case "hcp":
      await upsertHcpVariables(values, hcp!, cliEnv);
      return;
  }
}

function runWithStdin(command: string, args: string[], input: string, cwd: string, env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env, stdio: ["pipe", "inherit", "inherit"] });
    child.once("error", (error: NodeJS.ErrnoException) => reject(new Error(error.code === "ENOENT" ? `${command} is not installed or not on PATH.` : `${command} failed to start: ${error.message}`)));
    child.once("exit", (status) => (status === 0 ? resolve() : reject(new Error(`${command} ${args.slice(0, 3).join(" ")} exited with status ${status ?? "unknown"}.`))));
    // A CLI that exits before reading stdin reports through its exit status.
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

interface HcpVariable {
  id: string;
  attributes: { key: string; category: string };
}

async function upsertHcpVariables(values: Record<string, string>, { organization, workspace }: HcpWorkspace, env: NodeJS.ProcessEnv): Promise<void> {
  const credential = env[hcpSyncTokenEnv];
  if (!credential) throw new Error("Missing the 1Password token for the resolved HCP run. Start secrets:sync without --resolved.");
  const base = `${(env.TFE_ADDRESS ?? "https://app.terraform.io").replace(/\/+$/, "")}/api/v2`;
  const api = async (path: string, method = "GET", body?: unknown) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${credential}`, "content-type": "application/vnd.api+json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    // Status only: response bodies can echo variable values.
    if (!response.ok) throw new Error(`HCP Terraform ${method} ${path} returned ${response.status}.`);
    return (await response.json()) as { data: unknown };
  };
  const found = (await api(`/organizations/${encodeURIComponent(organization)}/workspaces/${encodeURIComponent(workspace)}`)).data as { id: string };
  const existing = (await api(`/workspaces/${found.id}/vars`)).data as HcpVariable[];
  for (const [key, value] of Object.entries(values)) {
    const attributes = { key, value, category: "env", sensitive: true };
    const match = existing.find((variable) => variable.attributes.key === key && variable.attributes.category === "env");
    if (match) await api(`/workspaces/${found.id}/vars/${match.id}`, "PATCH", { data: { type: "vars", id: match.id, attributes } });
    else await api(`/workspaces/${found.id}/vars`, "POST", { data: { type: "vars", attributes } });
  }
}

/**
 * Reads the token as the owner (desktop app unlock, OP_ACCOUNT kept). Call it before `op run`, which strips every OP_ variable;
 * the token then reaches the resolved run only in its environment, never argv, files or output.
 */
export async function readOwnerHcpToken(): Promise<string> {
  let credential;
  try {
    credential = (await runOnePassword(["read", hcpTokenReference])).trim();
  } catch (error) {
    throw new Error(`${error instanceof Error ? error.message : String(error)}\nSave your HCP Terraform user token in your ${custodyVault} vault as an API Credential titled "${hcpTokenItem}", with the field "credential".`);
  }
  if (credential === "" || /\s/.test(credential)) throw new Error(`${hcpTokenReference} must hold exactly one token.`);
  return credential;
}
