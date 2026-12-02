#!/usr/bin/env node
// Self-check for a drafted listing-check folder: node check-report.mjs <folder>
import { readFileSync } from "node:fs";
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
const REWARD = String.raw`(discount|gift|reward|coupon|prize|\d+% off|in exchange)`;
const INCENTIVE = new RegExp(String.raw`\b${REWARD}[^.\n]{0,60}\breviews?\b|\breviews?\b[^.\n]{0,60}${REWARD}`, "i");
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/;

const folder = process.argv[2];
if (!folder) {
  console.error("usage: check-report.mjs <listing-check folder>");
  process.exit(2);
}
const report = readFileSync(join(folder, "report.md"), "utf8");
const email = readFileSync(join(folder, "email.md"), "utf8");
const problems = [];

for (const check of CHECKS) {
  if (!report.includes(`| ${check} |`)) problems.push(`report: missing check row "${check}"`);
}
const fixes = report.split("## Your top 5 fixes")[1]?.split("\n## ")[0] ?? "";
const fixCount = (fixes.match(/^\d+\. /gm) ?? []).length;
if (fixCount !== 5) problems.push(`report: ${fixCount} top fixes, expected 5`);
const offerHeadings = (report.match(/^## Your offer$/gm) ?? []).length;
const offerNames = OFFERS.filter((name) => report.toLowerCase().includes(name.toLowerCase()));
if (offerHeadings !== 1 || offerNames.length !== 1) {
  problems.push(`report: expected exactly one offer, found ${offerHeadings} offer sections naming [${offerNames.join(", ")}]`);
}
if (!/vary by the searcher's location/.test(report)) problems.push("report: missing the Maps-results-vary note");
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
