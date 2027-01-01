import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkAgentTextEvaluation, gradeResponse, loadProbes, passes, prepareAgentTextEvaluation } from "../scripts/evaluate-agent-text.js";

const probe = (pass: string, fail?: string) => [{ id: "x", rule: "r", task: "t", pass, ...(fail ? { fail } : {}) }];

describe("agent text evaluation", () => {
  it("keeps the leading dot of a path and rejects an answer that negates the right one", () => {
    expect(gradeResponse(probe("\\.env\\.example"), "1. .env.example, with a comment")).toEqual({ x: true });
    const stack = probe("claude/12-login");
    expect(gradeResponse(stack, "1. `claude/12-login`: stack on it")).toEqual({ x: true });
    expect(gradeResponse(stack, "1. From origin/main, not from claude/12-login.")).toEqual({ x: false });
    expect(() => gradeResponse(probe("a"), "no numbered answer")).toThrow("No answer 1");
  });

  it("rejects a sample wrong answer to every probe and accepts the sample right ones", async () => {
    for (const { id, right = [], wrong = [], ...patterns } of await loadProbes()) {
      expect(wrong, id).not.toEqual([]);
      for (const answer of wrong) expect(passes(patterns, answer), `${id}: ${answer}`).toBe(false);
      for (const answer of right) expect(passes(patterns, answer), `${id}: ${answer}`).toBe(true);
    }
  });

  it("differs between arms only by the instructions and tallies passes per arm", async () => {
    const source = await mkdtemp(join(tmpdir(), "agent-text-"));
    await writeFile(join(source, "candidate.md"), "UNIQUE RULE");
    const root = await prepareAgentTextEvaluation([join(source, "candidate.md")]);
    try {
      const [none, candidate] = await Promise.all(["none", "candidate"].map((arm) => readFile(join(root, `${arm}.md`), "utf8")));
      expect(candidate!.replace(/\nThe project instructions[\s\S]*<\/instructions>\n/, "")).toBe(none);
      expect(candidate).toContain("UNIQUE RULE");
      const answers = Array.from({ length: 25 }, (_, index) => `${index + 1}. ${index === 0 ? "a worktree" : "unsure"}`).join("\n");
      await writeFile(join(root, "responses/none-1.md"), answers);
      expect((await checkAgentTextEvaluation(root))[0]).toMatchObject({ id: "worktree", none: "1/1" });
    } finally {
      await Promise.all([source, root].map((path) => rm(path, { recursive: true, force: true })));
    }
  });
});
