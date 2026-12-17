import { openCustodyStore } from "../src/custody-store.js";
import { copyCustodyStore } from "../src/secure-record-custody.js";

// Owner-run (#350): copies custody notes and secure records from Bitwarden to 1Password and verifies them.
// Prints item names only. The Bitwarden copies stay until the owner confirms cleanup (#348).
async function run(): Promise<void> {
  const report = await copyCustodyStore(openCustodyStore("bitwarden"), openCustodyStore("1password"), { source: "Bitwarden (the source)", target: "1Password (the target)" });
  for (const label of report.copied) console.log(`copied ${label}`);
  for (const label of report.alreadyPresent) console.log(`already in 1Password: ${label}`);
  console.log(`verified ${report.verified.length} secure record(s) decrypt with both identities from 1Password`);
  console.log("The Bitwarden copies are unchanged. Remove them only after you confirm the 1Password copies (#348).");
}

run().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
