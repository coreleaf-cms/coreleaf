import { describe, expect, it } from "vitest";
import {
  createAddressResolver,
  listenHost,
  normalizeAddress,
  rateLimitKey,
} from "./client-address.ts";

const headers =
  (values: Record<string, string>) =>
  (name: string): string | undefined =>
    values[name];

describe("normalizeAddress", () => {
  it("keeps IPv4, lowercases IPv6, and turns a mapped IPv4 into IPv4", () => {
    expect(normalizeAddress("203.0.113.7")).toBe("203.0.113.7");
    expect(normalizeAddress("2001:DB8::1")).toBe("2001:db8::1");
    expect(normalizeAddress("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(normalizeAddress("[::1]")).toBe("::1");
  });

  it("refuses what is not an IP", () => {
    for (const value of ["", "unknown", "203.0.113.7:443", "1.2.3", "<script>", undefined, null]) {
      expect(normalizeAddress(value)).toBeUndefined();
    }
  });
});

describe("createAddressResolver", () => {
  it("trusts no header by default", () => {
    const resolve = createAddressResolver(undefined);
    const forged = headers({ "cf-connecting-ip": "1.2.3.4", "x-forwarded-for": "1.2.3.4" });
    expect(resolve("198.51.100.9", forged)).toBe("198.51.100.9");
    expect(resolve("::ffff:198.51.100.9", forged)).toBe("198.51.100.9");
  });

  it('"tunnel": reads CF-Connecting-IP from loopback only', () => {
    const resolve = createAddressResolver("tunnel");
    const sent = headers({ "cf-connecting-ip": "2001:db8:1:2::7" });
    expect(resolve("127.0.0.1", sent)).toBe("2001:db8:1:2::7");
    expect(resolve("::1", sent)).toBe("2001:db8:1:2::7");
    expect(resolve("::ffff:127.0.0.1", sent)).toBe("2001:db8:1:2::7");
    // A forged header from an address that is not loopback is ignored.
    expect(resolve("10.0.0.5", sent)).toBe("10.0.0.5");
    // It never reads X-Forwarded-For.
    expect(resolve("127.0.0.1", headers({ "x-forwarded-for": "9.9.9.9" }))).toBe("127.0.0.1");
  });

  it("ignores a header that is not an IP, and uses the socket's address", () => {
    expect(
      createAddressResolver("tunnel")(
        "127.0.0.1",
        headers({ "cf-connecting-ip": "evil, 1.2.3.4" }),
      ),
    ).toBe("127.0.0.1");
    expect(
      createAddressResolver(["10.0.0.0/8"])(
        "10.0.0.2",
        headers({ "x-forwarded-for": "1.2.3.4, nope" }),
      ),
    ).toBe("10.0.0.2");
  });

  it("own proxies: reads X-Forwarded-For from the right, never trusting the leftmost", () => {
    const resolve = createAddressResolver(["10.0.0.0/8", "172.18.0.0/16"]);
    // The client forged "1.2.3.4"; the proxy appended the real address.
    const forged = headers({ "x-forwarded-for": "1.2.3.4, 203.0.113.7, 10.0.0.3" });
    expect(resolve("10.0.0.2", forged)).toBe("203.0.113.7");
    expect(resolve("10.0.0.2", headers({ "x-forwarded-for": "203.0.113.7" }))).toBe("203.0.113.7");
    // Every hop a proxy: the socket's address.
    expect(resolve("10.0.0.2", headers({ "x-forwarded-for": "10.0.0.9, 172.18.0.4" }))).toBe(
      "10.0.0.2",
    );
    // From an address that is not a listed proxy, the header is ignored.
    expect(resolve("198.51.100.9", forged)).toBe("198.51.100.9");
    // It never reads CF-Connecting-IP.
    expect(resolve("10.0.0.2", headers({ "cf-connecting-ip": "203.0.113.7" }))).toBe("10.0.0.2");
  });

  it("two visitors behind the same proxy get their own addresses", () => {
    const resolve = createAddressResolver("tunnel");
    expect(resolve("127.0.0.1", headers({ "cf-connecting-ip": "203.0.113.7" }))).not.toBe(
      resolve("127.0.0.1", headers({ "cf-connecting-ip": "203.0.113.8" })),
    );
  });
});

describe("rateLimitKey", () => {
  it("groups IPv6 by its /64, so a subscriber cannot rotate addresses", () => {
    expect(rateLimitKey("2001:db8:1:2::7")).toBe("2001:db8:1:2::/64");
    expect(rateLimitKey("2001:db8:1:2:ffff:aaaa:bbbb:cccc")).toBe("2001:db8:1:2::/64");
    expect(rateLimitKey("2001:db8:1:3::7")).toBe("2001:db8:1:3::/64");
    expect(rateLimitKey("::1")).toBe("0:0:0:0::/64");
    expect(rateLimitKey("64:ff9b::203.0.113.7")).toBe("64:ff9b:0:0::/64");
  });

  it("keeps IPv4 and anything else", () => {
    expect(rateLimitKey("203.0.113.7")).toBe("203.0.113.7");
    expect(rateLimitKey("visitor-1")).toBe("visitor-1");
    expect(rateLimitKey(undefined)).toBeUndefined();
  });
});

describe("listenHost", () => {
  it('listens on loopback with "tunnel", 127.0.0.1 by default', () => {
    expect(listenHost("tunnel", undefined)).toBe("127.0.0.1");
    for (const host of ["127.0.0.1", "::1", "localhost"])
      expect(listenHost("tunnel", host)).toBe(host);
  });

  it('refuses any other address with "tunnel", and says why and how to fix it', () => {
    for (const host of ["0.0.0.0", "::", "10.0.0.5", "203.0.113.7", "example.com"]) {
      expect(() => listenHost("tunnel", host)).toThrow(/forge a visitor's address.*Unset HOST/s);
    }
  });

  it("leaves HOST alone otherwise", () => {
    expect(listenHost(undefined, undefined)).toBeUndefined();
    expect(listenHost(["10.0.0.0/8"], "::")).toBe("::");
  });
});
