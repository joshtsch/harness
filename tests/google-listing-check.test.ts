import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const script = "harness-skills/google-listing-check/check-report.mjs";
const rows = ["Profile status", "Completeness", "Categories", "Photos", "Reviews", "NAP consistency",
  "Maps spot-check", "Competitor snapshot", "Website basics"].map((check) => `| ${check} | ok |`).join("\n");
const report = `# Google listing check: Example Plumbing

## Your top 5 fixes

1. **A** – x.
2. **B** – x.
3. **C** – x. Ask every customer for an honest review.
4. **D** – x.
5. **E** – x.

## What we checked

| Check | Finding |
|---|---|
${rows}

Maps results vary by the searcher's location, so positions here are approximate.

## Your offer

**Google listing fix: $350** – fixes 1–4. Valid until 2026-12-16.
`;
const email = "Hi [First name],\n\nThe report is attached: [Loom link].\n";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

async function check(reportText: string, emailText = email) {
  const root = await mkdtemp(join(tmpdir(), "listing-check-"));
  roots.push(root);
  await writeFile(join(root, "report.md"), reportText);
  await writeFile(join(root, "email.md"), emailText);
  await writeFile(join(root, "checklist.md"), "- [ ] Review\n");
  const result = spawnSync(process.execPath, [script, root], { encoding: "utf8" });
  return { status: result.status, output: result.stdout + result.stderr };
}

describe("google-listing-check self-check", () => {
  it("passes a complete draft", async () => {
    expect(await check(report)).toMatchObject({ status: 0, output: expect.stringContaining("Google listing fix") });
  });

  it.each([
    ["a missing check row", report.replace("| Photos | ok |\n", ""), "Photos"],
    ["a second offer", report.replace("fixes 1–4.", "or a Website tune-up."), "exactly one offer"],
    ["no Maps caveat", report.replace("vary by the searcher's location", "are exact"), "Maps-results-vary"],
    ["an unfilled placeholder", report.replace("**A**", "**{{fix}}**"), "placeholder"],
    ["incentivized-review wording", report.replace("an honest review.", "a review for 10% off."), "incentivized"],
    ["a reviewer prize draw", report.replace("an honest review.", "an honest review.\nEnter reviewers into a draw for a $50 voucher."), "incentivized"],
    ["an empty check row", report.replace("| Photos | ok |", "| Photos |  |"), "empty check row"],
    ["an offer section naming no offer", report.replace("**Google listing fix: $350**", "**Fix package: $350**").replace("3. **C** – x.", "3. **C** – x. Our Google listing fix covers it."), "exactly one offer"],
    ["the care plan as the offer", report.replace("Valid until", "Add the care plan at $150/month. Valid until"), "care plan"],
    ["four fixes", report.replace("5. **E** – x.\n", ""), "4 top fixes"],
  ])("fails on %s", async (_case, text, message) => {
    expect(await check(text)).toMatchObject({ status: 1, output: expect.stringContaining(message) });
  });

  it("passes a fix that names another service beside one offer", async () => {
    expect((await check(report.replace("3. **C** – x.", "3. **C** – x. A new small business website can wait."))).status).toBe(0);
  });

  it("fails cleanly when the checklist is missing", async () => {
    const root = await mkdtemp(join(tmpdir(), "listing-check-"));
    roots.push(root);
    await writeFile(join(root, "report.md"), report);
    await writeFile(join(root, "email.md"), email);
    const result = spawnSync(process.execPath, [script, root], { encoding: "utf8" });
    expect(result).toMatchObject({ status: 1, stderr: "FAIL missing checklist.md\n" });
  });

  it("fails when a draft holds an email address", async () => {
    expect(await check(report, `Hi ${["someone", "example.com"].join("@")}\n`)).toMatchObject({ status: 1, output: expect.stringContaining("email address") });
  });
});
