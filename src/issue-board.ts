import type { IssueCommandRunner } from "./issue-tracker.js";
import type { ClaimTarget } from "./issue-claim.js";

/** The owner's board that claims are mirrored onto; see docs/agents/triage-labels.md#issue-claims. */
export const claimBoardTitle = "Portfolio Backlog";
export const claimBoardField = "Status";
export const inProgressStatus = "In Progress";

export type BoardResult =
  | { status: "moved"; from?: string; to: string }
  | { status: "unchanged"; current?: string }
  | { status: "skipped"; reason: string };

interface BoardItem {
  issueState: string;
  projectId: string;
  itemId: string;
  fieldId: string;
  options: { id: string; name: string }[];
  current?: string;
}

// Only a board owned by the signed-in account counts: anyone can add a public issue to a project of their own.
const itemQuery = `query($owner: String!, $name: String!, $number: Int!) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    issue(number: $number) {
      state
      projectItems(first: 50, includeArchived: false) {
        nodes {
          id
          project { id title owner { ... on User { login } ... on Organization { login } } field(name: "${claimBoardField}") { ... on ProjectV2SingleSelectField { id options { id name } } } }
          fieldValueByName(name: "${claimBoardField}") { ... on ProjectV2ItemFieldSingleSelectValue { name } }
        }
      }
    }
  }
}`;

const updateMutation = `mutation($project: ID!, $item: ID!, $field: ID!, $option: String!) {
  updateProjectV2ItemFieldValue(input: { projectId: $project, itemId: $item, fieldId: $field, value: { singleSelectOptionId: $option } }) { projectV2Item { id } }
}`;

const clearMutation = `mutation($project: ID!, $item: ID!, $field: ID!) {
  clearProjectV2ItemFieldValue(input: { projectId: $project, itemId: $item, fieldId: $field }) { projectV2Item { id } }
}`;

const sameName = (left: string, right: string) => left.trim().toLowerCase().replace(/[\s_-]+/g, " ") === right.trim().toLowerCase().replace(/[\s_-]+/g, " ");

class BoardSkip extends Error {}

function skipReason(output: string): string {
  if (/INSUFFICIENT_SCOPES|read:project|\bproject\b.*scope/i.test(output)) return "gh needs the project scope; run gh auth refresh -s project";
  if (/graphql/i.test(output) && /not available|not allowed|forbidden|disabled/i.test(output)) return "GitHub GraphQL is not available in this session";
  return (output.split("\n").find((line) => line.trim()) ?? "board request failed").trim().slice(0, 200);
}

/** Runs a GraphQL request. `partialUnder` names a field whose errors still leave the rest of `data` usable. */
async function graphql(run: IssueCommandRunner, query: string, variables: Record<string, string | number>, partialUnder?: string): Promise<unknown> {
  const args = ["api", "graphql", "-f", `query=${query}`];
  for (const [key, value] of Object.entries(variables)) args.push(typeof value === "number" ? "-F" : "-f", `${key}=${value}`);
  const result = await run("gh", args);
  const output = `${result.stderr}\n${result.stdout}`;
  let parsed: { data?: unknown; errors?: { message?: string; type?: string; path?: unknown[] }[] } | undefined;
  try {
    parsed = JSON.parse(result.stdout) as typeof parsed;
  } catch {
    parsed = undefined;
  }
  if (!parsed) throw new BoardSkip(result.code !== 0 ? skipReason(output) : "GitHub returned invalid JSON for the board request");
  // An item on a project this token can't read (another account's, or an SSO org's) errors under projectItems
  // while the rest of the answer, the owner's own board included, still comes back.
  const errors = parsed.errors ?? [];
  const blocking = errors.filter((error) => !(partialUnder && parsed!.data && Array.isArray(error.path) && error.path.includes(partialUnder)));
  if (blocking.length > 0) throw new BoardSkip(skipReason(blocking.map((error) => `${error.type ?? ""} ${error.message ?? ""}`).join("\n")));
  if (result.code !== 0 && errors.length === 0) throw new BoardSkip(skipReason(output));
  if (!parsed.data) throw new BoardSkip("GitHub returned no data for the board request");
  return parsed.data;
}

async function readBoardItem(target: ClaimTarget, run: IssueCommandRunner): Promise<BoardItem> {
  const [owner, name] = target.repository.split("/") as [string, string];
  const data = await graphql(run, itemQuery, { owner, name, number: target.issue }, "projectItems") as {
    viewer?: { login?: string };
    repository?: { issue?: { state?: string; projectItems?: { nodes?: { id?: string; project?: { id?: string; title?: string; owner?: { login?: string }; field?: { id?: string; options?: { id: string; name: string }[] } }; fieldValueByName?: { name?: string } | null }[] } } | null };
  };
  const issue = data?.repository?.issue;
  if (!issue) throw new BoardSkip(`issue ${target.issue} was not found`);
  const viewer = data?.viewer?.login;
  // The board may belong to the signed-in user or to the organization that owns the repository.
  const trustedOwners = new Set([viewer, owner].filter((login): login is string => Boolean(login)).map((login) => login.toLowerCase()));
  const node = issue.projectItems?.nodes?.find((candidate) => candidate?.project?.title === claimBoardTitle && trustedOwners.has(candidate.project.owner?.login?.toLowerCase() ?? ""));
  if (!node?.id || !node.project?.id) throw new BoardSkip(`the issue is not on your ${claimBoardTitle} board`);
  const field = node.project.field;
  if (!field?.id || !Array.isArray(field.options)) throw new BoardSkip(`the ${claimBoardTitle} board has no ${claimBoardField} field`);
  return {
    issueState: issue.state ?? "OPEN",
    projectId: node.project.id,
    itemId: node.id,
    fieldId: field.id,
    options: field.options,
    ...(node.fieldValueByName?.name ? { current: node.fieldValueByName.name } : {}),
  };
}

async function setStatus(item: BoardItem, option: { id: string }, run: IssueCommandRunner): Promise<void> {
  await graphql(run, updateMutation, { project: item.projectId, item: item.itemId, field: item.fieldId, option: option.id });
}

/** Moves a claimed issue to In Progress on the board. Never throws: the claim stands whatever the board says. */
export async function markInProgress(target: ClaimTarget, run: IssueCommandRunner): Promise<BoardResult> {
  try {
    const item = await readBoardItem(target, run);
    if (item.issueState !== "OPEN") return { status: "skipped", reason: "the issue is closed" };
    if (item.current && sameName(item.current, inProgressStatus)) return { status: "unchanged", current: item.current };
    const option = item.options.find((candidate) => sameName(candidate.name, inProgressStatus));
    if (!option) return { status: "skipped", reason: `the ${claimBoardTitle} board has no "${inProgressStatus}" ${claimBoardField} option; add it on the board` };
    await setStatus(item, option, run);
    return { status: "moved", ...(item.current ? { from: item.current } : {}), to: option.name };
  } catch (error) {
    if (error instanceof BoardSkip) return { status: "skipped", reason: error.message };
    return { status: "skipped", reason: (error as Error).message };
  }
}

/**
 * After a release, puts back the Status the issue had before its claim, if it is still In Progress.
 * `previous` is "" when the issue had no Status, which clears it, and undefined when it is unknown.
 * A closed issue is left to the board's own automation. Never throws.
 */
export async function restoreBoardStatus(target: ClaimTarget, previous: string | undefined, run: IssueCommandRunner): Promise<BoardResult> {
  try {
    const item = await readBoardItem(target, run);
    if (item.issueState !== "OPEN") return { status: "skipped", reason: "the issue is closed, so the board's own automation sets its Status" };
    if (!item.current || !sameName(item.current, inProgressStatus)) return { status: "unchanged", ...(item.current ? { current: item.current } : {}) };
    if (previous !== undefined && sameName(previous, inProgressStatus)) return { status: "unchanged", current: item.current };
    if (previous === undefined) return { status: "skipped", reason: `no earlier ${claimBoardField} was recorded on this machine; set it on the board` };
    if (previous === "") {
      await graphql(run, clearMutation, { project: item.projectId, item: item.itemId, field: item.fieldId });
      return { status: "moved", from: item.current, to: `no ${claimBoardField}` };
    }
    const option = item.options.find((candidate) => sameName(candidate.name, previous));
    if (!option) return { status: "skipped", reason: `the board no longer has the "${previous}" option; set it on the board` };
    await setStatus(item, option, run);
    return { status: "moved", from: item.current, to: option.name };
  } catch (error) {
    if (error instanceof BoardSkip) return { status: "skipped", reason: error.message };
    return { status: "skipped", reason: (error as Error).message };
  }
}

export function describeBoardResult(result: BoardResult): string {
  switch (result.status) {
    case "moved": return `Board: moved to ${result.to}${result.from ? ` from ${result.from}` : ""}.`;
    case "unchanged": return `Board: left at ${result.current ?? "no status"}.`;
    case "skipped": return `Board not updated: ${result.reason}.`;
  }
}
