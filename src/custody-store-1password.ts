import { spawn } from "node:child_process";
import type { CustodyVault } from "./custody-store.js";

/** Runs one 1Password CLI command; item JSON goes on stdin, never argv. */
export type OnePasswordRunner = (args: string[], input?: string) => Promise<string>;

/** The owner's vault for custody items (ADR-0021); no service account can read it. */
export const custodyVault = "Private";

/** Drops the variables that make `op` act as a service account, Connect server or stored session, so it signs in as the owner. Keeps OP_ACCOUNT. */
export function ownerEnvironment(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) =>
    name !== "OP_SERVICE_ACCOUNT_TOKEN" && !name.startsWith("OP_CONNECT_") && !name.startsWith("OP_SESSION_")));
}

function redact(message: string): string {
  return message.replace(/AGE-SECRET-KEY-[A-Z0-9-]+/g, "AGE-SECRET-KEY-[redacted]");
}

/**
 * op reads stdin only from a named pipe, and Node's stdin pipe is a socket, so op ignored item JSON and created untitled items.
 * Piping through `cat` gives op a real pipe without putting the JSON on disk or in argv.
 */
export function onePasswordCommand(args: string[], input?: string): [string, string[]] {
  return input === undefined ? ["op", args] : ["sh", ["-c", 'cat | exec op "$@"', "op", ...args]];
}

/** Spawns `op` with the owner environment; the desktop app unlock authenticates it. */
export async function runOnePassword(args: string[], input?: string, env = process.env): Promise<string> {
  return await new Promise((resolve, reject) => {
    const child = spawn(...onePasswordCommand(args, input), { stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"], env: ownerEnvironment(env) });
    let stdout = "";
    let stderr = "";
    child.stdout!.on("data", (chunk: Buffer) => { stdout += chunk; });
    child.stderr!.on("data", (chunk: Buffer) => { stderr += chunk; });
    child.on("error", (error: NodeJS.ErrnoException) => reject(new Error(error.code === "ENOENT" ? "The 1Password CLI (op) is required for key custody" : `op failed to start: ${error.message}`)));
    child.on("close", (code) => code === 0
      ? resolve(stdout)
      : reject(new Error(`1Password operation op ${args.slice(0, 2).join(" ")} failed: ${redact(stderr).trim()}`)));
    if (input !== undefined) child.stdin!.end(input);
  });
}

type OnePasswordField = { id?: unknown; purpose?: unknown; value?: unknown };
type OnePasswordItem = Record<string, unknown> & { id?: unknown; title?: unknown; fields?: unknown };

const notesField = (item: OnePasswordItem): OnePasswordField | undefined =>
  Array.isArray(item.fields) ? (item.fields as OnePasswordField[]).find((field) => field?.purpose === "NOTES") : undefined;

/** 1Password adapter: custody items are secure notes in the owner's Private vault, found by exact title. */
export class OnePasswordVault implements CustodyVault {
  constructor(private readonly run: OnePasswordRunner = runOnePassword) {}

  private async titles(): Promise<Array<{ id: string; title: string }>> {
    let items: unknown;
    try { items = JSON.parse(await this.run(["item", "list", "--vault", custodyVault, "--format", "json"])); } catch (error) {
      if (error instanceof SyntaxError) throw new Error("invalid 1Password item list");
      throw error;
    }
    // A dropped entry would read as missing, and the next write would create a duplicate.
    if (!Array.isArray(items) || !items.every((item: OnePasswordItem) => typeof item?.id === "string" && typeof item.title === "string")) {
      throw new Error("invalid 1Password item list");
    }
    return items.map((item: OnePasswordItem) => ({ id: item.id as string, title: item.title as string }));
  }

  /** The one place a missing item becomes undefined: an exact title match over the vault's item list. */
  private async itemId(name: string): Promise<string | undefined> {
    const matches = (await this.titles()).filter((item) => item.title === name);
    if (matches.length > 1) throw new Error(`duplicate custody item: ${name}`);
    return matches[0]?.id;
  }

  private async item(id: string, name: string): Promise<OnePasswordItem> {
    let item: unknown;
    try { item = JSON.parse(await this.run(["item", "get", id, "--vault", custodyVault, "--format", "json"])); } catch (error) {
      if (error instanceof SyntaxError) throw new Error(`invalid custody item: ${name}`);
      throw error;
    }
    if (!item || typeof item !== "object" || Array.isArray(item) || typeof notesField(item as OnePasswordItem)?.value !== "string") {
      throw new Error(`invalid custody item: ${name}`);
    }
    return item as OnePasswordItem;
  }

  async find(name: string): Promise<string | undefined> {
    const id = await this.itemId(name);
    return id === undefined ? undefined : notesField(await this.item(id, name))!.value as string;
  }

  async create(name: string, notes: string): Promise<void> {
    const item = { title: name, category: "SECURE_NOTE", fields: [{ id: "notesPlain", type: "STRING", purpose: "NOTES", label: "notesPlain", value: notes }] };
    // The category comes from the JSON only: op refuses a create that also passes --category.
    await this.run(["item", "create", "--vault", custodyVault, "-"], JSON.stringify(item));
    // An ignored template would leave an untitled item behind instead of failing.
    if (await this.find(name) !== notes) throw new Error(`1Password item not created as expected: ${name}`);
  }

  async replace(name: string, notes: string): Promise<void> {
    const id = await this.itemId(name);
    if (id === undefined) return this.create(name, notes);
    const item = await this.item(id, name);
    notesField(item)!.value = notes;
    await this.run(["item", "edit", id, "--vault", custodyVault], JSON.stringify(item));
    // `op item edit` reads stdin only when it detects piped input; a silent no-op during rotation would lose a record.
    if (await this.find(name) !== notes) throw new Error(`custody item not updated: ${name}`);
  }

  async names(prefix: string): Promise<string[]> {
    return (await this.titles()).map((item) => item.title).filter((title) => title.startsWith(prefix));
  }
}
