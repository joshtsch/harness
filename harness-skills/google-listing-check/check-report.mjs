#!/usr/bin/env node
// Self-check for a drafted listing-check folder: node check-report.mjs <folder>
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const CHECKS = [
  "Profile status",
  "Completeness",
  "Categories",
  "Photos",
  "Reviews",
  "NAP consistency",
  "Maps spot-check",
  "Competitor snapshot",
  "Website basics",
];
const OFFERS = ["Google listing fix", "Website tune-up", "New small business website"];
const REWARD = String.raw`(discount|gift|reward|coupon|prize|free|voucher|credit|draw|contest|raffle|incentive|\d+(%| percent) off|in exchange)`;
const REVIEW = String.raw`\breview(s|ers?)?\b`;
const INCENTIVE = new RegExp(String.raw`\b${REWARD}[^.\n]{0,60}${REVIEW}|${REVIEW}[^.\n]{0,60}\b${REWARD}`, "i");
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/;

const folder = process.argv[2];
if (!folder) {
  console.error("usage: check-report.mjs <listing-check folder>");
  process.exit(2);
}
const problems = [];
const missing = ["report.md", "email.md", "checklist.md"].filter((file) => !existsSync(join(folder, file)));
if (missing.length) {
  console.error(missing.map((file) => `FAIL missing ${file}`).join("\n"));
  process.exit(1);
}
const report = readFileSync(join(folder, "report.md"), "utf8");
const email = readFileSync(join(folder, "email.md"), "utf8");
const section = (heading) => report.split(`\n${heading}\n`)[1]?.split("\n## ")[0] ?? "";

for (const check of CHECKS) {
  if (!new RegExp(String.raw`^\| ${check} \| *[^|\s]`, "m").test(report)) problems.push(`report: missing or empty check row "${check}"`);
}
const fixes = section("## Your top 5 fixes");
const fixCount = (fixes.match(/^\d+\. /gm) ?? []).length;
if (fixCount !== 5) problems.push(`report: ${fixCount} top fixes, expected 5`);
const offerHeadings = (report.match(/^## Your offer$/gm) ?? []).length;
const offer = section("## Your offer").toLowerCase();
const offerNames = OFFERS.filter((name) => offer.includes(name.toLowerCase()));
if (offerHeadings !== 1 || offerNames.length !== 1) {
  problems.push(`report: expected exactly one offer, found ${offerHeadings} offer sections naming [${offerNames.join(", ")}]`);
}
if (/care plan|\/month/.test(offer)) problems.push("report: the care plan is never the matched offer");
if (!/vary by the searcher.s\s+location/.test(report)) problems.push("report: missing the Maps-results-vary note");
for (const [name, text] of [["report", report], ["email", email]]) {
  if (text.includes("{{")) problems.push(`${name}: unfilled {{placeholder}}`);
  const incentive = text.match(INCENTIVE);
  if (incentive) problems.push(`${name}: incentivized-review wording: "${incentive[0]}"`);
  const address = text.match(EMAIL);
  if (address) problems.push(`${name}: email address in a draft file: ${address[0]}`);
}

if (problems.length) {
  console.error(problems.map((problem) => `FAIL ${problem}`).join("\n"));
  process.exit(1);
}
console.log(`OK ${CHECKS.length} checks, 5 fixes, one offer (${offerNames[0]})`);
