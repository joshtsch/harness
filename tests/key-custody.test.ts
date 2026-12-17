import { describe, expect, it } from "vitest";
import { parseCustodyIdentity, serializeCustodyIdentity } from "../src/key-custody.js";

describe("key custody", () => {
  it("round-trips a strict custody identity envelope", () => {
    const identity = { role: "recovery" as const, recipient: "age1recovery", identity: "AGE-SECRET-KEY-1..." };
    expect(parseCustodyIdentity(serializeCustodyIdentity(identity), "recovery")).toEqual(identity);
  });

  it("rejects a note whose role does not match its destination", () => {
    expect(() => parseCustodyIdentity(JSON.stringify({ format_version: 1, role: "primary", recipient: "age1", identity: "secret" }), "recovery")).toThrow("invalid recovery custody note");
  });
});
