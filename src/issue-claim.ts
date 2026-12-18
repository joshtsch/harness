import { randomUUID } from "node:crypto";
import type { IssueCommandRunner } from "./issue-tracker.js";

/** Label that marks an issue as being worked, by a harness session or by hand. */
export const claimLabel = "in-progress" as const;
export const claimLabelColor = "fbca04";
export const claimLabelDescription = "Being worked; see the claim comment, or claimed by hand";
export const defaultClaimHours = 24;
const maxClaimHours = 24 * 7;

// Outside commenters on a public repository must not be able to block work with a fake claim.
const trustedAssociations = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
// The marker must open the comment, so a quoted example of the format is not a claim.
const markerPattern = /^<!-- harness-claim (\{[^<>]*\}) -->/;
const branchPattern = /^[A-Za-z0-9._/-]{1,200}$/;
const providerPattern = /^[a-z0-9-]{1,40}$/;
const idPattern = /^c-[a-f0-9]{8,32}$/;
export const claimRepositoryPattern = /^(?!\.\.?\/)[A-Za-z0-9_.-]+\/(?!\.\.?$)[A-Za-z0-9_.-]+$/;
const repositoryPattern = claimRepositoryPattern;

export interface IssueClaim {
  id: string;
  provider: string;
  branch: string;
  expiresAt: string;
  commentId: number;
  createdAt: string;
}

export type ClaimState =
  | { state: "free"; expired: IssueClaim[] }
  | { state: "claimed"; claim: IssueClaim; others: IssueClaim[] }
  | { state: "by-hand" }
  | { state: "stale"; expired: IssueClaim[] };

export interface ClaimTarget {
  repository: string;
  issue: number;
}

export interface ClaimOptions extends ClaimTarget {
  provider: string;
  branch: string;
  hours?: number;
  now?: Date;
  newId?: () => string;
}

interface ClaimRecord { v: number; id: string; provider: string; branch: string; expiresAt: string }

function validateTarget({ repository, issue }: ClaimTarget): void {
  if (!repositoryPattern.test(repository)) throw new Error(`invalid repository: ${repository}; use owner/name`);
  if (!Number.isSafeInteger(issue) || issue < 1) throw new Error(`invalid issue number: ${issue}`);
}

function claimHours(hours: number | undefined): number {
  const value = hours ?? defaultClaimHours;
  if (!Number.isFinite(value) || value <= 0 || value > maxClaimHours) throw new Error(`claim hours must be above 0 and at most ${maxClaimHours}`);
  return value;
}

async function gh(run: IssueCommandRunner, args: string[], action: string): Promise<string> {
  const result = await run("gh", args);
  if (result.code !== 0) throw new Error(`failed to ${action}: ${(result.stderr || result.stdout || "tracker unavailable").trim()}`);
  return result.stdout;
}

function parseJson(text: string, action: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`failed to ${action}: tracker returned invalid JSON`);
  }
}

/** Reads the claim marker from one issue comment, or undefined when it holds none. */
export function parseClaimComment(comment: { id?: unknown; body?: unknown; created_at?: unknown; author_association?: unknown }): IssueClaim | undefined {
  if (typeof comment.body !== "string" || typeof comment.id !== "number" || typeof comment.created_at !== "string") return undefined;
  if (typeof comment.author_association !== "string" || !trustedAssociations.has(comment.author_association)) return undefined;
  const match = markerPattern.exec(comment.body);
  if (!match) return undefined;
  let record: Partial<ClaimRecord>;
  try {
    record = JSON.parse(match[1]!) as Partial<ClaimRecord>;
  } catch {
    return undefined;
  }
  if (record.v !== 1 || typeof record.id !== "string" || !idPattern.test(record.id)) return undefined;
  if (typeof record.provider !== "string" || !providerPattern.test(record.provider)) return undefined;
  if (typeof record.branch !== "string" || !branchPattern.test(record.branch)) return undefined;
  if (typeof record.expiresAt !== "string" || Number.isNaN(Date.parse(record.expiresAt))) return undefined;
  return { id: record.id, provider: record.provider, branch: record.branch, expiresAt: record.expiresAt, commentId: comment.id, createdAt: comment.created_at };
}

/** The comment a session posts to claim an issue. */
export function renderClaimComment(record: Omit<ClaimRecord, "v">): string {
  if (!idPattern.test(record.id)) throw new Error(`invalid claim id: ${record.id}`);
  if (!providerPattern.test(record.provider)) throw new Error(`invalid provider: ${record.provider}; use lowercase letters, digits and hyphens`);
  if (!branchPattern.test(record.branch)) throw new Error(`invalid branch: ${record.branch}`);
  const marker = JSON.stringify({ v: 1, id: record.id, provider: record.provider, branch: record.branch, expiresAt: record.expiresAt });
  return [
    `<!-- harness-claim ${marker} -->`,
    `**In progress.** A harness agent session (${record.provider}) is working on this issue on branch \`${record.branch}\`.`,
    `The claim expires at ${record.expiresAt} unless the session renews it.`,
    "",
    "A stale claim is cleared with `pnpm claim clear` from the harness; see docs/agents/triage-labels.md#issue-claims.",
  ].join("\n");
}

const isLive = (claim: IssueClaim, now: Date) => Date.parse(claim.expiresAt) > now.getTime();
const byAge = (left: IssueClaim, right: IssueClaim) => left.createdAt.localeCompare(right.createdAt) || left.commentId - right.commentId;

async function readIssue(target: ClaimTarget, run: IssueCommandRunner): Promise<{ labels: string[]; claims: IssueClaim[] }> {
  validateTarget(target);
  const issue = parseJson(await gh(run, ["api", `repos/${target.repository}/issues/${target.issue}`], `read issue ${target.issue}`), `read issue ${target.issue}`) as { labels?: unknown };
  if (!Array.isArray(issue.labels)) throw new Error(`failed to read issue ${target.issue}: tracker returned incomplete issue data`);
  const labels = issue.labels.map((label: { name?: unknown }) => (typeof label?.name === "string" ? label.name : "")).filter(Boolean);
  const claims: IssueClaim[] = [];
  for (let page = 1; ; page += 1) {
    const comments = parseJson(await gh(run, ["api", `repos/${target.repository}/issues/${target.issue}/comments?per_page=100&page=${page}`], `read comments on issue ${target.issue}`), `read comments on issue ${target.issue}`);
    if (!Array.isArray(comments)) throw new Error(`failed to read comments on issue ${target.issue}: tracker returned invalid data`);
    for (const comment of comments) {
      const claim = parseClaimComment(comment ?? {});
      if (claim) claims.push(claim);
    }
    if (comments.length < 100) break;
  }
  return { labels, claims: claims.sort(byAge) };
}

/**
 * Works out who holds an issue. The earliest unexpired claim comment holds it; the label
 * with no unexpired claim is a claim by hand, or a stale claim when expired claim comments remain.
 */
export async function readClaimState(target: ClaimTarget, run: IssueCommandRunner, now = new Date()): Promise<ClaimState> {
  const { labels, claims } = await readIssue(target, run);
  const live = claims.filter((claim) => isLive(claim, now));
  const expired = claims.filter((claim) => !isLive(claim, now));
  if (live.length > 0) return { state: "claimed", claim: live[0]!, others: live.slice(1) };
  if (!labels.includes(claimLabel)) return { state: "free", expired };
  return expired.length > 0 ? { state: "stale", expired } : { state: "by-hand" };
}

export function describeClaimState(target: ClaimTarget, state: ClaimState): string {
  const name = `${target.repository}#${target.issue}`;
  switch (state.state) {
    case "free": return `${name} is free`;
    case "claimed": return `${name} is claimed by a ${state.claim.provider} session on branch ${state.claim.branch} until ${state.claim.expiresAt}`;
    case "by-hand": return `${name} is claimed by hand (the ${claimLabel} label has no claim comment); remove the label to free it`;
    case "stale": return `${name} has a stale claim that expired at ${state.expired[state.expired.length - 1]!.expiresAt}; ask the owner before running pnpm claim clear`;
  }
}

async function ensureLabel(repository: string, run: IssueCommandRunner): Promise<void> {
  const existing = await run("gh", ["api", `repos/${repository}/labels/${claimLabel}`]);
  if (existing.code === 0) return;
  if (!/HTTP 404\b|Not Found/i.test(`${existing.stderr}${existing.stdout}`)) {
    throw new Error(`failed to read the ${claimLabel} label: ${(existing.stderr || existing.stdout).trim()}`);
  }
  const created = await run("gh", ["api", "-X", "POST", `repos/${repository}/labels`, "-f", `name=${claimLabel}`, "-f", `color=${claimLabelColor}`, "-f", `description=${claimLabelDescription}`]);
  // Another session may create it between the read and the write.
  if (created.code !== 0 && !/already_exists/.test(`${created.stderr}${created.stdout}`)) {
    throw new Error(`failed to create the ${claimLabel} label: ${(created.stderr || created.stdout).trim()}`);
  }
}

async function deleteComment(repository: string, commentId: number, run: IssueCommandRunner): Promise<void> {
  const result = await run("gh", ["api", "-X", "DELETE", `repos/${repository}/issues/comments/${commentId}`]);
  if (result.code !== 0 && !/HTTP 404\b/.test(`${result.stderr}${result.stdout}`)) {
    throw new Error(`failed to delete claim comment ${commentId}: ${(result.stderr || result.stdout).trim()}`);
  }
}

async function removeLabel(target: ClaimTarget, run: IssueCommandRunner): Promise<void> {
  const result = await run("gh", ["api", "-X", "DELETE", `repos/${target.repository}/issues/${target.issue}/labels/${claimLabel}`]);
  if (result.code !== 0 && !/HTTP 404\b/.test(`${result.stderr}${result.stdout}`)) {
    throw new Error(`failed to remove the ${claimLabel} label: ${(result.stderr || result.stdout).trim()}`);
  }
}

/**
 * Claims a free issue. Refuses an issue held by a live claim, by hand, or by a stale claim.
 * When two sessions claim at once, the earliest comment wins and the later session removes its own.
 */
export async function claimIssue(options: ClaimOptions, run: IssueCommandRunner): Promise<IssueClaim> {
  const now = options.now ?? new Date();
  const hours = claimHours(options.hours);
  const target = { repository: options.repository, issue: options.issue };
  const before = await readClaimState(target, run, now);
  if (before.state !== "free") throw new Error(`cannot claim: ${describeClaimState(target, before)}`);
  const id = (options.newId ?? (() => `c-${randomUUID().replace(/-/g, "").slice(0, 12)}`))();
  const expiresAt = new Date(now.getTime() + hours * 3_600_000).toISOString().replace(/\.\d{3}Z$/, "Z");
  const body = renderClaimComment({ id, provider: options.provider, branch: options.branch, expiresAt });
  // The comment goes first: a label with no comment would read as a claim by hand that never expires.
  const posted = parseJson(await gh(run, ["api", "-X", "POST", `repos/${options.repository}/issues/${options.issue}/comments`, "-f", `body=${body}`], "post the claim comment"), "post the claim comment") as { id?: unknown };
  if (typeof posted.id !== "number") throw new Error("failed to post the claim comment: tracker returned no comment id");
  const commentId = posted.id;
  const withdraw = async (reason: string): Promise<never> => {
    try {
      await deleteComment(options.repository, commentId, run);
    } catch (error) {
      throw new Error(`${reason}; also failed to remove claim comment ${commentId} (claim ${id}), so remove it by hand: ${(error as Error).message}`);
    }
    throw new Error(reason);
  };
  let after: ClaimState;
  try {
    after = await readClaimState(target, run, now);
  } catch (error) {
    return withdraw(`cannot claim: ${(error as Error).message}`);
  }
  if (after.state !== "claimed" || after.claim.id !== id) {
    return withdraw(`cannot claim: another session claimed it first; ${describeClaimState(target, after)}`);
  }
  try {
    await ensureLabel(options.repository, run);
    await gh(run, ["api", "-X", "POST", `repos/${options.repository}/issues/${options.issue}/labels`, "-f", `labels[]=${claimLabel}`], `add the ${claimLabel} label`);
  } catch (error) {
    return withdraw(`cannot claim: ${(error as Error).message}; check the issue for a leftover ${claimLabel} label with no claim comment`);
  }
  return after.claim;
}

async function ownClaim(target: ClaimTarget & { id: string }, run: IssueCommandRunner): Promise<IssueClaim> {
  if (!idPattern.test(target.id)) throw new Error(`invalid claim id: ${target.id}`);
  const { claims } = await readIssue(target, run);
  const claim = claims.find((candidate) => candidate.id === target.id);
  if (!claim) throw new Error(`claim ${target.id} is not on ${target.repository}#${target.issue}`);
  return claim;
}

/** Extends this session's claim. Refuses when a live claim from another session holds the issue, even a newer one. */
export async function renewClaim(options: ClaimTarget & { id: string; hours?: number; now?: Date }, run: IssueCommandRunner): Promise<IssueClaim> {
  const now = options.now ?? new Date();
  const hours = claimHours(options.hours);
  const claim = await ownClaim(options, run);
  const state = await readClaimState(options, run, now);
  if (state.state === "claimed" && state.claim.id !== claim.id) {
    throw new Error(`cannot renew: ${describeClaimState(options, state)}`);
  }
  const expiresAt = new Date(now.getTime() + hours * 3_600_000).toISOString().replace(/\.\d{3}Z$/, "Z");
  const body = renderClaimComment({ id: claim.id, provider: claim.provider, branch: claim.branch, expiresAt });
  await gh(run, ["api", "-X", "PATCH", `repos/${options.repository}/issues/comments/${claim.commentId}`, "-f", `body=${body}`], "renew the claim comment");
  if (!isLive(claim, now)) {
    // An expired claim may have been overtaken between the read and the renewal: check, and put it back if so.
    const after = await readClaimState(options, run, now);
    if (after.state !== "claimed" || after.claim.id !== claim.id || after.others.length > 0) {
      const previous = renderClaimComment({ id: claim.id, provider: claim.provider, branch: claim.branch, expiresAt: claim.expiresAt });
      await gh(run, ["api", "-X", "PATCH", `repos/${options.repository}/issues/comments/${claim.commentId}`, "-f", `body=${previous}`], "restore the expired claim comment");
      throw new Error(`cannot renew: another session claimed ${options.repository}#${options.issue} while this claim was expired`);
    }
  }
  // Renewing an expired claim puts back a label someone removed meanwhile.
  await gh(run, ["api", "-X", "POST", `repos/${options.repository}/issues/${options.issue}/labels`, "-f", `labels[]=${claimLabel}`], `add the ${claimLabel} label`);
  return { ...claim, expiresAt };
}

/** Deletes this session's claim and removes the label when no live claim remains. Other sessions' comments stay. */
export async function releaseClaim(options: ClaimTarget & { id: string; now?: Date }, run: IssueCommandRunner): Promise<ClaimState> {
  const claim = await ownClaim(options, run);
  await deleteComment(options.repository, claim.commentId, run);
  const state = await readClaimState(options, run, options.now);
  if (state.state === "claimed") return state;
  if (state.state !== "free") await removeLabel(options, run);
  return { state: "free", expired: state.state === "by-hand" ? [] : state.expired };
}

/**
 * Clears a stale claim: deletes expired claim comments and the label. Refuses a live claim and
 * a claim by hand, which only the person who added the label clears by removing it.
 */
export async function clearStaleClaim(options: ClaimTarget & { now?: Date }, run: IssueCommandRunner): Promise<ClaimState> {
  const state = await readClaimState(options, run, options.now);
  if (state.state === "claimed" || state.state === "by-hand") throw new Error(`cannot clear: ${describeClaimState(options, state)}`);
  for (const expired of state.expired) await deleteComment(options.repository, expired.commentId, run);
  if (state.state === "stale") await removeLabel(options, run);
  return { state: "free", expired: [] };
}
