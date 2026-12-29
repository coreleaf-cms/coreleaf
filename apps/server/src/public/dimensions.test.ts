import type { RunningVisitorDimension } from "@coreleaf/core";
import { describe, expect, it } from "vitest";
import { createDimensions, dimensionSuffix } from "./dimensions.ts";

const user = { id: "u1", role: "member" };

function setup(resolve: RunningVisitorDimension["resolve"], timeoutMs = 50) {
  let clock = 0;
  let calls = 0;
  const warnings: string[] = [];
  const dimension: RunningVisitorDimension = {
    plugin: "@acme/members",
    name: "acme-members:level",
    values: ["free", "pro"],
    anonymous: "free",
    resolve: (who) => {
      calls += 1;
      return resolve(who);
    },
  };
  const dimensions = createDimensions({
    running: () => [dimension],
    warn: (message) => warnings.push(message),
    ttlMs: 60_000,
    timeoutMs,
    now: () => clock,
  });
  return {
    dimensions,
    warnings,
    calls: () => calls,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

describe("visitor dimensions (ADR 0042)", () => {
  it("gives the anonymous value without asking the plugin", async () => {
    const { dimensions, calls } = setup(() => "pro");
    expect(await dimensions.valuesFor(null)).toEqual({
      values: new Map([["acme-members:level", "free"]]),
      failed: false,
    });
    expect(calls()).toBe(0);
  });

  it("asks the plugin once a minute per user: a changed level shows when that minute ends", async () => {
    let level = "pro";
    const { dimensions, calls, advance } = setup(() => level);
    const value = async () => (await dimensions.valuesFor(user)).values.get("acme-members:level");
    expect(await value()).toBe("pro");
    level = "free";
    advance(59_999);
    expect(await value()).toBe("pro");
    expect(calls()).toBe(1);
    advance(1);
    expect(await value()).toBe("free");
    expect(calls()).toBe(2);
    // Another user is asked for on its own.
    await dimensions.valuesFor({ id: "u2", role: "member" });
    expect(calls()).toBe(3);
    // An activation forgets every value.
    dimensions.clear();
    await value();
    expect(calls()).toBe(4);
  });

  it.each([
    ["throws", () => Promise.reject(new Error("the table is gone")), /the table is gone/],
    ["takes too long", () => new Promise<string>(() => {}), /did not answer within 0.05 s/],
    ["gives a value it did not declare", () => "gold", /"gold" is not one of its values/],
  ])(
    "uses the anonymous value, and says it failed, when the resolver %s",
    async (_l, resolve, message) => {
      const { dimensions, warnings, calls } = setup(resolve);
      expect(await dimensions.valuesFor(user)).toEqual({
        values: new Map([["acme-members:level", "free"]]),
        failed: true,
      });
      expect(warnings.join("\n")).toMatch(message);
      // Kept too: a broken resolver is not asked on every request.
      await dimensions.valuesFor(user);
      expect(calls()).toBe(1);
    },
  );

  it("adds to a key only the dimensions a page read, by name", () => {
    const values = new Map([
      ["a:level", "pro"],
      ["b:region", "eu"],
    ]);
    expect(dimensionSuffix([], values)).toBe("");
    expect(dimensionSuffix(["a:level"], values)).toBe(" [a:level=pro]");
    expect(dimensionSuffix(["a:level", "b:region"], values)).toBe(" [a:level=pro,b:region=eu]");
  });
});
