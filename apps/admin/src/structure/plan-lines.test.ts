import type { MigrationDryRun } from "@coreleaf/sdk";
import { describe, expect, it } from "vitest";
import {
  blocked,
  migrationLines,
  needsConfirmation,
  taxonomyLines,
  undecidedOptions,
} from "./plan-lines.ts";

const step = (
  op: string,
  extra: Record<string, unknown> = {},
  counts: { rows?: number; failureCount?: number; destructive?: boolean } = {},
) => ({
  step: { op, ...extra },
  destructive: counts.destructive ?? false,
  rows: counts.rows ?? 0,
  failures: [],
  failureCount: counts.failureCount ?? 0,
});

type Step = ReturnType<typeof step> & { usage?: { value: string; rows: number }[] };

const dryRun = (steps: Step[], extra: Partial<MigrationDryRun> = {}) =>
  ({
    status: "planned",
    planHash: "h",
    preview: {
      plan: { refusals: [] },
      steps,
      destructive: steps.some((s) => s.destructive),
      problems: [],
      applicable: true,
    },
    ...extra,
  }) as MigrationDryRun;

describe("plan lines", () => {
  it("says what each step does, marking losses", () => {
    const lines = migrationLines(
      dryRun([
        step("addColumn", { field: "year" }),
        step("dropColumn", { field: "venue" }, { rows: 37, destructive: true }),
        step("renameColumn", { field: "place", from: "venue" }, { rows: 12 }),
        step("convertColumn", { field: "price" }, { rows: 5, failureCount: 2 }),
      ]),
      [{ from: "where", to: "place" }],
    );
    expect(lines.map((l) => [l.message, l.values, l.tone])).toEqual([
      ["plan.addField", { field: "year" }, "change"],
      ["plan.dropField", { field: "venue", count: 37 }, "destructive"],
      ["plan.renameField", { from: "where", to: "place", count: 12 }, "change"],
      ["plan.convert", { field: "price", count: 5 }, "change"],
      ["plan.convertFailures", { field: "price", count: 2 }, "problem"],
    ]);
    expect(needsConfirmation(lines)).toBe(true);
    expect(blocked(lines)).toBe(true);
  });

  it("asks where the values of a removed option in use go", () => {
    const run = dryRun([
      {
        ...step("replaceOptions", {
          field: "size",
          changes: [
            { from: "m" },
            { from: "l" },
            { from: "s", to: "small" },
            { from: "x", to: null },
          ],
        }),
        usage: [
          { value: "m", rows: 3 },
          { value: "l", rows: 0 },
          { value: "s", rows: 4 },
          { value: "x", rows: 1 },
        ],
      },
    ]);
    expect(undecidedOptions(run)).toEqual([{ field: "size", value: "m", rows: 3 }]);
    expect(migrationLines(run, []).map((l) => [l.message, l.tone])).toEqual([
      ["plan.optionUndecided", "problem"],
      ["plan.optionMoved", "destructive"],
      ["plan.optionEmptied", "destructive"],
    ]);
  });

  it("adds moved URLs, notices and refusals", () => {
    const run = dryRun([], {
      routes: { changed: 8, suffixed: 0, conflicts: [] },
      notices: {
        requiredWithoutValue: [{ field: "title", entries: 2 }],
        hiddenAssignments: [{ taxonomy: "tags", assignments: 3 }],
      },
    });
    if (run.preview !== undefined) {
      run.preview.plan.refusals = [{ field: "price", message: "Cannot change number to date" }];
    }
    expect(migrationLines(run, []).map((l) => [l.message, l.tone])).toEqual([
      ["plan.urlsChange", "destructive"],
      ["plan.requiredWithoutValue", "notice"],
      ["plan.hiddenAssignments", "notice"],
      ["plan.refusal", "problem"],
    ]);
  });

  it("describes taxonomy changes", () => {
    const preview = { termsLosingParent: 2, termsDeleted: 0, destructive: true };
    expect(taxonomyLines({ status: "planned", planHash: "h", preview }, false)).toEqual([
      { message: "plan.termsFlattened", values: { count: 2 }, tone: "destructive" },
    ]);
    const none = { termsLosingParent: 0, termsDeleted: 0, destructive: false };
    expect(taxonomyLines({ status: "planned", planHash: "h", preview: none }, false)).toEqual([
      { message: "plan.definitionOnly", values: {}, tone: "change" },
    ]);
  });
});
