import { resolve } from "node:path";
import { openCustodyStore } from "../src/custody-store.js";
import { migrateCustodyRecord } from "../src/secure-record-custody.js";
import { rootFromEnvironment } from "../src/secure-records.js";

function option(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

async function run(): Promise<void> {
  const input = option("--input");
  const recordId = option("--record-id");
  if (!input || !recordId || !process.argv.includes("--confirm-delete-plaintext")) {
    throw new Error("usage: secure-migrate --record-id <id> --input <plaintext-file> --confirm-delete-plaintext");
  }
  const root = rootFromEnvironment(resolve(import.meta.dirname, ".."));
  const configuredRecipients = process.env.HARNESS_SECURE_AGE_RECIPIENTS?.split(",").map((recipient) => recipient.trim()).filter(Boolean);
  await migrateCustodyRecord(openCustodyStore(), root, recordId, input, configuredRecipients);
  console.log(`migrated and verified ${recordId}; removed the confirmed plaintext source`);
}

run().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
