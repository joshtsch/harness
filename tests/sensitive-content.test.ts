import { describe, expect, it } from "vitest";
import { findSensitiveContent } from "../src/sensitive-content.js";

describe("findSensitiveContent", () => {
  it("detects common credentials and private keys", () => {
    const findings = findSensitiveContent([
      `+const apiKey = "${["super", "secret", "api-key-value"].join("-")}";`,
      `+service_role_key: ${"fake-token.".repeat(4)}`,
      `+description: ${["sb_secret", "r".repeat(22), "12345678"].join("_")}`,
      `+unlabeled: ${["eyJfakeheader", "eyJfakepayload", "fakesignature"].join(".")}`,
      `+${["-----BEGIN RSA", "PRIVATE KEY-----"].join(" ")}`,
    ].join("\n"));

    expect(findings.map(({ kind }) => kind)).toEqual(["credential", "credential", "credential", "credential", "private-key"]);
  });

  it("detects likely personal contact data while allowing public repository emails", () => {
    const findings = findSensitiveContent([
      `+contact: ${["jane.doe", "acme-mail.io"].join("@")}`,
      `+call me at ${["416", "555", "0199"].join("-")}`,
      "+remote: git@github.com:example/project.git",
    ].join("\n"));

    expect(findings.map(({ kind }) => kind)).toEqual(["email", "phone"]);
  });

  it("allows only whole domains reserved for documentation and testing", () => {
    const at = (domain: string) => `+email: ${["someone", domain].join("@")}`;
    const reserved = ["example.com", "mail.example.org", "EXAMPLE.NET", "box.test", "site.example", "host.invalid", "dev.localhost"];
    const lookalikes = ["example.com.evil.org", "test.gmail.com", "myexample.com", "example.co", "attest.io", "xn--exmple-cua.com"];

    expect(findSensitiveContent(reserved.map(at).join("\n"))).toEqual([]);
    expect(findSensitiveContent(lookalikes.map(at).join("\n")).map(({ kind }) => kind)).toEqual(lookalikes.map(() => "email"));
  });

  it("allows package patch filenames, but not lookalike domains or an address beside one", () => {
    const at = (domain: string) => ["some-package", domain].join("@");
    const filenames = ["15.5.31.patch", "1.0.0-rc.1.patch", "2.0.0-beta-3.patch"].map(at);
    const lookalikes = ["15.5.31.patch.io", "mail.15.5.31.patch", "15.5.patch", "15.5.31.dispatch", "15.5.31.com", "patch.io", "acme.patch"].map(at);
    const address = ["jane.doe", "acme-mail.io"].join("@");

    expect(findSensitiveContent(filenames.map((name) => `+  path: patches/${name}`).join("\n"))).toEqual([]);
    expect(findSensitiveContent(lookalikes.map((email) => `+${email}`).join("\n"))).toEqual(lookalikes.map((match) => ({ kind: "email", match })));
    expect(findSensitiveContent(`+${filenames[0]} by ${address}, ${filenames[1]}`)).toEqual([{ kind: "email", match: address }]);
    expect(findSensitiveContent(`+${["some-package", "1.2.3-jane.patch", "acme-mail.io"].join("@")}`)).toHaveLength(1);
  });

  it("does not treat ISO dates as phone numbers", () => {
    const date = (day: string) => ["2026", "03", day].join("-");
    const findings = findSensitiveContent([
      `+## ${date("18")}`,
      `+version_date: "${date("18")}"`,
      `+(${date("18")} ${date("19")})`,
      `+call ${["416", "555", "0199"].join("-")} on ${date("18")}`,
    ].join("\n"));

    expect(findings.map(({ match }) => match)).toEqual([["416", "555", "0199"].join("-")]);
  });

  it("does not treat dates, migration timestamps or UUIDs as phone numbers", () => {
    const stamp = ["20261215", "120551"].join("");
    const findings = findSensitiveContent([
      `+${["2026", "11", "03"].join("-")},PAYPAL,12.00`,
      `+${["11", "25", "2026"].join("-")}`,
      `+${["25", "11", "2026"].join("-")},PAYPAL`,
      `+due ${["03", "11", "2026"].join("/")} or ${["11", "25", "2026"].join("/")}`,
      `+${stamp}`,
      `+run \`${stamp}\` first`,
      `+supabase/migrations/${stamp}_name.sql`,
      `+select '${["a8d59e35", "2742", "4bad", "a2c3", "18c33ed077ce"].join("-")}';`,
      `+select '${["00000000", "0000", "4000", "8000", `${"0".repeat(11)}1`].join("-")}'::uuid;`,
      `+${["00000000", "0000", "4000", "8000", `${"0".repeat(11)}1`].join("-")}`,
    ].join("\n"));

    expect(findings).toEqual([]);
  });

  it("flags phone numbers on diff-added lines and beside dates", () => {
    const phones = [
      ["+1", "416", "555", "0199"].join(" "),
      `(416) ${["555", "0199"].join("-")}`,
      ["416", "555", "0199"].join("-"),
      ["416", "555", "0199"].join("."),
      ["+44", "20", "7946", "0958"].join(" "),
    ];
    const findings = findSensitiveContent([
      ...phones.map((phone) => `+${phone}`),
      `+${["2026", "11", "03"].join("-")},${phones[2]}`,
      `+${["11", "25", "2026"].join("-")} ${phones[3]}`,
    ].join("\n"));

    // The match starts at the first digit, so "(416) ..." is reported without its "(".
    expect(findings.map(({ match }) => match)).toEqual([...phones, phones[2], phones[3]].map((phone) => phone.replace(/^\(/, "")));
  });

  it("does not treat dotted versions or SVG viewBox values as phone numbers", () => {
    const version = ["1", "0", "30001826"].join(".");
    const findings = findSensitiveContent([
      `+  caniuse-lite@${version}:`,
      `+    version: ${version}`,
      `+${version}`,
      `+<svg viewBox="${["0", "0", "200", "120"].join(" ")}">`,
      `+<svg viewBox="${["0", "0", "1024", "1024"].join(" ")}">`,
      `+<svg viewbox = '${["0", "0", "1200", "1200"].join(" ")}'>`,
      `+<svg viewBox={"${["0", "0", "1024", "1024"].join(" ")}"} />`,
      `+const icon = { viewBox: "${["0", "0", "1024", "1024"].join(" ")}" };`,
      `+${JSON.stringify(`<svg viewBox="${["0", "0", "1024", "1024"].join(" ")}">`)}`,
    ].join("\n"));

    expect(findings).toEqual([]);
  });

  it("does not treat prerelease versions, SVG path data or epoch-millisecond timestamps as phone numbers", () => {
    const prerelease = ["157", "0", "8090"].join(".") + "-0";
    const pathData = ["M12.5", "47.5Q12.5", "52", "30.5", "84.1Q33.1", "71.3", "26.3", "71.3Z"].join(" ");
    const when = ["1765", "300", "000", "000"].join("");
    const findings = findSensitiveContent([
      `+  example-bidi@${prerelease}(example-protocol@${["0", "0", "1534754"].join(".")}):`,
      `+    version: ${prerelease}`,
      `+<svg viewBox="0 0 100 100"><path fill="#000" d="${pathData}"/></svg>`,
      `+<path d = '${pathData}' />`,
      `+<path d={"${pathData}"} />`,
      `+${JSON.stringify(`<path d="${pathData}"/>`)}`,
      `+      d="${["M0", "0C-8-10-10-14-10-20a10", "10", "0", "0", "1", "20", "0c0", "6-2", "10-10", "20z"].join(" ")}"`,
      `+  d={"${pathData}"}`,
      `+      "when": ${when},`,
      `+${when}`,
    ].join("\n"));

    expect(findings).toEqual([]);
  });


  it("does not treat long decimals such as crypto quantities as phone numbers", () => {
    const decimals = [`0.${"0".repeat(12)}123`, `-0.${"0".repeat(12)}123`, ["12345678", "12345678"].join("."), ["123456", "7890"].join("."), `0.${"0".repeat(12)}123 0.${"0".repeat(12)}456`, [["52", "5200066"].join("."), ["13", "4049540"].join(".")].join(" "), `1.5 0.${"0".repeat(12)}123`];
    const findings = findSensitiveContent(decimals.map((decimal) => `+  quantity: ${decimal},`).join("\n"));

    expect(findings).toEqual([]);
  });

  it("flags phone numbers beside prerelease versions, SVG path data and epoch-millisecond timestamps", () => {
    const phone = ["415", "555", "0172"].join("-");
    const findings = findSensitiveContent([
      `+  example-bidi@${["157", "0", "8090"].join(".")}-0 call ${phone}`,
      `+<path d="${["M9", "61", "40.5", "62"].join(" ")}"/><text>${phone}</text>`,
      `+      "when": ${["1765", "300", "000", "000"].join("")}, "phone": "${phone}",`,
      `+${["415", "555", "0172"].join(".")}-1`,
      `+${["1", "415", "555"].join(".")}-0172`,
      `+Tel ${["+43", "1", "58801"].join(".")}-0`,
      `+Tel ${["+33", "1", "4567"].join(".")}-8901`,
      `+Tel ${["43", "1", "58801"].join(".")}-12`,
      `+id="${phone}"`,
      `+  d="${phone}"`,
      `+  data-d="M ${phone}"`,
      `+const d = "${phone}";`,
      `+${["4", "1765", "300", "000", "000"].join("")}`,
    ].join("\n"));

    expect(findings.map(({ match }) => match)).toEqual([
      phone,
      phone,
      phone,
      `${["415", "555", "0172"].join(".")}-1`,
      `${["1", "415", "555"].join(".")}-0172`,
      `${["+43", "1", "58801"].join(".")}-0`,
      `${["+33", "1", "4567"].join(".")}-8901`,
      `${["43", "1", "58801"].join(".")}-12`,
      phone,
      phone,
      phone,
      phone,
      ["4", "1765", "300", "000", "000"].join(""),
    ]);
  });


  it("flags phone numbers that look like decimals", () => {
    const phones = [
      ["555", "123", "4567"].join("."),
      ["+4930", "12345678"].join("."),
      `+1 ${["415", "5550172"].join(".")}`,
      `(415) ${["555", "01720"].join(".")}`,
      ["0301", "2345678"].join("."),
    ];
    const findings = findSensitiveContent(phones.map((phone) => `+call ${phone}.`).join("\n"));

    expect(findings.map(({ match }) => match)).toEqual(phones.map((phone) => phone.replace(/^\(/, "")));
  });

  it("still flags common phone formats", () => {
    const phones = [
      `+1 (415) ${["555", "0172"].join("-")}`,
      ["415", "555", "0172"].join("-"),
      ["415", "555", "0172"].join("."),
      ["+44", "20", "7946", "0958"].join(" "),
      ["415", "555", "0172"].join(""),
      ["030", "12345678"].join("."),
    ];
    const findings = findSensitiveContent(phones.map((phone) => `+call ${phone}.`).join("\n"));

    expect(findings.map(({ match }) => match)).toEqual(phones);
  });

  // The subtraction is joined here so this file's own diff passes the scan.
  const arithmetic = (subtrahend: string) => `Math.floor(Date.now() / ${["1000)", subtrahend].join(" - ")}`;

  it("does not treat subtracting from a bracketed expression as a phone number", () => {
    const findings = findSensitiveContent([
      `+const startedAt = ${arithmetic("60")};`,
      `+const startedAt = ${arithmetic("3600")};`,
      `+check(${arithmetic("3600")}, ${arithmetic("60")});`,
      `+const minutes = (${arithmetic("60")}) / 60;`,
      `+const left = (items[0] % ${["1000)", "60"].join(" - ")};`,
    ].join("\n"));

    expect(findings).toEqual([]);
  });

  it("flags phone numbers with a bracketed area code or spaced hyphens", () => {
    const phones = [
      `(415) ${["555", "0172"].join("-")}`,
      ["(415)", "555", "0172"].join(" - "),
      ["(415)", "5550172"].join(" - "),
      `+1 ${["(415)", "555", "0172"].join(" - ")}`,
      `+1 (415) ${["555", "0172"].join("-")}`,
      `1${["(415)", "555", "0172"].join(" - ")}`,
      ["415", "555", "0172"].join(" - "),
    ];
    const findings = findSensitiveContent(phones.map((phone) => `+call ${phone}.`).join("\n"));

    // The match starts at the first digit, so "(415) ..." is reported without its "(".
    expect(findings.map(({ match }) => match)).toEqual(phones.map((phone) => phone.replace(/^\(/, "")));
  });

  it("flags phone numbers with a slash inside brackets or after a marker", () => {
    const cases = [
      ["(home / ", "415)", ["555", "0172"].join(" - ")],
      ["(home / ", "415)", "5550172"],
      ["(home / ", "415)", "555 0172"],
      ["(home / ", "415)", "555-0172"],
      ["(home / ", "415)", "555", "/0172"],
      ["(home / ", "415)", "555", " / 0172"],
      ["(home / ", "415)", "555", "–0172"],
      ["(home / ", "030)", "123456"],
      ["(415 / ", "555)", "0172"],
      ["(415 / ", "555)", "1720"],
      ["(+49 / ", "30)", "123456"],
      ["((+49) / ", "30)", "123456"],
      ["(0 / ", "30)", "123456"],
      ["* ", "030)", "123456"],
      ["* ", "415)", "123456"],
      ["// ", "030)", "123456"],
    ];
    const findings = findSensitiveContent(cases.map(([before, area, local, after = ""]) => `+${before}${[area, local].join(" - ")}${after}`).join("\n"));

    expect(findings.map(({ match }) => match)).toEqual(cases.map(([, area, local]) => [area, local].join(" - ")));
  });

  it("flags only the phone number beside bracketed arithmetic", () => {
    const phone = ["415", "555", "0172"].join("-");
    const bracketed = `(415) ${["555", "0172"].join("-")}`;
    const findings = findSensitiveContent([
      `+const startedAt = ${arithmetic("60")}; // call ${phone}`,
      `+call("${phone}", ${arithmetic("3600")});`,
      `+const startedAt = ${arithmetic("60")}; // call ${bracketed}`,
    ].join("\n"));

    expect(findings.map(({ kind, match }) => [kind, match])).toEqual([["phone", phone], ["phone", phone], ["phone", bracketed.slice(1)]]);
  });

  it("does not treat CSS custom property names as credentials", () => {
    const [cream, sand, raised] = ["neutral-50", "neutral-100", "surface-raised-2xl"].map((name) => `--${name}`);
    const findings = findSensitiveContent([
      `+  { token: "${cream}", role: "Cream" },`,
      `+  { token: '${sand}', role: 'Sand' },`,
      `+  token: ${sand}`,
      `+  { token: ${raised} }`,
      `+<Swatch token="${raised}" role="Card" />`,
      `+{ token: "${cream}" }, { token: "${sand}" }`,
    ].join("\n"));

    expect(findings).toEqual([]);
  });

  it("still flags credentials that resemble or follow a CSS custom property name", () => {
    const name = `--${"neutral-50"}`;
    const secret = ["real", "looking", "Value", "42"].join("-");
    const flag = ["--password", "hunter2hunter2"].join("=");
    const values = [
      secret,
      flag,
      `--${["aB3", "xK9", "qL2", "mN7"].join("")}`,
      `--${["a8d59e35", "2742", "18c33ed077ce"].join("-")}`,
      `--${"k3j9x8q2".repeat(3)}`,
      `--${["1234", "5678", "9012", "3456"].join("-")}`,
      `--${["a1", "9f", "c3", "7b", "e4"].join("-")}`,
      `--${["ab12", "cd34", "ef56", "9012"].join("-")}`,
    ];
    const findings = findSensitiveContent([
      ...values.map((value) => `+token: "${value}"`),
      `+token: ${flag}`,
      `+token: "${name}", password: "${secret}"`,
      `+token: ${name}, password: ${secret}`,
      `+token: "${[name, "Xk9"].join("!")}"`,
      `+token: ${["--password-value", "hunter2"].join(" ")}`,
      `+token: "${name}": "${secret}"`,
    ].join("\n"));

    expect(findings).toEqual([...values, flag, secret, secret, name, "--password-value", name].map((match) => ({ kind: "credential", match })));
  });

  it("ignores removed lines from a staged diff", () => {
    expect(findSensitiveContent(`-const token = "${["old", "secret", "value"].join("-")}";`)).toEqual([]);
  });
});
