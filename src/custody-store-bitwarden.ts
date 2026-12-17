import { spawn } from "node:child_process";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CustodyVault } from "./custody-store.js";

/** Runs one Bitwarden CLI command; JSON input for create/edit goes through `bw encode` on stdin, never argv. */
export type BitwardenRunner = (args: string[], input?: string, session?: string) => Promise<string>;

const missingCli = "Bitwarden CLI is required for key custody";

function redact(message: string): string {
  return message.replace(/session\s+[^\s]+/gi, "session [redacted]").replace(/AGE-SECRET-KEY-[A-Z0-9-]+/g, "AGE-SECRET-KEY-[redacted]");
}

function environment(session?: string): NodeJS.ProcessEnv {
  return session ? { ...process.env, BW_SESSION: session } : process.env;
}

export async function runBitwarden(args: string[], input?: string, session?: string): Promise<string> {
  if (input && (args[0] === "create" || args[0] === "edit")) return runEncodedPipeline(args, input, session);
  return await new Promise((resolve, reject) => {
    const child = spawn("bw", args, { stdio: ["pipe", "pipe", "pipe"], env: environment(session) });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk; });
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk; });
    child.on("error", (error) => reject(error.message.includes("ENOENT") ? new Error(missingCli) : error));
    child.on("close", (code) => code === 0
      ? resolve(stdout)
      : reject(new Error(`Bitwarden operation failed: ${redact(stderr).trim()}`)));
    if (input) child.stdin.write(input);
    child.stdin.end();
  });
}

async function runEncodedPipeline(args: string[], input: string, session?: string): Promise<string> {
  return await new Promise((resolve, reject) => {
    const env = environment(session);
    const encoder = spawn("bw", ["encode"], { stdio: ["pipe", "pipe", "pipe"], env });
    const command = spawn("bw", args, { stdio: ["pipe", "pipe", "pipe"], env });
    let stdout = "";
    let stderr = "";
    command.stdout.on("data", (chunk: Buffer) => { stdout += chunk; });
    encoder.stderr.on("data", (chunk: Buffer) => { stderr += chunk; });
    command.stderr.on("data", (chunk: Buffer) => { stderr += chunk; });
    const fail = (error: Error) => reject(error.message.includes("ENOENT") ? new Error(missingCli) : error);
    encoder.on("error", fail);
    command.on("error", fail);
    command.on("close", (code) => code === 0
      ? resolve(stdout)
      : reject(new Error(`Bitwarden operation failed: ${redact(stderr).trim()}`)));
    encoder.stdout.pipe(command.stdin);
    encoder.stdin.end(input);
  });
}

export function bitwardenSessionFile(): string {
  return process.env.HARNESS_BITWARDEN_SESSION_FILE
    ?? join(tmpdir(), `harness-bitwarden-session-${process.getuid?.() ?? "user"}`);
}

export async function unlockBitwardenSession(): Promise<string> {
  return await new Promise((resolve, reject) => {
    const child = spawn("bw", ["unlock", "--raw"], { stdio: ["inherit", "pipe", "inherit"], env: process.env });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => { output += chunk; });
    child.on("error", (error) => reject(error.message.includes("ENOENT") ? new Error(missingCli) : error));
    child.on("close", (code) => {
      const session = output.trim();
      if (code !== 0 || !session) reject(new Error("Bitwarden unlock failed"));
      else resolve(session);
    });
  });
}

/** Bitwarden-only helper behind `secure:login`. */
export async function saveBitwardenSession(session: string, path = bitwardenSessionFile()): Promise<void> {
  if (!session.trim()) throw new Error("Bitwarden session is empty");
  await writeFile(path, `${session.trim()}\n`, { encoding: "utf8", mode: 0o600 });
  await chmod(path, 0o600);
}

/** Lookup order: HARNESS_BITWARDEN_SESSION, BW_SESSION, the `secure:login` file, then interactive unlock. */
export async function resolveBitwardenSession(): Promise<string> {
  const supplied = process.env.HARNESS_BITWARDEN_SESSION ?? process.env.BW_SESSION;
  if (supplied) return supplied;
  try {
    const stored = (await readFile(bitwardenSessionFile(), "utf8")).trim();
    if (stored) return stored;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return unlockBitwardenSession();
}

type BitwardenItem = Record<string, unknown> & { id?: unknown; name?: unknown; notes?: unknown };

/** Bitwarden adapter: custody items are secure notes found by exact name. */
export class BitwardenVault implements CustodyVault {
  private session?: Promise<string>;

  constructor(
    private readonly run: BitwardenRunner = runBitwarden,
    private readonly resolveSession: () => Promise<string> = resolveBitwardenSession,
  ) {}

  private async command(args: string[], input?: string): Promise<string> {
    this.session ??= this.resolveSession();
    return this.run(args, input, await this.session);
  }

  private async item(name: string): Promise<BitwardenItem | undefined> {
    let output: string;
    try {
      output = await this.command(["get", "item", name]);
    } catch (error) {
      const message = error instanceof Error ? error.message.toLowerCase() : "";
      if (message.includes("not found")) return undefined;
      // A search, not an exact lookup: this is a duplicate or a name that prefixes another item.
      if (message.includes("more than one result")) throw new Error(`ambiguous custody item name (duplicate or prefix match): ${name}`);
      throw error;
    }
    let item: unknown;
    try { item = JSON.parse(output); } catch { throw new Error(`invalid custody item: ${name}`); }
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error(`invalid custody item: ${name}`);
    const value = item as BitwardenItem;
    if (typeof value.id !== "string" || typeof value.notes !== "string") throw new Error(`invalid custody item: ${name}`);
    return value;
  }

  async find(name: string): Promise<string | undefined> {
    return (await this.item(name))?.notes as string | undefined;
  }

  async create(name: string, notes: string): Promise<void> {
    await this.command(["create", "item"], JSON.stringify({ type: 2, name, notes, secureNote: { type: 0 } }));
  }

  async replace(name: string, notes: string): Promise<void> {
    const existing = await this.item(name);
    if (!existing) return this.create(name, notes);
    await this.command(["edit", "item", existing.id as string], JSON.stringify({ ...existing, name, notes }));
  }

  async names(prefix: string): Promise<string[]> {
    const items = JSON.parse(await this.command(["list", "items", "--search", prefix])) as BitwardenItem[];
    return items.flatMap((item) => typeof item.name === "string" ? [item.name] : []);
  }
}
