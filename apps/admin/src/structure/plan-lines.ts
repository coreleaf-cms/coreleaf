import type { MigrationDryRun, TaxonomyDryRun } from "@coreleaf/sdk";

/**
 * A dry run as lines for people (D6 of phase 2 task 9): one per step, no
 * SQL. Each line is a message id of the `core` namespace with its values;
 * destructive lines need confirmation, problems keep "Apply" disabled.
 */
export interface PlanLine {
  message: string;
  values: Record<string, string | number>;
  tone: "change" | "destructive" | "notice" | "problem";
}

/** A removed option still in use, whose values need a target before applying. */
export interface UndecidedOption {
  field: string;
  value: string;
  rows: number;
}

const lineOf = (
  message: string,
  values: PlanLine["values"],
  tone: PlanLine["tone"] = "change",
): PlanLine => ({ message, values, tone });

export function migrationLines(
  dryRun: MigrationDryRun,
  renames: readonly { from: string; to: string }[],
): PlanLine[] {
  const lines: PlanLine[] = [];
  for (const { step, rows, failureCount, destructive, usage } of dryRun.preview?.steps ?? []) {
    const field = step.field ?? "";
    const tone = destructive ? "destructive" : "change";
    switch (step.op) {
      case "createIndex":
      case "dropIndex":
        lines.push(
          lineOf(step.op === "createIndex" ? "plan.createIndex" : "plan.dropIndex", { field }),
        );
        break;
      case "createTable":
        if (field === "") lines.push(lineOf("plan.createTables", {}));
        else lines.push(lineOf("plan.addField", { field }));
        break;
      case "addColumn":
        lines.push(lineOf("plan.addField", { field }));
        break;
      case "dropColumn":
      case "dropTable":
        lines.push(
          field === ""
            ? lineOf("plan.dropAll", { count: rows }, "destructive")
            : lineOf("plan.dropField", { field, count: rows }, "destructive"),
        );
        break;
      case "renameColumn":
      case "renameTable": {
        const rename = renames.find((r) => r.to === field);
        lines.push(
          lineOf(
            "plan.renameField",
            { from: rename?.from ?? String(step.from ?? ""), to: field, count: rows },
            tone,
          ),
        );
        break;
      }
      case "backfill":
      case "backfillJoin":
        lines.push(lineOf("plan.backfill", { field, count: rows }));
        break;
      case "convertColumn":
        lines.push(lineOf("plan.convert", { field, count: rows }, tone));
        if (failureCount > 0) {
          lines.push(lineOf("plan.convertFailures", { field, count: failureCount }, "problem"));
        }
        break;
      case "moveToJoinTable":
        lines.push(lineOf("plan.makeMultiple", { field, count: rows }, tone));
        break;
      case "replaceOptions":
        for (const change of step.changes ?? []) {
          const used = usage?.find((u) => u.value === change.from)?.rows ?? 0;
          if (change.to === undefined) {
            if (used > 0) {
              lines.push(
                lineOf(
                  "plan.optionUndecided",
                  { field, from: change.from, count: used },
                  "problem",
                ),
              );
            }
          } else if (change.to === null) {
            lines.push(
              lineOf(
                "plan.optionEmptied",
                { field, from: change.from, count: used },
                used > 0 ? "destructive" : "change",
              ),
            );
          } else {
            lines.push(
              // Moving values rewrites them: the server confirms it like a loss.
              lineOf(
                "plan.optionMoved",
                { field, from: change.from, to: change.to, count: used },
                used > 0 ? "destructive" : "change",
              ),
            );
          }
        }
        break;
      default:
        lines.push(lineOf("plan.otherStep", { op: step.op, count: rows }, tone));
    }
  }
  if (dryRun.routes !== undefined && dryRun.routes.changed > 0) {
    lines.push(lineOf("plan.urlsChange", { count: dryRun.routes.changed }, "destructive"));
  }
  for (const { field, entries } of dryRun.notices?.requiredWithoutValue ?? []) {
    lines.push(lineOf("plan.requiredWithoutValue", { field, count: entries }, "notice"));
  }
  for (const { taxonomy, assignments } of dryRun.notices?.hiddenAssignments ?? []) {
    lines.push(lineOf("plan.hiddenAssignments", { taxonomy, count: assignments }, "notice"));
  }
  for (const { field, message } of dryRun.preview?.plan.refusals ?? []) {
    lines.push(lineOf("plan.refusal", { field, problem: message }, "problem"));
  }
  return lines;
}

/** Removed options that entries use and that have no target yet. */
export function undecidedOptions(dryRun: MigrationDryRun): UndecidedOption[] {
  const found: UndecidedOption[] = [];
  for (const { step, usage } of dryRun.preview?.steps ?? []) {
    if (step.op !== "replaceOptions") continue;
    for (const change of step.changes ?? []) {
      const rows = usage?.find((u) => u.value === change.from)?.rows ?? 0;
      if (change.to === undefined && rows > 0) {
        found.push({ field: step.field ?? "", value: change.from, rows });
      }
    }
  }
  return found;
}

export function taxonomyLines(dryRun: TaxonomyDryRun, removing: boolean): PlanLine[] {
  const preview = dryRun.preview;
  const lines: PlanLine[] = [];
  if (removing) lines.push(lineOf("plan.taxonomyRemoved", {}, "destructive"));
  if (preview === undefined) return lines;
  if (preview.termsDeleted > 0) {
    lines.push(lineOf("plan.termsDeleted", { count: preview.termsDeleted }, "destructive"));
  }
  if (preview.termsLosingParent > 0) {
    lines.push(lineOf("plan.termsFlattened", { count: preview.termsLosingParent }, "destructive"));
  }
  if (lines.length === 0) lines.push(lineOf("plan.definitionOnly", {}));
  return lines;
}

/** Whether applying needs the destructive confirmation. */
export const needsConfirmation = (lines: readonly PlanLine[]) =>
  lines.some((line) => line.tone === "destructive");

/** Whether "Apply" stays disabled. */
export const blocked = (lines: readonly PlanLine[]) =>
  lines.some((line) => line.tone === "problem");
