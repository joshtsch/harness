import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CustodyStore } from "./custody-store.js";
import { withTemporaryIdentity } from "./identity-files.js";
import { loadProjectsConfig } from "./project-config.js";
import { requireIdentity } from "./secure-record-custody.js";
import { decryptSecureRecord, encryptSecureRecord, parseSecureRecord, recipientFromEnvironment, secureRecordPath } from "./secure-records.js";

export const projectConfigRecordId = "projects-config";

export function projectConfigRecordSource(config: string): string {
  if (!config.trim()) throw new Error("local project configuration is empty");
  return `---\naccess:\n  harness: true\n---\n${config}`;
}

export function projectConfigFromRecord(source: string): string {
  const body = parseSecureRecord(source).body;
  if (!body.trim()) throw new Error("stored project configuration is empty");
  return body;
}

/** Validates the local configuration and stores it as the encrypted configuration backup. */
export async function backupProjectConfig(store: CustodyStore, publicConfigPath: string, localConfigPath: string, replace: boolean): Promise<void> {
  const config = await readFile(localConfigPath, "utf8");
  await loadProjectsConfig(publicConfigPath, { localConfigPath });
  const staging = await mkdtemp(join(tmpdir(), "harness-project-config-"));
  const sourcePath = join(staging, "projects.local.yml.md");
  try {
    await writeFile(sourcePath, projectConfigRecordSource(config), { mode: 0o600 });
    await encryptSecureRecord(staging, projectConfigRecordId, sourcePath, recipientFromEnvironment());
    const ciphertext = await readFile(secureRecordPath(staging, projectConfigRecordId));
    // A store without custody notes is not migrated yet; a backup there would block the copy from Bitwarden.
    await requireIdentity(store, "primary");
    await store.putRecord(projectConfigRecordId, ciphertext, { replace });
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

/** Restores the configuration backup after validating it; an existing local file is overwritten only with replace. */
export async function restoreProjectConfig(store: CustodyStore, publicConfigPath: string, localConfigPath: string, replace: boolean): Promise<void> {
  if (!replace) {
    try {
      await stat(localConfigPath);
      throw new Error("projects.local.yml exists; pass --replace to overwrite it");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  const ciphertext = await store.getRecord(projectConfigRecordId);
  if (!ciphertext) throw new Error(`project configuration backup not found: ${projectConfigRecordId}`);
  const staging = await mkdtemp(join(tmpdir(), "harness-project-config-"));
  try {
    await writeFile(secureRecordPath(staging, projectConfigRecordId), ciphertext, { mode: 0o600 });
    await withTemporaryIdentity(await requireIdentity(store, "primary"), async (identityPath) => {
      const source = await decryptSecureRecord(staging, projectConfigRecordId, identityPath, { type: "harness" }, true);
      const config = projectConfigFromRecord(source);
      const restoredPath = join(staging, "projects.local.yml");
      await writeFile(restoredPath, config, { mode: 0o600 });
      await loadProjectsConfig(publicConfigPath, { localConfigPath: restoredPath });
      await writeFile(localConfigPath, config, { mode: 0o600 });
    });
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
