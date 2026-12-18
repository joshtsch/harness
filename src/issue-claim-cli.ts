import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { IssueCommandRunner } from "./issue-tracker.js";
import { describeBoardResult, markInProgress, restoreBoardStatus } from "./issue-board.js";
import { claimIssue, claimRepositoryPattern, clearStaleClaim, describeClaimState, readClaimState, releaseClaim, renewClaim, type ClaimState, type ClaimTarget } from "./issue-claim.js";

export const claimCommands = ["status", "claim", "renew", "release", "clear"] as const;
export type ClaimCommand = (typeof claimCommands)[number];

export interface ClaimArgs {
  command: ClaimCommand;
  repository: string;
  issues: number[];
  branch?: string;
  provider?: string;
  hours?: number;
  id?: string;
  json: boolean;
}

export const claimUsage = "usage: pnpm claim <status|claim|renew|release|clear> <owner/repo> <issue> [more issues for status] [--branch <name>] [--provider <name>] [--hours <n>] [--id <claim-id>] [--json]";

export function parseClaimArgs(args: string[]): ClaimArgs {
  const positional: string[] = [];
  const options: Record<string, string> = {};
  let json = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (arg === "--") continue;
    if (arg === "--json") { json = true; continue; }
    if (arg.startsWith("--")) {
      const name = arg.slice(2);
      if (!["branch", "provider", "hours", "id"].includes(name)) throw new Error(`unknown option ${arg}\n${claimUsage}`);
      const value = args[index + 1];
      if (value === undefined || value.startsWith("--")) throw new Error(`${arg} needs a value\n${claimUsage}`);
      options[name] = value;
      index += 1;
      continue;
    }
    positional.push(arg);
  }
  const [command, repository, ...issueArgs] = positional;
  if (!command || !claimCommands.includes(command as ClaimCommand)) throw new Error(claimUsage);
  if (!repository || issueArgs.length === 0) throw new Error(claimUsage);
  if (!claimRepositoryPattern.test(repository)) throw new Error(`invalid repository: ${repository}; use owner/name`);
  const allowed: Record<ClaimCommand, string[]> = { status: [], claim: ["branch", "provider", "hours"], renew: ["hours", "id"], release: ["id"], clear: [] };
  for (const name of Object.keys(options)) {
    if (!allowed[command as ClaimCommand].includes(name)) throw new Error(`${command} does not take --${name}\n${claimUsage}`);
  }
  const issues = issueArgs.map((value) => {
    if (!/^[1-9]\d*$/.test(value.replace(/^#/, ""))) throw new Error(`invalid issue number: ${value}`);
    return Number(value.replace(/^#/, ""));
  });
  if (command !== "status" && issues.length > 1) throw new Error(`${command} takes one issue\n${claimUsage}`);
  if (command === "claim" && !options.branch) throw new Error(`claim needs --branch\n${claimUsage}`);
  const hours = options.hours === undefined ? undefined : Number(options.hours);
  return {
    command: command as ClaimCommand,
    repository,
    issues,
    json,
    ...(options.branch ? { branch: options.branch } : {}),
    ...(options.provider ? { provider: options.provider } : {}),
    ...(hours !== undefined ? { hours } : {}),
    ...(options.id ? { id: options.id } : {}),
  };
}

/** Where a session keeps the id of a claim it holds, under ignored docs/.scratch. */
export function claimRecordPath(harnessRoot: string, target: ClaimTarget): string {
  return join(harnessRoot, "docs", ".scratch", "claims", `${target.repository.replaceAll("/", "--")}--${target.issue}.json`);
}

export interface ClaimRecordFields { id: string; branch: string; provider: string; previousStatus?: string }

export async function saveClaimRecord(harnessRoot: string, target: ClaimTarget, record: ClaimRecordFields): Promise<void> {
  const path = claimRecordPath(harnessRoot, target);
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, JSON.stringify({ repository: target.repository, issue: target.issue, ...record }) + "\n", "utf8");
}

/** Saves the record, naming the claim id when it can't, so the session can still renew or release with --id. */
export async function saveClaimRecordOrExplain(harnessRoot: string, target: ClaimTarget, claim: { id: string; branch: string; provider: string }): Promise<void> {
  try {
    await saveClaimRecord(harnessRoot, target, { id: claim.id, branch: claim.branch, provider: claim.provider });
  } catch (error) {
    throw new Error(`claimed ${target.repository}#${target.issue} as claim ${claim.id}, but could not record it locally; pass --id ${claim.id} to renew or release: ${(error as Error).message}`);
  }
}

/** Reads the local claim record, or undefined when this machine holds none. */
export async function loadClaimRecord(harnessRoot: string, target: ClaimTarget): Promise<Partial<ClaimRecordFields> | undefined> {
  try {
    const record = JSON.parse(await readFile(claimRecordPath(harnessRoot, target), "utf8")) as Record<string, unknown>;
    if (typeof record.id !== "string") return undefined;
    return {
      id: record.id,
      ...(typeof record.branch === "string" ? { branch: record.branch } : {}),
      ...(typeof record.provider === "string" ? { provider: record.provider } : {}),
      ...(typeof record.previousStatus === "string" ? { previousStatus: record.previousStatus } : {}),
    };
  } catch {
    return undefined;
  }
}

export async function loadClaimId(harnessRoot: string, target: ClaimTarget): Promise<string | undefined> {
  return (await loadClaimRecord(harnessRoot, target))?.id;
}

/**
 * Mirrors a new claim onto the board and keeps the Status it replaced in the local record.
 * The claim stands whatever the board says.
 */
export async function mirrorClaimToBoard(harnessRoot: string, target: ClaimTarget, claim: { id: string; branch: string; provider: string }, run: IssueCommandRunner): Promise<string> {
  const board = await markInProgress(target, run);
  if (board.status !== "skipped") {
    try {
      // "" records that the issue had no Status, so release clears it again.
      const previousStatus = board.status === "moved" ? board.from ?? "" : board.current ?? "";
      await saveClaimRecord(harnessRoot, target, { id: claim.id, branch: claim.branch, provider: claim.provider, previousStatus });
    } catch {
      return `${describeBoardResult(board)} The earlier Status was not recorded, so release won't put it back.`;
    }
  }
  return describeBoardResult(board);
}

export interface ClaimCliContext {
  harnessRoot: string;
  run: IssueCommandRunner;
  defaultProvider: string;
  now?: Date;
  log: (line: string) => void;
}

const summarize = (target: ClaimTarget, state: ClaimState) => ({
  repository: target.repository,
  issue: target.issue,
  state: state.state,
  ...(state.state === "claimed" ? { provider: state.claim.provider, branch: state.claim.branch, expiresAt: state.claim.expiresAt } : {}),
  ...(state.state === "stale" ? { expiredAt: state.expired[state.expired.length - 1]!.expiresAt } : {}),
  summary: describeClaimState(target, state),
});

export async function runClaimCommand(args: ClaimArgs, context: ClaimCliContext): Promise<void> {
  const { harnessRoot, run, now, log } = context;
  const target = { repository: args.repository, issue: args.issues[0]! };
  const claimId = async () => {
    const id = args.id ?? await loadClaimId(harnessRoot, target);
    if (!id) throw new Error(`no claim id recorded for ${target.repository}#${target.issue} on this machine; pass --id`);
    return id;
  };
  switch (args.command) {
    case "status": {
      for (const issue of args.issues) {
        const issueTarget = { repository: args.repository, issue };
        const summary = summarize(issueTarget, await readClaimState(issueTarget, run, now));
        log(args.json ? JSON.stringify(summary) : summary.summary);
      }
      return;
    }
    case "claim": {
      const provider = args.provider ?? context.defaultProvider;
      const claim = await claimIssue({ ...target, branch: args.branch!, provider, ...(args.hours !== undefined ? { hours: args.hours } : {}), ...(now ? { now } : {}) }, run);
      await saveClaimRecordOrExplain(harnessRoot, target, claim);
      const board = await mirrorClaimToBoard(harnessRoot, target, claim, run);
      log(args.json ? JSON.stringify({ ...target, state: "claimed", id: claim.id, expiresAt: claim.expiresAt, board }) : `Claimed ${target.repository}#${target.issue} until ${claim.expiresAt} (claim ${claim.id}). ${board}`);
      return;
    }
    case "renew": {
      const claim = await renewClaim({ ...target, id: await claimId(), ...(args.hours !== undefined ? { hours: args.hours } : {}), ...(now ? { now } : {}) }, run);
      log(args.json ? JSON.stringify({ ...target, state: "claimed", id: claim.id, expiresAt: claim.expiresAt }) : `Renewed ${target.repository}#${target.issue} until ${claim.expiresAt}.`);
      return;
    }
    case "release": {
      const record = await loadClaimRecord(harnessRoot, target);
      const id = await claimId();
      const previousStatus = record?.id === id ? record.previousStatus : undefined;
      const state = await releaseClaim({ ...target, id, ...(now ? { now } : {}) }, run);
      await rm(claimRecordPath(harnessRoot, target), { force: true });
      // Another session's live claim keeps the issue In Progress.
      const board = state.state === "claimed" ? "Board: left at In Progress for the session that still holds the issue." : describeBoardResult(await restoreBoardStatus(target, previousStatus, run));
      log(args.json ? JSON.stringify({ ...summarize(target, state), board }) : `Released ${target.repository}#${target.issue}; ${describeClaimState(target, state)}. ${board}`);
      return;
    }
    case "clear": {
      const state = await clearStaleClaim({ ...target, ...(now ? { now } : {}) }, run);
      log(args.json ? JSON.stringify(summarize(target, state)) : `Cleared the stale claim on ${target.repository}#${target.issue}.`);
      return;
    }
  }
}
