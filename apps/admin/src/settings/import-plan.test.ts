import type { ConfigImportResponse } from "@coreleaf/sdk";
import { describe, expect, it } from "vitest";
import { importPlan, shortValue } from "./import-plan.ts";

const preview = (steps: unknown[], destructive = false) => ({
  plan: { refusals: [] },
  steps,
  destructive,
  problems: [],
  applicable: true,
});

const response = (extra: Partial<ConfigImportResponse> = {}): ConfigImportResponse => ({
  status: "planned",
  planHash: "abc",
  items: [],
  settings: [],
  notices: [],
  snapshot: null,
  ignored: [],
  ...extra,
});

describe("import plan", () => {
  it("leaves out unchanged definitions and says what the others do", () => {
    const plan = importPlan(
      response({
        items: [
          {
            kind: "collection",
            slug: "posts",
            action: "unchanged",
            destructive: false,
            problems: [],
          },
          {
            kind: "collection",
            slug: "notes",
            action: "update",
            destructive: true,
            problems: [],
            migration: preview(
              [
                {
                  step: { op: "dropColumn", field: "body" },
                  destructive: true,
                  rows: 3,
                  failures: [],
                  failureCount: 0,
                },
              ],
              true,
            ),
          },
          {
            kind: "taxonomy",
            slug: "genres",
            action: "remove",
            destructive: true,
            problems: [],
            taxonomy: { termsLosingParent: 0, termsDeleted: 4, destructive: true },
          },
        ],
      }),
    );
    expect(plan.hash).toBe("abc");
    expect(plan.items.map((item) => [item.slug, item.lines.map((line) => line.message)])).toEqual([
      ["notes", ["plan.dropField"]],
      ["genres", ["plan.taxonomyRemoved", "plan.termsDeleted"]],
    ]);
    expect(plan.destructive).toBe(true);
    expect(plan.blocked).toBe(false);
  });

  it("marks a destructive item without destructive lines, and blocks on problems", () => {
    const plan = importPlan(
      response({
        items: [
          { kind: "singleton", slug: "shop", action: "remove", destructive: true, problems: [] },
          {
            kind: "collection",
            slug: "books",
            action: "create",
            destructive: false,
            problems: ["Refers to a missing collection"],
          },
        ],
      }),
    );
    expect(plan.items[0]?.lines).toEqual([
      { message: "configFiles.destructive", values: {}, tone: "destructive" },
    ]);
    expect(plan.items[1]?.lines[0]).toMatchObject({ message: "plan.refusal", tone: "problem" });
    expect(plan.destructive).toBe(true);
    expect(plan.blocked).toBe(true);
  });

  it("lists setting changes, destructive when their effect is", () => {
    const plan = importPlan(
      response({
        settings: [
          { key: "siteName", from: "Old", to: "New" },
          {
            key: "posts.permalink",
            from: "/%slug%",
            to: "/%year%/%slug%",
            effect: { destructive: true, details: {} },
          },
        ],
      }),
    );
    expect(plan.settings.map((s) => [s.key, s.destructive])).toEqual([
      ["siteName", false],
      ["posts.permalink", true],
    ]);
    expect(plan.destructive).toBe(true);
  });

  it("shortens long values", () => {
    expect(shortValue(undefined)).toBe("—");
    expect(shortValue(["en", "es"])).toBe('["en","es"]');
    expect(shortValue("x".repeat(80))).toHaveLength(60);
  });
});
