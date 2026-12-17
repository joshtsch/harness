import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BitwardenVault, resolveBitwardenSession, saveBitwardenSession, type BitwardenRunner } from "../src/custody-store-bitwarden.js";
import { custodyStoreOn, secureRecordItemName } from "../src/custody-store.js";

const primary = { role: "primary" as const, recipient: "age1", identity: "secret" };

function storeWith(run: BitwardenRunner) {
  return custodyStoreOn(new BitwardenVault(run, async () => "session"));
}

describe("Bitwarden adapter", () => {
  it("does not pass custody JSON or the session as a process argument", async () => {
    const calls: Array<{ args: string[]; input?: string; session?: string }> = [];
    const store = storeWith(async (args, input, session) => {
      calls.push({ args, input, session });
      if (args[0] === "get") throw new Error("Bitwarden operation failed: Not found.");
      return "";
    });
    await store.putIdentity(primary);
    expect(calls.at(-1)?.args).toEqual(["create", "item"]);
    expect(calls.at(-1)?.args).not.toContain("session");
    expect(calls.at(-1)?.input).toContain("secret");
    expect(calls.at(-1)?.session).toBe("session");
  });

  it("retrieves the exact item and parses only its notes", async () => {
    const store = storeWith(async (args) => {
      expect(args).toEqual(["get", "item", "Harness Primary Encryption Identity"]);
      return JSON.stringify({ id: "item-id", notes: JSON.stringify({ format_version: 1, role: "primary", recipient: "age1", identity: "secret" }) });
    });
    await expect(store.getIdentity("primary")).resolves.toMatchObject({ role: "primary", recipient: "age1" });
  });

  it("uses the exact Bitwarden item id when replacing a note", async () => {
    const calls: string[][] = [];
    const store = storeWith(async (args) => {
      calls.push(args);
      if (args[0] === "get") return JSON.stringify({ id: "exact-item-id", notes: "" });
      return "";
    });
    await store.putIdentity({ ...primary, role: "recovery" }, { replace: true });
    expect(calls.at(-1)).toEqual(["edit", "item", "exact-item-id"]);
  });

  it("stores record ciphertext in a named secure note", async () => {
    let created: string | undefined;
    const store = storeWith(async (args, input) => {
      if (args[0] === "get") throw new Error("Bitwarden operation failed: Not found.");
      created = input;
      return "";
    });
    await store.putRecord("coverage", Buffer.from("ciphertext"));
    expect(JSON.parse(created!)).toMatchObject({ type: 2, name: secureRecordItemName("coverage"), secureNote: { type: 0 } });
    expect(JSON.parse(JSON.parse(created!).notes).ciphertext_base64).toBe(Buffer.from("ciphertext").toString("base64"));
  });

  it("lists records with a prefix search", async () => {
    const store = storeWith(async (args) => {
      expect(args).toEqual(["list", "items", "--search", "Harness Secure Record: "]);
      return JSON.stringify([{ name: "Harness Secure Record: coverage" }, { name: "Personal note" }]);
    });
    await expect(store.listRecords()).resolves.toEqual(["coverage"]);
  });

  it("propagates CLI failures other than not-found", async () => {
    const store = storeWith(async () => { throw new Error("Bitwarden CLI is required for key custody"); });
    await expect(store.getIdentity("primary")).rejects.toThrow("Bitwarden CLI is required");
  });

  it("resolves the session once per process, on first use", async () => {
    let resolved = 0;
    const vault = new BitwardenVault(async () => { throw new Error("Not found."); }, async () => { resolved += 1; return "session"; });
    expect(resolved).toBe(0);
    const store = custodyStoreOn(vault);
    await store.getIdentity("primary");
    await store.getRecord("coverage");
    expect(resolved).toBe(1);
  });
});

describe("Bitwarden sessions", () => {
  it("uses an explicitly supplied session without spawning unlock", async () => {
    const previous = process.env.HARNESS_BITWARDEN_SESSION;
    process.env.HARNESS_BITWARDEN_SESSION = "session-only-in-memory";
    try {
      await expect(resolveBitwardenSession()).resolves.toBe("session-only-in-memory");
    } finally {
      if (previous === undefined) delete process.env.HARNESS_BITWARDEN_SESSION;
      else process.env.HARNESS_BITWARDEN_SESSION = previous;
    }
  });

  it("uses a protected session file without exposing its value", async () => {
    const root = await mkdtemp(join(tmpdir(), "bitwarden-session-"));
    const path = join(root, "session");
    const previous = process.env.HARNESS_BITWARDEN_SESSION_FILE;
    delete process.env.HARNESS_BITWARDEN_SESSION;
    delete process.env.BW_SESSION;
    process.env.HARNESS_BITWARDEN_SESSION_FILE = path;
    try {
      await saveBitwardenSession("session-from-file");
      await expect(resolveBitwardenSession()).resolves.toBe("session-from-file");
      expect(await readFile(path, "utf8")).toBe("session-from-file\n");
    } finally {
      if (previous === undefined) delete process.env.HARNESS_BITWARDEN_SESSION_FILE;
      else process.env.HARNESS_BITWARDEN_SESSION_FILE = previous;
      await rm(root, { recursive: true, force: true });
    }
  });
});
