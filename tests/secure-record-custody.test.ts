import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setupCustody } from "../src/custody-setup.js";
import { custodyStoreOn, InMemoryVault, type CustodyStore } from "../src/custody-store.js";
import { backupProjectConfig, projectConfigRecordId, restoreProjectConfig } from "../src/project-config-sync.js";
import { listCustodyRecords, migrateCustodyRecord, readCustodyRecord, rotateCustodyRecord, writeCustodyRecord } from "../src/secure-record-custody.js";
import { secureRecordPath } from "../src/secure-records.js";

const harness = { type: "harness" as const };
const record = "---\naccess:\n  harness: true\n---\nrecord body\n";

let directory: string;
let root: string;
let store: CustodyStore;
let recipients: string[];
const savedEnvironment = { ...process.env };

beforeEach(async () => {
  delete process.env.HARNESS_SECURE_AGE_IDENTITY;
  directory = await mkdtemp(join(tmpdir(), "harness-custody-ops-"));
  root = join(directory, "records");
  store = custodyStoreOn(new InMemoryVault());
  const custody = await setupCustody(store);
  recipients = [custody.primary.recipient, custody.recovery.recipient];
});

afterEach(async () => {
  process.env = { ...savedEnvironment };
  await rm(directory, { recursive: true, force: true });
});

describe("secure records through the custody store", () => {
  it("writes to the store and reads back without the local mirror", async () => {
    const input = join(directory, "input.md");
    await writeFile(input, record);
    await writeCustodyRecord(store, root, "coverage", input, recipients);
    await rm(secureRecordPath(root, "coverage"));
    await expect(store.listRecords()).resolves.toEqual(["coverage"]);
    await expect(readCustodyRecord(store, root, "coverage", harness)).resolves.toBe(record);
    await expect(listCustodyRecords(store, root, harness)).resolves.toEqual(["coverage.md.age"]);
  });

  it("migrates a plaintext source, verifies both identities and removes the source", async () => {
    const input = join(directory, "plaintext.md");
    await writeFile(input, record);
    await migrateCustodyRecord(store, root, "coverage", input);
    await expect(stat(input)).rejects.toThrow();
    expect(await store.getRecord("coverage")).toEqual(await readFile(secureRecordPath(root, "coverage")));
  });

  it("keeps the plaintext when configured recipients miss a custody identity", async () => {
    const input = join(directory, "plaintext.md");
    await writeFile(input, record);
    await expect(migrateCustodyRecord(store, root, "coverage", input, [recipients[0]!, "age1other"])).rejects.toThrow("do not match");
    await expect(readFile(input, "utf8")).resolves.toBe(record);
  });

  it("rotates the record and both custody notes", async () => {
    const input = join(directory, "input.md");
    await writeFile(input, record);
    await writeCustodyRecord(store, root, "coverage", input, recipients);
    const before = await store.getIdentity("primary");
    await rotateCustodyRecord(store, root, "coverage");
    const after = await store.getIdentity("primary");
    expect(after?.recipient).not.toBe(before?.recipient);
    expect(await store.getRecord("coverage")).toEqual(await readFile(secureRecordPath(root, "coverage")));
    await rm(secureRecordPath(root, "coverage"));
    await expect(readCustodyRecord(store, root, "coverage", harness)).resolves.toBe(record);
  });
});

describe("configuration backup through the custody store", () => {
  const publicConfigPath = resolve(import.meta.dirname, "../projects.yml");

  it("backs up and restores the local configuration", async () => {
    process.env.HARNESS_SECURE_AGE_RECIPIENTS = recipients.join(",");
    const localConfigPath = join(directory, "projects.local.yml");
    const config = "provider_accounts: {}\n";
    await writeFile(localConfigPath, config);
    await backupProjectConfig(store, publicConfigPath, localConfigPath, false);
    await expect(backupProjectConfig(store, publicConfigPath, localConfigPath, false)).rejects.toThrow("already exists");
    await expect(store.listRecords()).resolves.toEqual([projectConfigRecordId]);

    await expect(restoreProjectConfig(store, publicConfigPath, localConfigPath, false)).rejects.toThrow("pass --replace");
    await rm(localConfigPath);
    await restoreProjectConfig(store, publicConfigPath, localConfigPath, false);
    await expect(readFile(localConfigPath, "utf8")).resolves.toBe(config);
  });

  it("reports a missing backup", async () => {
    await expect(restoreProjectConfig(store, publicConfigPath, join(directory, "projects.local.yml"), false)).rejects.toThrow("backup not found");
  });
});
