import { describe, expect, it } from "vitest";

import { isAllowed, parseAllowlist } from "../src/auth/allowlist";

describe("allowlist", () => {
  it("parses comma-separated ids with whitespace", () => {
    expect([...parseAllowlist(" 123, 456 ,")]).toStrictEqual([123, 456]);
  });

  it("rejects junk instead of silently ignoring it", () => {
    expect(() => parseAllowlist("123,osalmine")).toThrow(/invalid id/);
    expect(() => parseAllowlist("-1")).toThrow(/invalid id/);
  });

  it("fails closed when empty", () => {
    expect(isAllowed(123, parseAllowlist(""))).toBe(false);
    expect(isAllowed(123, parseAllowlist(undefined as string | undefined))).toBe(false);
  });

  it("only lets listed ids in", () => {
    const list = parseAllowlist("123");
    expect(isAllowed(123, list)).toBe(true);
    expect(isAllowed(124, list)).toBe(false);
  });
});
