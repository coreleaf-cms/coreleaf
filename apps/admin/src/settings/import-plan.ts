import {
  type ConfigImportResponse,
  MigrationDryRunSchema,
  TaxonomyDryRunSchema,
} from "@coreleaf/sdk";
import {
  blocked,
  migrationLines,
  needsConfirmation,
  type PlanLine,
  taxonomyLines,
} from "../structure/plan-lines.ts";

export interface ImportPlanItem {
  kind: "collection" | "singleton" | "taxonomy";
  slug: string;
  action: "create" | "update" | "remove" | "keep";
  lines: PlanLine[];
}

export interface ImportPlan {
  hash: string;
  /** Definitions that change, or that are kept without a file; unchanged ones are left out. */
  items: ImportPlanItem[];
  settings: { key: string; from: unknown; to: unknown; destructive: boolean }[];
  notices: string[];
  ignored: string[];
  /** Something removes or rewrites data: applying needs the confirmation. */
  destructive: boolean;
  /** Something cannot be applied as it is: "Apply" stays disabled. */
  blocked: boolean;
}

/**
 * An import's dry run as lines for people (D7 of phase 2 task 10), with the
 * same messages as a change made in Structure.
 */
export function importPlan(response: ConfigImportResponse): ImportPlan {
  const items: ImportPlanItem[] = [];
  for (const item of response.items) {
    if (item.action === "unchanged") continue;
    const lines: PlanLine[] = item.problems.map((problem) => ({
      message: "plan.refusal",
      values: { field: item.slug, problem },
      tone: "problem",
    }));
    if (item.kind === "taxonomy") {
      const dryRun = TaxonomyDryRunSchema.safeParse({
        status: "planned",
        planHash: response.planHash,
        ...(item.taxonomy !== undefined && { preview: item.taxonomy }),
      });
      if (dryRun.success) lines.push(...taxonomyLines(dryRun.data, item.action === "remove"));
    } else if (item.migration !== undefined) {
      const dryRun = MigrationDryRunSchema.safeParse({
        status: "planned",
        planHash: response.planHash,
        preview: item.migration,
        ...(item.routes !== undefined && { routes: item.routes }),
      });
      if (dryRun.success) lines.push(...migrationLines(dryRun.data, []));
    }
    if (item.destructive && !needsConfirmation(lines)) {
      lines.push({ message: "configFiles.destructive", values: {}, tone: "destructive" });
    }
    items.push({ kind: item.kind, slug: item.slug, action: item.action, lines });
  }
  const settings = response.settings.map((change) => ({
    key: change.key,
    from: change.from,
    to: change.to,
    destructive: change.effect?.destructive ?? false,
  }));
  const all = items.flatMap((item) => item.lines);
  return {
    hash: response.planHash,
    items,
    settings,
    notices: response.notices,
    ignored: response.ignored,
    destructive: needsConfirmation(all) || settings.some((s) => s.destructive),
    blocked: blocked(all),
  };
}

/** A setting's value, short, for a plan line. */
export function shortValue(value: unknown): string {
  if (value === undefined || value === null) return "—";
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > 60 ? `${text.slice(0, 59)}…` : text;
}
