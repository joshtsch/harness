import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { claimIssue, claimLabel, clearStaleClaim, parseClaimComment, readClaimState, releaseClaim, renderClaimComment, renewClaim } from "../src/issue-claim.js";
import { claimRecordPath, parseClaimArgs, runClaimCommand } from "../src/issue-claim-cli.js";
import { claimSessionIssue } from "../src/session/session-claim.js";

const repository = "joshtsch/harness";
const now = new Date("2026-12-18T12:00:00Z");
const hoursFromNow = (hours: number) => new Date(now.getTime() + hours * 3_600_000).toISOString().replace(/\.\d{3}Z$/, "Z");

interface FakeComment { id: number; body: string; created_at: string; author_association: string }

/** An in-memory GitHub that answers the REST calls the claim module makes. */
class FakeGitHub {
  labels = new Set<string>();
  repositoryLabels = new Set<string>();
  comments: FakeComment[] = [];
  nextId = 100;
  calls: string[][] = [];
  /** Runs once, right after the next comment is posted, to simulate a racing session. */
  afterPost?: () => void;
  /** Runs once, right before the next comment edit, to simulate a session claiming meanwhile. */
  beforePatch?: () => void;
  /** Makes adding the issue label fail, to simulate a tracker error after the comment is posted. */
  failLabelAdd = false;

  addComment(body: string, createdAt = now.toISOString(), association = "OWNER"): FakeComment {
    const comment = { id: this.nextId++, body, created_at: createdAt, author_association: association };
    this.comments.push(comment);
    return comment;
  }

  run = async (command: string, args: string[]) => {
    this.calls.push([command, ...args]);
    const ok = (value: unknown) => ({ code: 0, stdout: JSON.stringify(value), stderr: "" });
    const notFound = { code: 1, stdout: "", stderr: "gh: Not Found (HTTP 404)" };
    const field = (name: string) => args.find((arg, index) => args[index - 1] === "-f" && arg.startsWith(`${name}=`))?.slice(name.length + 1);
    const method = args[1] === "-X" ? args[2]! : "GET";
    const path = method === "GET" ? args[1]! : args[3]!;
    if (method === "GET" && path === `repos/${repository}/issues/7`) return ok({ number: 7, labels: [...this.labels].map((name) => ({ name })) });
    if (method === "GET" && path.startsWith(`repos/${repository}/issues/7/comments`)) {
      const page = Number(/[?&]page=(\d+)/.exec(path)?.[1] ?? "1");
      return ok(this.comments.slice((page - 1) * 100, page * 100));
    }
    if (method === "GET" && path === `repos/${repository}/labels/${claimLabel}`) return this.repositoryLabels.has(claimLabel) ? ok({ name: claimLabel }) : notFound;
    if (method === "POST" && path === `repos/${repository}/labels`) { this.repositoryLabels.add(field("name")!); return ok({}); }
    if (method === "POST" && path === `repos/${repository}/issues/7/labels` && this.failLabelAdd) return { code: 1, stdout: "", stderr: "gh: Server Error (HTTP 502)" };
    if (method === "POST" && path === `repos/${repository}/issues/7/labels`) { this.labels.add(field("labels[]")!); return ok([]); }
    if (method === "DELETE" && path === `repos/${repository}/issues/7/labels/${claimLabel}`) return this.labels.delete(claimLabel) ? ok([]) : notFound;
    if (method === "POST" && path === `repos/${repository}/issues/7/comments`) {
      const comment = this.addComment(field("body")!);
      this.afterPost?.();
      this.afterPost = undefined;
      return ok({ id: comment.id });
    }
    const commentMatch = /^repos\/joshtsch\/harness\/issues\/comments\/(\d+)$/.exec(path);
    if (commentMatch) {
      const index = this.comments.findIndex((comment) => comment.id === Number(commentMatch[1]));
      if (index < 0) return notFound;
      if (method === "DELETE") { this.comments.splice(index, 1); return ok({}); }
      if (method === "PATCH") { this.beforePatch?.(); this.beforePatch = undefined; this.comments[index]!.body = field("body")!; return ok({}); }
    }
    return { code: 1, stdout: "", stderr: `unexpected call: ${args.join(" ")}` };
  };
}

const claimBody = (id: string, expiresAt: string, branch = "claude/7-other") => renderClaimComment({ id, provider: "codex", branch, expiresAt });

describe("claim comments", () => {
  it("round-trips the marker and ignores comments from outside the repository", () => {
    const body = claimBody("c-aaaaaaaa", hoursFromNow(2));
    expect(parseClaimComment({ id: 1, body, created_at: now.toISOString(), author_association: "OWNER" })).toMatchObject({ id: "c-aaaaaaaa", provider: "codex", branch: "claude/7-other" });
    for (const association of ["NONE", "CONTRIBUTOR", "FIRST_TIME_CONTRIBUTOR", undefined]) {
      expect(parseClaimComment({ id: 1, body, created_at: now.toISOString(), author_association: association })).toBeUndefined();
    }
  });

  it("rejects branch names that could break the comment", () => {
    expect(() => renderClaimComment({ id: "c-aaaaaaaa", provider: "codex", branch: "x` -->", expiresAt: hoursFromNow(1) })).toThrow("invalid branch");
  });
});

describe("readClaimState", () => {
  it("treats the label without a claim comment as a claim by hand", async () => {
    const github = new FakeGitHub();
    github.labels.add(claimLabel);
    await expect(readClaimState({ repository, issue: 7 }, github.run, now)).resolves.toEqual({ state: "by-hand" });
  });

  it("reports a stale claim when the label stays and every claim expired", async () => {
    const github = new FakeGitHub();
    github.labels.add(claimLabel);
    github.addComment(claimBody("c-aaaaaaaa", hoursFromNow(-1)));
    await expect(readClaimState({ repository, issue: 7 }, github.run, now)).resolves.toMatchObject({ state: "stale" });
  });

  it("names the earliest live claim as the holder", async () => {
    const github = new FakeGitHub();
    github.labels.add(claimLabel);
    github.addComment(claimBody("c-bbbbbbbb", hoursFromNow(5)), "2026-12-18T11:00:00Z");
    github.addComment(claimBody("c-aaaaaaaa", hoursFromNow(5)), "2026-12-18T10:00:00Z");
    await expect(readClaimState({ repository, issue: 7 }, github.run, now)).resolves.toMatchObject({ state: "claimed", claim: { id: "c-aaaaaaaa" } });
  });
});

describe("claimIssue", () => {
  const options = { repository, issue: 7, provider: "claude", branch: "claude/7-fix", now, newId: () => "c-cccccccc" };

  it("claims a free issue, creating the label where the repository lacks it", async () => {
    const github = new FakeGitHub();
    const claim = await claimIssue(options, github.run);
    expect(claim).toMatchObject({ id: "c-cccccccc", provider: "claude", branch: "claude/7-fix", expiresAt: hoursFromNow(24) });
    expect(github.repositoryLabels.has(claimLabel)).toBe(true);
    expect(github.labels.has(claimLabel)).toBe(true);
    expect(github.comments).toHaveLength(1);
  });

  it("refuses an issue another session holds and leaves no comment", async () => {
    const github = new FakeGitHub();
    github.labels.add(claimLabel);
    github.addComment(claimBody("c-aaaaaaaa", hoursFromNow(3)));
    await expect(claimIssue(options, github.run)).rejects.toThrow(/cannot claim: .*claimed by a codex session on branch claude\/7-other/);
    expect(github.comments).toHaveLength(1);
  });

  it("refuses a claim by hand and a stale claim", async () => {
    const byHand = new FakeGitHub();
    byHand.labels.add(claimLabel);
    await expect(claimIssue(options, byHand.run)).rejects.toThrow("claimed by hand");
    const stale = new FakeGitHub();
    stale.labels.add(claimLabel);
    stale.addComment(claimBody("c-aaaaaaaa", hoursFromNow(-2)));
    await expect(claimIssue(options, stale.run)).rejects.toThrow("stale claim");
  });

  it("backs off when a racing session's earlier comment wins", async () => {
    const github = new FakeGitHub();
    github.afterPost = () => { github.addComment(claimBody("c-aaaaaaaa", hoursFromNow(24)), "2026-12-18T11:59:59Z"); };
    await expect(claimIssue(options, github.run)).rejects.toThrow("another session claimed it first");
    expect(github.comments.map((comment) => parseClaimComment(comment)?.id)).toEqual(["c-aaaaaaaa"]);
  });

  it("ignores expired leftovers when the label was removed", async () => {
    const github = new FakeGitHub();
    github.addComment(claimBody("c-aaaaaaaa", hoursFromNow(-5)));
    await expect(claimIssue(options, github.run)).resolves.toMatchObject({ id: "c-cccccccc" });
  });
});

describe("renew, release and clear", () => {
  it("renews this session's claim and puts the label back", async () => {
    const github = new FakeGitHub();
    github.addComment(claimBody("c-aaaaaaaa", hoursFromNow(-1)));
    const later = new Date(now.getTime() + 3_600_000);
    await expect(renewClaim({ repository, issue: 7, id: "c-aaaaaaaa", now: later, hours: 2 }, github.run)).resolves.toMatchObject({ expiresAt: hoursFromNow(3) });
    expect(github.labels.has(claimLabel)).toBe(true);
    expect(parseClaimComment(github.comments[0]!)?.expiresAt).toBe(hoursFromNow(3));
  });

  it("releases a claim and removes the label when nothing else holds the issue", async () => {
    const github = new FakeGitHub();
    github.labels.add(claimLabel);
    github.addComment(claimBody("c-aaaaaaaa", hoursFromNow(4)));
    await expect(releaseClaim({ repository, issue: 7, id: "c-aaaaaaaa", now }, github.run)).resolves.toMatchObject({ state: "free" });
    expect(github.comments).toHaveLength(0);
    expect(github.labels.has(claimLabel)).toBe(false);
  });

  it("keeps the label when another live claim remains", async () => {
    const github = new FakeGitHub();
    github.labels.add(claimLabel);
    github.addComment(claimBody("c-aaaaaaaa", hoursFromNow(4)), "2026-12-18T10:00:00Z");
    github.addComment(claimBody("c-bbbbbbbb", hoursFromNow(4)), "2026-12-18T11:00:00Z");
    await expect(releaseClaim({ repository, issue: 7, id: "c-bbbbbbbb", now }, github.run)).resolves.toMatchObject({ state: "claimed", claim: { id: "c-aaaaaaaa" } });
    expect(github.labels.has(claimLabel)).toBe(true);
  });

  it("clears a stale claim but refuses a live claim and a claim by hand", async () => {
    const stale = new FakeGitHub();
    stale.labels.add(claimLabel);
    stale.addComment(claimBody("c-aaaaaaaa", hoursFromNow(-1)));
    await expect(clearStaleClaim({ repository, issue: 7, now }, stale.run)).resolves.toMatchObject({ state: "free" });
    expect(stale.labels.has(claimLabel)).toBe(false);
    expect(stale.comments).toHaveLength(0);

    const live = new FakeGitHub();
    live.addComment(claimBody("c-aaaaaaaa", hoursFromNow(1)));
    await expect(clearStaleClaim({ repository, issue: 7, now }, live.run)).rejects.toThrow("cannot clear");
    const byHand = new FakeGitHub();
    byHand.labels.add(claimLabel);
    await expect(clearStaleClaim({ repository, issue: 7, now }, byHand.run)).rejects.toThrow("claimed by hand");
  });
});

describe("pnpm claim", () => {
  let harnessRoot: string;
  beforeEach(async () => { harnessRoot = await mkdtemp(join(tmpdir(), "claim-cli-")); });
  afterEach(async () => { await rm(harnessRoot, { recursive: true, force: true }); });

  it("parses commands and rejects incomplete ones", () => {
    expect(parseClaimArgs(["status", repository, "7", "#8", "--json"])).toEqual({ command: "status", repository, issues: [7, 8], json: true });
    expect(() => parseClaimArgs(["claim", repository, "7"])).toThrow("claim needs --branch");
    expect(() => parseClaimArgs(["renew", repository, "7", "8"])).toThrow("renew takes one issue");
    expect(() => parseClaimArgs(["take", repository, "7"])).toThrow("usage: pnpm claim");
  });

  it("records the claim id locally so renew and release find it", async () => {
    const github = new FakeGitHub();
    const lines: string[] = [];
    const context = { harnessRoot, run: github.run, defaultProvider: "claude", now, log: (line: string) => lines.push(line) };
    await runClaimCommand(parseClaimArgs(["claim", repository, "7", "--branch", "claude/7-fix"]), context);
    const record = JSON.parse(await readFile(claimRecordPath(harnessRoot, { repository, issue: 7 }), "utf8")) as { id: string };
    expect(parseClaimComment(github.comments[0]!)?.id).toBe(record.id);
    await runClaimCommand(parseClaimArgs(["status", repository, "7", "--json"]), context);
    expect(JSON.parse(lines.at(-1)!)).toMatchObject({ state: "claimed", provider: "claude", branch: "claude/7-fix" });
    await runClaimCommand(parseClaimArgs(["release", repository, "7"]), context);
    expect(github.comments).toHaveLength(0);
    await expect(readFile(claimRecordPath(harnessRoot, { repository, issue: 7 }), "utf8")).rejects.toThrow();
  });
});

describe("review fixes", () => {
  it("never renews an expired claim over a newer live claim", async () => {
    const github = new FakeGitHub();
    github.addComment(claimBody("c-aaaaaaaa", hoursFromNow(-1)), new Date(now.getTime() - 26 * 3_600_000).toISOString());
    github.labels.add(claimLabel);
    github.addComment(claimBody("c-bbbbbbbb", hoursFromNow(5)));
    await expect(renewClaim({ repository, issue: 7, id: "c-aaaaaaaa", now }, github.run)).rejects.toThrow("cannot renew");
    expect(github.comments[0]!.body).toContain(hoursFromNow(-1));
  });

  it("puts an expired claim back when another session claims while it renews", async () => {
    const github = new FakeGitHub();
    const old = claimBody("c-aaaaaaaa", hoursFromNow(-1));
    github.addComment(old, new Date(now.getTime() - 26 * 3_600_000).toISOString());
    github.beforePatch = () => { github.addComment(claimBody("c-bbbbbbbb", hoursFromNow(5))); github.labels.add(claimLabel); };
    await expect(renewClaim({ repository, issue: 7, id: "c-aaaaaaaa", now }, github.run)).rejects.toThrow("while this claim was expired");
    expect(github.comments[0]!.body).toBe(old);
    await expect(readClaimState({ repository, issue: 7 }, github.run, now)).resolves.toMatchObject({ state: "claimed", claim: { id: "c-bbbbbbbb" } });
  });

  it("adds the label only after winning, so a losing session leaves no label behind", async () => {
    const github = new FakeGitHub();
    github.afterPost = () => { github.comments.unshift({ id: 1, body: claimBody("c-cccccccc", hoursFromNow(3)), created_at: new Date(now.getTime() - 1000).toISOString(), author_association: "OWNER" }); };
    await expect(claimIssue({ repository, issue: 7, branch: "7-fix", provider: "claude", now }, github.run)).rejects.toThrow("another session claimed it first");
    expect(github.labels.has(claimLabel)).toBe(false);
    expect(github.calls.some((call) => call.includes(`repos/${repository}/issues/7/labels`))).toBe(false);
  });

  it("takes its comment back when the label can't be added", async () => {
    const github = new FakeGitHub();
    github.failLabelAdd = true;
    await expect(claimIssue({ repository, issue: 7, branch: "7-fix", provider: "claude", now }, github.run)).rejects.toThrow("add the in-progress label");
    expect(github.comments).toHaveLength(0);
  });

  it("leaves other sessions' expired comments when releasing", async () => {
    const github = new FakeGitHub();
    github.addComment(claimBody("c-aaaaaaaa", hoursFromNow(-1)), new Date(now.getTime() - 26 * 3_600_000).toISOString());
    const claim = await claimIssue({ repository, issue: 7, branch: "7-fix", provider: "claude", now, newId: () => "c-dddddddd" }, github.run);
    await releaseClaim({ repository, issue: 7, id: claim.id, now }, github.run);
    expect(github.comments.map((comment) => comment.body)).toEqual([claimBody("c-aaaaaaaa", hoursFromNow(-1))]);
    expect(github.labels.has(claimLabel)).toBe(false);
  });

  it("only counts a marker that opens the comment", () => {
    const quoted = `Example of the format:\n\n\`\`\`\n${claimBody("c-aaaaaaaa", hoursFromNow(2))}\n\`\`\``;
    expect(parseClaimComment({ id: 1, body: quoted, created_at: now.toISOString(), author_association: "OWNER" })).toBeUndefined();
  });

  it("reads claims past the first page of comments", async () => {
    const github = new FakeGitHub();
    for (let index = 0; index < 150; index += 1) github.addComment("chatter");
    github.labels.add(claimLabel);
    github.addComment(claimBody("c-eeeeeeee", hoursFromNow(4)));
    await expect(readClaimState({ repository, issue: 7 }, github.run, now)).resolves.toMatchObject({ state: "claimed", claim: { id: "c-eeeeeeee" } });
  });

  it("rejects a bad repository and options the command ignores", () => {
    for (const bad of ["../../etc", "../..", "./x", "owner/..", "owner/."]) expect(() => parseClaimArgs(["renew", bad, "7"])).toThrow("invalid repository");
    expect(parseClaimArgs(["status", "owner/repo.js", "7"]).repository).toBe("owner/repo.js");
    expect(() => parseClaimArgs(["claim", repository, "7", "--branch", "x", "--id", "c-aaaaaaaa"])).toThrow("claim does not take --id");
    expect(() => parseClaimArgs(["renew", repository, "7", "--branch", "x"])).toThrow("renew does not take --branch");
  });
});

describe("claimSessionIssue", () => {
  let harnessRoot: string;
  beforeEach(async () => { harnessRoot = await mkdtemp(join(tmpdir(), "session-claim-")); });
  afterEach(async () => { await rm(harnessRoot, { recursive: true, force: true }); });
  const options = () => ({ harnessRoot, repository, issue: 7, branch: "7-fix", provider: "claude", now });

  it("claims a free issue and renews its own claim on a rerun", async () => {
    const github = new FakeGitHub();
    await expect(claimSessionIssue(options(), github.run)).resolves.toMatchObject({ action: "claimed" });
    await expect(claimSessionIssue({ ...options(), now: new Date(now.getTime() + 3_600_000) }, github.run)).resolves.toMatchObject({ action: "renewed", claim: { expiresAt: hoursFromNow(25) } });
    expect(github.comments).toHaveLength(1);
  });

  it("stops setup when another session or the owner holds the issue", async () => {
    const other = new FakeGitHub();
    other.labels.add(claimLabel);
    other.addComment(claimBody("c-aaaaaaaa", hoursFromNow(3)));
    await expect(claimSessionIssue(options(), other.run)).rejects.toThrow(/issue 7 is already being worked: .*codex session.*ask the owner/);
    const byHand = new FakeGitHub();
    byHand.labels.add(claimLabel);
    await expect(claimSessionIssue(options(), byHand.run)).rejects.toThrow("claimed by hand");
  });
});
