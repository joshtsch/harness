#!/usr/bin/env tsx
import { attestLocalGates, harnessLocalGates, runStandardsCommand } from "../src/project-standards.js";

try {
  const path = process.cwd();
  const result = await attestLocalGates({
    path,
    defaultBranch: "main",
    validate: async () => {
      for (const [command, ...args] of harnessLocalGates) {
        if ((await runStandardsCommand(command, args, { cwd: path, env: process.env })).code !== 0) throw new Error(`${[command, ...args].join(" ")} failed; fix it before attesting`);
      }
      return harnessLocalGates.length;
    },
  });
  console.log(`attested: ${result.checks} checks passed locally on ${result.sha}; Harness quality skips them when LOCAL_GATES=allow`);
} catch (error) {
  console.error(error instanceof Error ? error.message : "attestation failed");
  process.exitCode = 1;
}
