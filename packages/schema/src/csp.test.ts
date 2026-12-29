import { describe, expect, it } from "vitest";
import { cspScope, cspSource } from "./csp.ts";

describe("cspSource (ADR 0049)", () => {
  it("gives the https origin of an address or a URL template, and nothing for an empty value", () => {
    expect(cspSource("https://tile.openstreetmap.org/{z}/{x}/{y}.png")).toEqual({
      ok: true,
      origin: "https://tile.openstreetmap.org",
    });
    expect(cspSource("https://tiles.example.org")).toEqual({
      ok: true,
      origin: "https://tiles.example.org",
    });
    expect(cspSource("https://api.example.org/v1/{z}/{x}/{y}?key=abc&style=light")).toEqual({
      ok: true,
      origin: "https://api.example.org",
    });
    for (const empty of ["", undefined, null]) {
      expect(cspSource(empty)).toEqual({ ok: true, origin: null });
    }
  });

  it.each([
    ["http://tile.example.org/{z}/{x}/{y}.png", "Use an https:// address"],
    ["tile.example.org/{z}/{x}/{y}.png", "Use an https:// address"],
    ["https://{s}.tile.example.org/{z}/{x}/{y}.png", "Use a host name"],
    ["https://*.example.org/x", "Use a host name"],
    ["https://Tile.Example.org/x", "Use a host name"],
    ["https://127.0.0.1/x", "Use a host name"],
    ["https://[::1]/x", "An address has no port"],
    ["https://localhost/x", "Use a host name"],
    ["https://tile.example.org:8443/x", "An address has no port"],
    ["https://user:pw@tile.example.org/x", "An address has no user"],
    ["https://tile.example.org; script-src *", "An address has no spaces"],
    ["https://tile.example.org;script-src", "An address has no spaces"],
    ["https://tile.example.org'", "An address has no spaces"],
    ["https://tile.example.org\r\nx-evil: 1", "An address has no spaces"],
    ["https://tile.example.org,https://evil.example", "An address has no spaces"],
    ["https://", "Use a host name"],
  ])("refuses %j", (value, message) => {
    const result = cspSource(value);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain(message);
  });

  it("refuses what is not a string, and a value too long", () => {
    expect(cspSource(42).ok).toBe(false);
    expect(cspSource(`https://tile.example.org/${"a".repeat(2048)}`).ok).toBe(false);
  });
});

describe("cspScope", () => {
  it("lists directive and setting pairs in the vocabulary's order", () => {
    expect(cspScope({ "connect-src": ["apiUrl"], "img-src": ["tileUrl", "logoUrl"] })).toEqual([
      "img-src tileUrl",
      "img-src logoUrl",
      "connect-src apiUrl",
    ]);
  });
});
