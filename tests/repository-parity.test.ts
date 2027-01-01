import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repository = resolve(import.meta.dirname, "..");
const read = (path: string) => readFile(join(repository, path), "utf8");

describe("repository parity", () => {
  it("keeps the harness and projects/ Claude settings in step", async () => {
    const harness = JSON.parse(await read(".claude/settings.json"));
    const projects = JSON.parse((await read("projects/.claude/settings.json")).replaceAll("$CLAUDE_PROJECT_DIR/../", "$CLAUDE_PROJECT_DIR/"));
    expect(projects.hooks).toEqual(harness.hooks);
    expect(projects.enabledPlugins).toEqual(harness.enabledPlugins);
    expect(projects.permissions.deny).toEqual(harness.permissions.deny.filter((rule: string) => !rule.includes(".secure-documents")));
  });

  it("documents every harness environment variable the code reads in .env.example", async () => {
    const example = await read(".env.example");
    const files = (await Promise.all(["src", "scripts"].map(async (root) => (await readdir(join(repository, root), { recursive: true })).map((path) => join(root, path))))).flat()
      .filter((path) => /\.(?:ts|mjs)$/.test(path) && !path.includes("__tests__"));
    const names = new Set((await Promise.all(files.map(read))).flatMap((source) => [...source.matchAll(/\benv(?:ironment)?\??\.(HARNESS_[A-Z0-9_]+)/g)].map((match) => match[1]!)));
    expect(names.size).toBeGreaterThan(5);
    // Set by the agent provider or by setup for child processes, not by the user.
    const provided = ["HARNESS_AGENT_PROVIDER"];
    expect([...names].filter((name) => !provided.includes(name) && !new RegExp(`^#? ?${name}=`, "m").test(example))).toEqual([]);
  });
});
