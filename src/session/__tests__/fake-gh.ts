/**
 * Source for a fake `gh` executable that answers the REST calls session setup makes: reading one
 * issue and claiming it (labels and comments), keeping claim state in a JSON file beside it.
 */
export function fakeGhScript(issue: object, stateFile: string): string {
  return `#!/usr/bin/env node
const { existsSync, readFileSync, writeFileSync } = require("node:fs");
const stateFile = ${JSON.stringify(stateFile)};
const issue = ${JSON.stringify(issue)};
const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : { labels: issue.labels.map((label) => label.name), comments: [], nextId: 1 };
const args = process.argv.slice(2);
if (args[0] === "api" && args[1] === "graphql") { process.stderr.write("GitHub GraphQL is not available from this test\\n"); process.exit(1); }
const method = args[1] === "-X" ? args[2] : "GET";
const path = method === "GET" ? args[1] : args[3];
const field = (name) => { const index = args.findIndex((arg, i) => args[i - 1] === "-f" && arg.startsWith(name + "=")); return index < 0 ? undefined : args[index].slice(name.length + 1); };
const out = (value) => { writeFileSync(stateFile, JSON.stringify(state)); process.stdout.write(JSON.stringify(value) + "\\n"); };
const issuePath = /^repos\\/[^/]+\\/[^/]+\\/issues\\/\\d+/.exec(path || "")?.[0];
if (method === "GET" && path === issuePath) out({ ...issue, labels: state.labels.map((name) => ({ name })) });
else if (method === "GET" && path.startsWith(issuePath + "/comments")) { const page = Number(/[?&]page=(\\d+)/.exec(path)?.[1] ?? "1"); out(state.comments.slice((page - 1) * 100, page * 100)); }
else if (method === "GET" && /\\/labels\\/[^/]+$/.test(path)) out({ name: "in-progress" });
else if (method === "POST" && path === issuePath + "/labels") { state.labels = [...new Set([...state.labels, field("labels[]")])]; out([]); }
else if (method === "DELETE" && /\\/issues\\/comments\\/\\d+$/.test(path)) { const id = Number(path.split("/").pop()); state.comments = state.comments.filter((comment) => comment.id !== id); out({}); }
else if (method === "POST" && path === issuePath + "/comments") { const comment = { id: state.nextId++, body: field("body"), created_at: new Date().toISOString(), author_association: "OWNER" }; state.comments.push(comment); out({ id: comment.id }); }
else { process.stderr.write("unexpected gh call: " + args.join(" ") + "\\n"); process.exit(1); }
`;
}
