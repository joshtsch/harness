export type SensitiveContentKind = "credential" | "private-key" | "email" | "phone";

export interface SensitiveContentFinding {
  kind: SensitiveContentKind;
  match: string;
}

const credentialPattern = /(?:api[_-]?key|service[_-]?role[_-]?key|service[_-]?key|access[_-]?key|secret|token|password|client[_-]?secret)\s*[:=]\s*["']?([A-Za-z0-9_./+=-]{12,})/i;
const privateKeyPattern = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/;
const tokenPattern = /\bsb_secret_[A-Za-z0-9_-]{16,}\b|\b(?:ghp|github_pat|xox[baprs])-[_A-Za-z0-9-]{10,}\b|\bAKIA[0-9A-Z]{16}\b|\bsk-[A-Za-z0-9]{20,}\b|\beyJ[A-Za-z0-9_-]{5,}\.eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/;
const emailPattern = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
// Whole domains reserved for documentation and testing (RFC 2606, RFC 6761) can never receive mail.
const reservedEmailDomainPattern = /(?:^|\.)(?:example\.(?:com|net|org)|example|test|invalid|localhost)$/i;
// What follows the "@" in a pnpm package patch filename: a full version, with an optional prerelease, then ".patch", which is not a real top-level domain.
const patchFilenamePattern = /^\d+\.\d+\.\d+(?:-[\da-z.-]+)?\.patch$/;
const phonePattern = /(?<![\w-])(?:\+?\d[\d .()-]{8,}\d)(?![\w-])/g;
// Dates (YYYY-MM-DD, DD-MM-YYYY or MM-DD-YYYY with - or /), 14-digit migration timestamps, 13-digit epoch-millisecond timestamps (2001-2286) and UUIDs are not phone numbers.
const notPhonePattern = /(?<![\w-])(?:1\d{12}|\d{4}-\d{2}-\d{2}|(?:0?[1-9]|[12]\d|3[01])([-/])(?:0?[1-9]|[12]\d|3[01])\1(?:19|20)\d{2}|(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?:[01]\d|2[0-3])[0-5]\d[0-5]\d|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?![\w-])/gi;
// Decimals with one dot, no leading-zero integer part and 4+ fraction digits (such as exact crypto quantities) are not phone
// numbers; the lookbehind keeps "+", dotted groups and a number after a dotless digit group or ")" flagged.
const decimalPattern = /(?<![\w+.()-]|(?<![\d.])\d+ |\) )-?(?:0|[1-9]\d*)\.\d{4,}(?![\w-]|\.\d)/g;
// Code such as "x / N) - M", with N and M whole numbers of up to 6 digits, is arithmetic. A name, "]" or a ")" that does not close a number must come before the
// sign, which keeps slashed phone numbers and comment or bullet markers flagged; so do a leading zero in either number and a further digit group after M.
// shortcut: all-number arithmetic, a bracket that ends in an addition or subtraction, and a second operation right after M are still flagged; allow those if real code
// needs them. A word, a slash, then an area code without its leading zero and a local number of up to 6 digits is missed; shorten the limit if one turns up.
const bracketedArithmeticPattern = /(?<=(?:[A-Za-z_$\]]|[^\d]\)) [*/%] )[1-9]\d{0,5}\) - [1-9]\d{0,5}(?![\w-]|[ .()-]*\d| ?[/–] ?\d)/g;
// Versions of 3+ dot-only segments, one of 5+ digits (caniuse-lite lockfile versions), and Chrome-style X.0.Y-N prereleases without a leading "+" are not phone numbers.
// shortcut: a bare dotted phone whose second group is 0 and that has an extension is missed; add context (such as a preceding "@") if one turns up.
const dottedVersionPattern = /^(?:\+?(?=[\d.]*\d{5})\d+(?:\.\d+){2,}|\d+\.0\.\d+-\d+(?:\.\d+)*)$/;
// SVG viewBox values (attribute, JSX, or object form) and path data d="..." inside a tag on the same line (attribute or JSX form), possibly JSON-escaped, are not phone numbers;
// nor is a line of a multi-line tag that starts with d="..." holding only path data (an M command, then path commands, numbers, signs, commas and dots).
const svgAttributePattern = /(?:viewBox\s*[=:]|(?<=<\w[^<>]*\s)d\s*=|^\s*d\s*=(?=\s*\{?["']m[mlhvcsqtaz\d\s,.+-]*["']))\s*\{?\\?["'][^"'\\]*/gi;

// A credential value, with the character before it, that is in full a CSS custom property name such as "--neutral-50": a lowercase word, then kebab-case words and short numbers.
// Case-sensitive, and an unquoted name must end its line or list item, so mixed-case strings, digit or hex groups and flags with a value stay flagged.
// shortcut: after "--", lowercase letters in groups of up to 20 (words or random) and short digit groups after a first word read as a name, and a value beside a bare
// flag (a quoted flag, a comma, then the value) is no longer caught through the flag; require a known token list if a real secret has one of those shapes.
const cssCustomPropertyValuePattern = /^(?:(["'])--[a-z]{1,20}(?:-(?:[a-z]{1,20}\d{0,2}|\d{1,4}[a-z]{0,2}))*\1(?!\s*[:=])|[\s:=]--[a-z]{1,20}(?:-(?:[a-z]{1,20}\d{0,2}|\d{1,4}[a-z]{0,2}))*(?=\s*(?:[,;)}\]]|$)))/;

// Drops the diff marker so it cannot join the line's first token, such as a date read as "+2026-...".
function addedLines(diff: string): string[] {
  return diff.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++")).map((line) => line.slice(1));
}

export function findSensitiveContent(diff: string): SensitiveContentFinding[] {
  const findings: SensitiveContentFinding[] = [];
  for (const line of addedLines(diff)) {
    if (privateKeyPattern.test(line)) findings.push({ kind: "private-key", match: "private key marker" });
    const credential = [...line.matchAll(new RegExp(credentialPattern, "gi"))]
      .find((match) => !cssCustomPropertyValuePattern.test(line.slice(match.index + match[0].length - match[1].length - 1)));
    if (credential) findings.push({ kind: "credential", match: credential[1] });
    const token = line.match(tokenPattern);
    if (token) findings.push({ kind: "credential", match: token[0] });
    for (const email of line.matchAll(emailPattern)) {
      const address = email[0].toLowerCase();
      const domain = address.slice(address.indexOf("@") + 1);
      // A second "@" right after the filename means the match swallowed the start of a real address.
      const patchFilename = patchFilenamePattern.test(domain) && line[email.index + email[0].length] !== "@";
      if (address !== "git@github.com" && !reservedEmailDomainPattern.test(domain) && !patchFilename) findings.push({ kind: "email", match: email[0] });
    }
    for (const phone of line.replace(svgAttributePattern, "").replace(notPhonePattern, "_").replace(decimalPattern, "_").replace(bracketedArithmeticPattern, "_").matchAll(phonePattern)) {
      if (!dottedVersionPattern.test(phone[0])) findings.push({ kind: "phone", match: phone[0] });
    }
  }
  return findings;
}

// Scans plain text, such as a publication body, by presenting every line as an added diff line.
export function findSensitiveText(text: string): SensitiveContentFinding[] {
  return findSensitiveContent(text.replace(/^/gm, "+"));
}
