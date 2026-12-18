import { claimIssue, describeClaimState, readClaimState, renewClaim, type IssueClaim } from "../issue-claim.js";
import { loadClaimId, mirrorClaimToBoard, saveClaimRecordOrExplain } from "../issue-claim-cli.js";
import type { IssueCommandRunner } from "../issue-tracker.js";

export interface SessionClaimOptions {
  harnessRoot: string;
  repository: string;
  issue: number;
  branch: string;
  provider: string;
  now?: Date;
}

/**
 * Claims the issue a session starts from, before any clone or worktree work. A rerun on the
 * machine that holds the claim renews it; any other holder stops setup.
 */
export async function claimSessionIssue(options: SessionClaimOptions, run: IssueCommandRunner): Promise<{ claim: IssueClaim; action: "claimed" | "renewed"; board?: string }> {
  const target = { repository: options.repository, issue: options.issue };
  const localId = await loadClaimId(options.harnessRoot, target);
  const state = await readClaimState(target, run, options.now);
  const ownsLive = state.state === "claimed" && state.claim.id === localId;
  const ownsStale = state.state === "stale" && state.expired.some((claim) => claim.id === localId);
  if (localId && (ownsLive || ownsStale)) {
    const claim = await renewClaim({ ...target, id: localId, ...(options.now ? { now: options.now } : {}) }, run);
    return { claim, action: "renewed" };
  }
  if (state.state !== "free") {
    throw new Error(`issue ${options.issue} is already being worked: ${describeClaimState(target, state)}. Pick another issue, or ask the owner before taking this one over.`);
  }
  const claim = await claimIssue({ ...target, branch: options.branch, provider: options.provider, ...(options.now ? { now: options.now } : {}) }, run);
  await saveClaimRecordOrExplain(options.harnessRoot, target, claim);
  const board = await mirrorClaimToBoard(options.harnessRoot, target, claim, run);
  return { claim, action: "claimed", board };
}
