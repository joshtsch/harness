#!/usr/bin/env tsx
import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { parseClaimArgs, runClaimCommand } from "../src/issue-claim-cli.js";

const run = (command: string, args: string[]) => new Promise<{ code: number; stdout: string; stderr: string }>((resolveResult) => {
  execFile(command, args, (error, stdout, stderr) => resolveResult({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr }));
});

try {
  await runClaimCommand(parseClaimArgs(process.argv.slice(2)), {
    harnessRoot: resolve("."),
    run,
    defaultProvider: process.env.HARNESS_AGENT_PROVIDER ?? "agent",
    log: (line) => console.log(line),
  });
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
