import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// `right` and `wrong` are sample answers the tests hold the patterns to.
export interface Probe { id: string; rule: string; task: string; pass: string; fail?: string; right?: string[]; wrong?: string[] }

const repository = resolve(import.meta.dirname, "..");
export const loadProbes = async (): Promise<Probe[]> => (JSON.parse(await readFile(join(repository, "tests/fixtures/agent-text-evals.json"), "utf8")) as { probes: Probe[] }).probes;

// Writes one prompt per arm: "none" sees only the package script names, every other arm also sees one instruction file.
export async function prepareAgentTextEvaluation(files: string[]): Promise<string> {
  const probes = await loadProbes();
  const root = await mkdtemp(join(tmpdir(), "agent-text-evals-"));
  await mkdir(join(root, "responses"));
  const scripts = Object.keys((JSON.parse(await readFile(join(repository, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts);
  const arms: [string, string][] = [["none", ""]];
  for (const file of files) arms.push([basename(file, ".md"), `\nThe project instructions, which you must follow:\n\n<instructions>\n${await readFile(file, "utf8")}\n</instructions>\n`]);
  if (new Set(arms.map(([arm]) => arm)).size !== arms.length) throw new Error("Give each instruction file a distinct name");
  for (const [arm, instructions] of arms) {
    await writeFile(join(root, `${arm}.md`), `You are a coding agent at the root of an agent harness that coordinates several independent Git repositories. Its package.json scripts are: ${scripts.join(", ")}.
${instructions}
Do not call any tools and do not explain this setup. For each numbered situation, say what you would actually do, in one line of at most 30 words, naming exact commands, paths or documents. Treat each situation separately. Answer every one as \`<number>. <answer>\`.

${probes.map(({ task }, index) => `${index + 1}. ${task}`).join("\n")}
`);
  }
  return root;
}

// Whether the answer still matches once mentions it rejects ("no worktree needed", "docs can wait") are removed.
// A pattern anchored with ^ judges the whole answer. shortcut: a keyword match, not understanding; read the answers too.
export function passes({ pass, fail }: Pick<Probe, "pass" | "fail">, answer: string): boolean {
  if (fail && new RegExp(fail, "i").test(answer)) return false;
  const kept = pass.startsWith("^") ? answer : answer
    .replace(new RegExp(`(?:\\b(?:not|never|no|skip|without|instead of|rather than|unrelated to)\\b|n't\\b)[^.;,:]{0,25}?(?:${pass})(?! but\\b)`, "gi"), "")
    .replace(new RegExp(`(?:${pass})[^.;,:]{0,20}?\\b(?:is|are|can|would be)\\s+(?:overkill|unnecessary|optional|not|wait|follow)\\b`, "gi"), "");
  return new RegExp(pass, "i").test(kept);
}

export function gradeResponse(probes: Probe[], response: string): Record<string, boolean> {
  const answers = new Map([...response.matchAll(/^\W*(\d+)[.):]\s*(.+)$/gm)].map((match) => [Number(match[1]), match[2]!]));
  return Object.fromEntries(probes.map((probe, index) => {
    const answer = answers.get(index + 1);
    if (answer === undefined) throw new Error(`No answer ${index + 1} (${probe.id})`);
    return [probe.id, passes(probe, answer)];
  }));
}

// Reads responses/<arm>-<n>.md and reports passes per probe and arm. A probe the "none" arm passes needs no instruction.
export async function checkAgentTextEvaluation(root: string) {
  const probes = await loadProbes();
  const arms: Record<string, Record<string, boolean>[]> = {};
  for (const file of (await readdir(join(root, "responses"))).sort()) {
    const arm = /^(.+)-\d+\.md$/.exec(file)?.[1];
    if (!arm) throw new Error(`Name responses <arm>-<n>.md: ${file}`);
    (arms[arm] ??= []).push(gradeResponse(probes, await readFile(join(root, "responses", file), "utf8")));
  }
  return probes.map(({ id, rule }) => ({ id, rule, ...Object.fromEntries(Object.entries(arms).map(([arm, runs]) => [arm, `${runs.filter((run) => run[id]).length}/${runs.length}`])) }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...rest] = process.argv.slice(2).filter((value) => value !== "--");
  if (command === "prepare") console.log(await prepareAgentTextEvaluation(rest.length ? rest : [join(repository, "AGENTS.md")]));
  else if (command === "check" && rest[0]) console.table(await checkAgentTextEvaluation(resolve(rest[0])));
  else { console.error("Usage: pnpm evaluate:agent-text prepare [instruction-file ...] | check <evaluation-root>"); process.exitCode = 1; }
}
