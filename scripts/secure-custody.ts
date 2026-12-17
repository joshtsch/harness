import { importRecoveryCustody, requireCustody, setupCustody } from "../src/custody-setup.js";
import { openCustodyStore } from "../src/custody-store.js";
import { runRecoveryDrill } from "../src/recovery-drill.js";
import { exportRecoveryIdentity, importRecoveryIdentity } from "../src/recovery-export.js";

const command = process.argv[2] === "--" ? process.argv[3] : process.argv[2];

async function run(): Promise<void> {
  if (!command || !["setup", "drill", "export", "import"].includes(command)) throw new Error("usage: secure-custody <setup|drill|export|import>");
  const store = openCustodyStore();
  if (command === "import") {
    const input = option("--input");
    const identity = option("--identity");
    if (!input || !identity || !process.argv.includes("--confirm-import")) throw new Error("usage: secure-custody import --input <export.age> --identity <age-identity> --confirm-import");
    await importRecoveryCustody(store, await importRecoveryIdentity(input, identity), process.argv.includes("--replace"));
    console.log("imported recovery custody note; run secure:custody -- drill before real-record access");
    return;
  }
  // Only setup creates keys: on an empty store, drill and export must not create a pair a later migration would conflict with.
  const custody = command === "setup" ? await setupCustody(store) : { created: false, ...await requireCustody(store) };
  if (command === "drill") await runRecoveryDrill(custody.primary, custody.recovery);
  if (command === "export") {
    const output = option("--output");
    const recipient = option("--recipient");
    if (!output || !recipient || !process.argv.includes("--confirm-export")) throw new Error("usage: secure-custody export --output <export.age> --recipient <age-recipient> --confirm-export");
    await exportRecoveryIdentity(custody.recovery, output, recipient);
  }
  console.log(command === "setup" && custody.created ? "created and verified primary/recovery custody notes" : `${command} passed`);
}

function option(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

run().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
