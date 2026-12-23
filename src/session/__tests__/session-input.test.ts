import { describe, expect, it } from "vitest";
import { parseSessionArgs } from "../index.js";

describe("parseSessionArgs", () => {
  it("parses issue-bound sessions", () => {
    expect(parseSessionArgs(["--goal", "Prove session setup", "example-project", "11"])).toEqual({ projectList: "example-project", issueKey: "11", goal: "Prove session setup", overwriteEnvFiles: false });
    expect(parseSessionArgs(["--overwrite-env-files", "--goal", "Prove session setup", "example-project", "11"]).overwriteEnvFiles).toBe(true);
  });

  it("takes a base or a parallel reason, not both", () => {
    const rest = ["--goal", "Prove session setup", "example-project", "11"];
    expect(parseSessionArgs(["--base", "feature/base", ...rest])).toMatchObject({ projectList: "example-project", base: "feature/base" });
    expect(parseSessionArgs([...rest, "--parallel", "sign-in is broken on main"]).parallel).toBe("sign-in is broken on main");
    for (const args of [["--base", "a", "--parallel", "b", ...rest], [...rest, "--base"], ["--base", "a", "--base", "b", ...rest]]) expect(() => parseSessionArgs(args)).toThrow("Usage:");
    expect(() => parseSessionArgs(["--base", "a", "--goal", "g", "one,two", "11"])).toThrow("each project separately");
  });

  it("requires a real issue number", () => {
    expect(() => parseSessionArgs(["--goal", "Prove session setup", "example-project", "not-an-issue"])).toThrow("issue number");
    expect(() => parseSessionArgs(["--goal", "Prove session setup", "example-project", "0"])).toThrow("canonical positive");
    expect(() => parseSessionArgs(["--goal", "Prove session setup", "example-project", "011"])).toThrow("canonical positive");
    expect(() => parseSessionArgs(["--goal", "Prove session setup", "example-project", "--exploratory", "upgrade-deps"])).toThrow("open a tracker issue");
    expect(() => parseSessionArgs(["--goal", "Prove session setup", "example-project", "11", "extra"])).toThrow("Usage:");
    expect(() => parseSessionArgs(["--goal", "Prove session setup", "--refresh", "example-project", "11", "--refresh"])).toThrow("Usage:");
  });

  it("requires one explicit, bounded goal before session setup", () => {
    for (const args of [["example-project", "11"], ["--goal", "", "example-project", "11"], ["--goal", "first", "--goal", "second", "example-project", "11"]]) expect(() => parseSessionArgs(args)).toThrow();
    for (const goal of ["two\nlines", "ends with newline\n", "x".repeat(1001)]) expect(() => parseSessionArgs(["--goal", goal, "example-project", "11"])).toThrow("goal must be one");
    expect(() => parseSessionArgs(["--goal", ["token=", "abcdefghijklmnop"].join(""), "example-project", "11"])).toThrow("likely secrets or PII");
  });
});
