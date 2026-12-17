import { OnePasswordVault } from "./custody-store-1password.js";
import { BitwardenVault } from "./custody-store-bitwarden.js";
import { custodyNoteNames, type CustodyIdentity, type EncryptionIdentityRole, parseCustodyIdentity, serializeCustodyIdentity } from "./key-custody.js";

/** Custody notes, secure records and the configuration backup behind one provider-neutral interface (ADR-0021). */
export interface CustodyStore {
  getIdentity(role: EncryptionIdentityRole): Promise<CustodyIdentity | undefined>;
  putIdentity(identity: CustodyIdentity, options?: WriteOptions): Promise<void>;
  getRecord(recordId: string): Promise<Buffer | undefined>;
  putRecord(recordId: string, ciphertext: Buffer, options?: WriteOptions): Promise<void>;
  listRecords(): Promise<string[]>;
}

export type WriteOptions = { replace?: boolean };

/**
 * One adapter per key-custody provider: named secure notes in that provider's vault.
 * Each adapter authenticates itself on first use. `find` returns undefined for a missing
 * note and throws, naming the note without its contents, on a duplicate or malformed item.
 */
export interface CustodyVault {
  find(name: string): Promise<string | undefined>;
  create(name: string, notes: string): Promise<void>;
  /** Overwrites the note, creating it when missing. */
  replace(name: string, notes: string): Promise<void>;
  /** Names of the notes starting with prefix. */
  names(prefix: string): Promise<string[]>;
}

export const custodyProviders = ["1password", "bitwarden"] as const;
export type CustodyProvider = (typeof custodyProviders)[number];

export const secureRecordItemPrefix = "Harness Secure Record: ";

export function secureRecordItemName(recordId: string): string {
  return `${secureRecordItemPrefix}${recordId}`;
}

/** Opens the store for HARNESS_CUSTODY_PROVIDER, default 1password. Nothing authenticates until first use. */
export function openCustodyStore(provider = process.env.HARNESS_CUSTODY_PROVIDER || "1password"): CustodyStore {
  if (provider === "1password") return custodyStoreOn(new OnePasswordVault());
  if (provider === "bitwarden") return custodyStoreOn(new BitwardenVault());
  throw new Error(`unknown HARNESS_CUSTODY_PROVIDER: ${provider}; expected one of ${custodyProviders.join(", ")}`);
}

/** Names the migration and the Bitwarden override, for an owner whose notes have not moved to 1Password yet (#348 removes the override). */
export function custodyNoteMissing(role: EncryptionIdentityRole): Error {
  return new Error(`${role} custody note not found; if your custody notes are still in Bitwarden, run pnpm secure:migrate-1password (or set HARNESS_CUSTODY_PROVIDER=bitwarden until you do); on a new installation, run pnpm secure:custody -- setup`);
}

export function custodyStoreOn(vault: CustodyVault): CustodyStore {
  async function write(name: string, notes: string, options: WriteOptions | undefined, label: string): Promise<void> {
    if (options?.replace) return vault.replace(name, notes);
    if (await vault.find(name) !== undefined) throw new Error(`${label} already exists; pass replace to overwrite it`);
    await vault.create(name, notes);
  }
  return {
    async getIdentity(role) {
      const notes = await vault.find(custodyNoteNames[role]);
      return notes === undefined ? undefined : parseCustodyIdentity(notes, role);
    },
    async putIdentity(identity, options) {
      await write(custodyNoteNames[identity.role], serializeCustodyIdentity(identity), options, `${identity.role} custody note`);
    },
    async getRecord(recordId) {
      const notes = await vault.find(secureRecordItemName(recordId));
      return notes === undefined ? undefined : parseRecordNotes(notes, recordId);
    },
    async putRecord(recordId, ciphertext, options) {
      const notes = JSON.stringify({ format_version: 1, record_id: recordId, ciphertext_base64: ciphertext.toString("base64") });
      await write(secureRecordItemName(recordId), notes, options, `secure record ${recordId}`);
    },
    async listRecords() {
      return (await vault.names(secureRecordItemPrefix))
        .filter((name) => name.startsWith(secureRecordItemPrefix))
        .map((name) => name.slice(secureRecordItemPrefix.length))
        .filter((recordId) => /^[a-z0-9][a-z0-9-]*$/.test(recordId))
        .sort();
    },
  };
}

function parseRecordNotes(notes: string, recordId: string): Buffer {
  let payload: unknown;
  try { payload = JSON.parse(notes); } catch { throw new Error(`invalid secure record ${recordId}`); }
  const value = payload as { format_version?: unknown; record_id?: unknown; ciphertext_base64?: unknown } | null;
  if (!value || typeof value !== "object" || value.format_version !== 1 || value.record_id !== recordId || typeof value.ciphertext_base64 !== "string") {
    throw new Error(`invalid secure record ${recordId}`);
  }
  return Buffer.from(value.ciphertext_base64, "base64");
}

/** In-memory adapter for tests; seed items may repeat a name to model a duplicate. */
export class InMemoryVault implements CustodyVault {
  readonly items: Array<{ name: string; notes: string }>;

  constructor(items: Array<{ name: string; notes: string }> = []) {
    this.items = [...items];
  }

  async find(name: string): Promise<string | undefined> {
    const matches = this.items.filter((item) => item.name === name);
    if (matches.length > 1) throw new Error(`duplicate custody item: ${name}`);
    return matches[0]?.notes;
  }

  async create(name: string, notes: string): Promise<void> {
    this.items.push({ name, notes });
  }

  async replace(name: string, notes: string): Promise<void> {
    await this.find(name); // throws on a duplicate, as a real vault would
    const existing = this.items.find((item) => item.name === name);
    if (existing) existing.notes = notes;
    else this.items.push({ name, notes });
  }

  async names(prefix: string): Promise<string[]> {
    return this.items.map((item) => item.name).filter((name) => name.startsWith(prefix));
  }
}
