import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { claimBoardTitle, markInProgress, restoreBoardStatus } from "../src/issue-board.js";
import { claimRecordPath, mirrorClaimToBoard, runClaimCommand } from "../src/issue-claim-cli.js";
import { claimLabel, renderClaimComment } from "../src/issue-claim.js";

const target = { repository: "joshtsch/harness", issue: 7 };
const options = [{ id: "opt-todo", name: "Todo" }, { id: "opt-ready", name: "Ready" }, { id: "opt-wip", name: "In Progress" }, { id: "opt-done", name: "Done" }];

/** A fake GitHub that answers the board's GraphQL and the claim module's REST calls for one issue. */
class FakeBoard {
  status: string | undefined = "Ready";
  onBoard = true;
  issueState = "OPEN";
  boardOptions = options;
  graphqlError?: { code: number; stderr: string; stdout?: string };
  /** Puts someone else's project of the same name ahead of the owner's. */
  impostor = false;
  /** Adds a project item the token can't read, which GitHub reports as a partial error. */
  unreadableItem = false;
  /** Who owns the Portfolio Backlog board; the repository owner here, an org in the org test. */
  boardOwner = "joshtsch";
  viewer = "joshtsch";
  labels = new Set<string>();
  comments: { id: number; body: string; created_at: string; author_association: string }[] = [];
  updates: string[] = [];

  run = async (command: string, args: string[]) => {
    const ok = (value: unknown) => ({ code: 0, stdout: JSON.stringify(value), stderr: "" });
    const field = (name: string) => args.find((arg, index) => ["-f", "-F"].includes(args[index - 1]!) && arg.startsWith(`${name}=`))?.slice(name.length + 1);
    if (args[1] === "graphql") {
      if (this.graphqlError) return { stdout: "", ...this.graphqlError };
      if (field("query")!.includes("clearProjectV2ItemFieldValue")) {
        this.status = undefined;
        this.updates.push("(cleared)");
        return ok({ data: { clearProjectV2ItemFieldValue: { projectV2Item: { id: "item-1" } } } });
      }
      if (field("query")!.startsWith("mutation")) {
        const option = this.boardOptions.find((candidate) => candidate.id === field("option"));
        this.status = option?.name;
        this.updates.push(option?.name ?? "?");
        return ok({ data: { updateProjectV2ItemFieldValue: { projectV2Item: { id: "item-1" } } } });
      }
      const nodes = [
        { id: "item-other", project: { id: "proj-other", title: "Side board", owner: { login: "joshtsch" }, field: { id: "f2", options: [] } }, fieldValueByName: null },
        ...(this.impostor ? [{ id: "item-fake", project: { id: "proj-fake", title: claimBoardTitle, owner: { login: "someone-else" }, field: { id: "f3", options: this.boardOptions } }, fieldValueByName: { name: "Todo" } }] : []),
        ...(this.onBoard ? [{ id: "item-1", project: { id: "proj-1", title: claimBoardTitle, owner: { login: this.boardOwner }, field: { id: "field-1", options: this.boardOptions } }, fieldValueByName: this.status ? { name: this.status } : null }] : []),
      ];
      const errors = this.unreadableItem ? [{ type: "FORBIDDEN", message: "Resource not accessible by integration", path: ["repository", "issue", "projectItems", "nodes", nodes.length] }] : undefined;
      if (this.unreadableItem) nodes.push(null as never);
      return ok({ data: { viewer: { login: this.viewer }, repository: { issue: { state: this.issueState, projectItems: { nodes } } } }, ...(errors ? { errors } : {}) });
    }
    const method = args[1] === "-X" ? args[2]! : "GET";
    const path = method === "GET" ? args[1]! : args[3]!;
    const base = `repos/${target.repository}/issues/7`;
    if (method === "GET" && path === base) return ok({ labels: [...this.labels].map((name) => ({ name })) });
    if (method === "GET" && path.startsWith(`${base}/comments`)) return ok(path.endsWith("page=1") ? this.comments : []);
    if (method === "GET" && path === `repos/${target.repository}/labels/${claimLabel}`) return ok({ name: claimLabel });
    if (method === "POST" && path === `${base}/labels`) { this.labels.add(claimLabel); return ok([]); }
    if (method === "DELETE" && path === `${base}/labels/${claimLabel}`) { this.labels.delete(claimLabel); return ok([]); }
    if (method === "POST" && path === `${base}/comments`) {
      const comment = { id: 100 + this.comments.length, body: field("body")!, created_at: "2026-12-18T12:00:00Z", author_association: "OWNER" };
      this.comments.push(comment);
      return ok({ id: comment.id });
    }
    const match = /issues\/comments\/(\d+)$/.exec(path);
    if (match && method === "DELETE") { this.comments = this.comments.filter((comment) => comment.id !== Number(match[1])); return ok({}); }
    return { code: 1, stdout: "", stderr: `unexpected call: ${args.join(" ")}` };
  };
}

describe("markInProgress", () => {
  it("moves the board item to In Progress and reports the Status it replaced", async () => {
    const board = new FakeBoard();
    await expect(markInProgress(target, board.run)).resolves.toEqual({ status: "moved", from: "Ready", to: "In Progress" });
    expect(board.status).toBe("In Progress");
  });

  it("leaves an item already In Progress", async () => {
    const board = new FakeBoard();
    board.status = "In Progress";
    await expect(markInProgress(target, board.run)).resolves.toEqual({ status: "unchanged", current: "In Progress" });
    expect(board.updates).toEqual([]);
  });

  it("skips, without throwing, when the board can't be used", async () => {
    const notOnBoard = new FakeBoard();
    notOnBoard.onBoard = false;
    await expect(markInProgress(target, notOnBoard.run)).resolves.toEqual({ status: "skipped", reason: `the issue is not on your ${claimBoardTitle} board` });
    const closed = new FakeBoard();
    closed.issueState = "CLOSED";
    await expect(markInProgress(target, closed.run)).resolves.toEqual({ status: "skipped", reason: "the issue is closed" });
    const noOption = new FakeBoard();
    noOption.boardOptions = options.filter((option) => option.name !== "In Progress");
    await expect(markInProgress(target, noOption.run)).resolves.toMatchObject({ status: "skipped", reason: expect.stringContaining('no "In Progress"') });
    const noScope = new FakeBoard();
    noScope.graphqlError = { code: 1, stderr: "", stdout: JSON.stringify({ errors: [{ type: "INSUFFICIENT_SCOPES", message: "Your token has not been granted the required scopes: ['read:project']" }] }) };
    await expect(markInProgress(target, noScope.run)).resolves.toEqual({ status: "skipped", reason: "gh needs the project scope; run gh auth refresh -s project" });
    const cloud = new FakeBoard();
    cloud.graphqlError = { code: 1, stderr: "GitHub GraphQL is not available from Claude Code sessions" };
    await expect(markInProgress(target, cloud.run)).resolves.toEqual({ status: "skipped", reason: "GitHub GraphQL is not available in this session" });
  });
});

describe("board identity", () => {
  it("ignores a project of the same name that another account owns", async () => {
    const board = new FakeBoard();
    board.impostor = true;
    await expect(markInProgress(target, board.run)).resolves.toEqual({ status: "moved", from: "Ready", to: "In Progress" });
    expect(board.status).toBe("In Progress");
    const onlyImpostor = new FakeBoard();
    onlyImpostor.impostor = true;
    onlyImpostor.onBoard = false;
    await expect(markInProgress(target, onlyImpostor.run)).resolves.toMatchObject({ status: "skipped" });
    expect(onlyImpostor.updates).toEqual([]);
  });
});

describe("partial answers and org boards", () => {
  it("still moves the owner's board when another project item can't be read", async () => {
    const board = new FakeBoard();
    board.unreadableItem = true;
    await expect(markInProgress(target, board.run)).resolves.toEqual({ status: "moved", from: "Ready", to: "In Progress" });
  });

  it("trusts a board owned by the organization that owns the repository", async () => {
    const orgTarget = { repository: "TschesDev/home", issue: 7 };
    const board = new FakeBoard();
    board.boardOwner = "TschesDev";
    await expect(markInProgress(orgTarget, board.run)).resolves.toEqual({ status: "moved", from: "Ready", to: "In Progress" });
    const elsewhere = new FakeBoard();
    elsewhere.boardOwner = "SomeOtherOrg";
    await expect(markInProgress(orgTarget, elsewhere.run)).resolves.toMatchObject({ status: "skipped" });
  });

  it("leaves an item In Progress when the claim found it there already", async () => {
    const board = new FakeBoard();
    board.status = "In Progress";
    await expect(restoreBoardStatus(target, "In Progress", board.run)).resolves.toEqual({ status: "unchanged", current: "In Progress" });
    expect(board.updates).toEqual([]);
  });
});

describe("restoreBoardStatus", () => {
  it("puts back the earlier Status on an open issue still In Progress", async () => {
    const board = new FakeBoard();
    board.status = "In Progress";
    await expect(restoreBoardStatus(target, "Ready", board.run)).resolves.toEqual({ status: "moved", from: "In Progress", to: "Ready" });
  });

  it("leaves a closed issue, a moved item and an unknown earlier Status alone", async () => {
    const closed = new FakeBoard();
    closed.status = "Done";
    closed.issueState = "CLOSED";
    await expect(restoreBoardStatus(target, "Ready", closed.run)).resolves.toMatchObject({ status: "skipped", reason: expect.stringContaining("closed") });
    const moved = new FakeBoard();
    moved.status = "In review";
    await expect(restoreBoardStatus(target, "Ready", moved.run)).resolves.toEqual({ status: "unchanged", current: "In review" });
    const unknown = new FakeBoard();
    unknown.status = "In Progress";
    await expect(restoreBoardStatus(target, undefined, unknown.run)).resolves.toMatchObject({ status: "skipped" });
    expect([closed, moved, unknown].flatMap((board) => board.updates)).toEqual([]);
  });
});

describe("pnpm claim with the board", () => {
  let harnessRoot: string;
  beforeEach(async () => { harnessRoot = await mkdtemp(join(tmpdir(), "claim-board-")); });
  afterEach(async () => { await rm(harnessRoot, { recursive: true, force: true }); });

  it("moves the issue to In Progress on claim and back on release", async () => {
    const board = new FakeBoard();
    const lines: string[] = [];
    const context = { harnessRoot, run: board.run, defaultProvider: "claude", now: new Date("2026-12-18T12:00:00Z"), log: (line: string) => lines.push(line) };
    await runClaimCommand({ command: "claim", repository: target.repository, issues: [7], branch: "claude/7-fix", json: false }, context);
    expect(board.status).toBe("In Progress");
    expect(JSON.parse(await readFile(claimRecordPath(harnessRoot, target), "utf8"))).toMatchObject({ previousStatus: "Ready" });
    expect(lines[0]).toContain("Board: moved to In Progress from Ready.");
    await runClaimCommand({ command: "release", repository: target.repository, issues: [7], json: false }, context);
    expect(board.status).toBe("Ready");
    expect(lines[1]).toContain("Board: moved to Ready from In Progress.");
  });

  it("clears the Status again when the issue had none", async () => {
    const board = new FakeBoard();
    board.status = undefined;
    const context = { harnessRoot, run: board.run, defaultProvider: "claude", now: new Date("2026-12-18T12:00:00Z"), log: () => {} };
    await runClaimCommand({ command: "claim", repository: target.repository, issues: [7], branch: "claude/7-fix", json: false }, context);
    expect(JSON.parse(await readFile(claimRecordPath(harnessRoot, target), "utf8"))).toMatchObject({ previousStatus: "" });
    await runClaimCommand({ command: "release", repository: target.repository, issues: [7], json: false }, context);
    expect(board.updates).toEqual(["In Progress", "(cleared)"]);
    expect(board.status).toBeUndefined();
  });

  it("leaves the board In Progress when another session still holds the issue", async () => {
    const board = new FakeBoard();
    const lines: string[] = [];
    const context = { harnessRoot, run: board.run, defaultProvider: "claude", now: new Date("2026-12-18T12:00:00Z"), log: (line: string) => lines.push(line) };
    await runClaimCommand({ command: "claim", repository: target.repository, issues: [7], branch: "claude/7-fix", json: false }, context);
    board.comments.push({ id: 900, body: renderClaimComment({ id: "c-bbbbbbbb", provider: "codex", branch: "codex/7-other", expiresAt: "2026-12-19T12:00:00Z" }), created_at: "2026-12-18T12:05:00Z", author_association: "OWNER" });
    await runClaimCommand({ command: "release", repository: target.repository, issues: [7], json: false }, context);
    expect(board.status).toBe("In Progress");
    expect(board.updates).toEqual(["In Progress"]);
    expect(lines[1]).toContain("left at In Progress for the session that still holds the issue");
  });

  it("says when the earlier Status could not be recorded", async () => {
    const board = new FakeBoard();
    await expect(mirrorClaimToBoard(join(harnessRoot, "missing", "\0bad"), target, { id: "c-aaaaaaaa", branch: "claude/7-fix", provider: "claude" }, board.run)).resolves.toContain("release won't put it back");
    expect(board.status).toBe("In Progress");
  });

  it("still claims when the board can't be reached", async () => {
    const board = new FakeBoard();
    board.graphqlError = { code: 1, stderr: "GitHub GraphQL is not available from Claude Code sessions" };
    const lines: string[] = [];
    await runClaimCommand({ command: "claim", repository: target.repository, issues: [7], branch: "claude/7-fix", json: false }, { harnessRoot, run: board.run, defaultProvider: "claude", now: new Date("2026-12-18T12:00:00Z"), log: (line) => lines.push(line) });
    expect(board.labels.has(claimLabel)).toBe(true);
    expect(lines[0]).toContain("Board not updated: GitHub GraphQL is not available in this session.");
  });
});
