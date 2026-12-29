import { describe, expect, it } from "vitest";
import { parsePluginTables } from "./describe.ts";
import { planPluginTables } from "./plan.ts";
import { pluginSegment, segmentsClash } from "./segment.ts";

describe("pluginSegment", () => {
  it("is the package name in snake_case", () => {
    expect(pluginSegment("@acme/forms", [])).toBe("acme_forms");
    expect(pluginSegment("seo-tools", [])).toBe("seo_tools");
    expect(pluginSegment("@coreleaf/plugin-pages", [])).toBe("coreleaf_plugin_pages");
    expect(pluginSegment("3d-viewer", [])).toBe("p_3d_viewer");
  });

  it("cuts a long name to 24 characters with a short hash, the same for the same package", () => {
    const name = "@a-very-long-vendor/a-very-long-plugin-name";
    const segment = pluginSegment(name, []);
    expect(segment).toHaveLength(24);
    expect(segment).toMatch(/^averylongvendorave[0-9a-f]{6}$/);
    expect(pluginSegment(name, [])).toBe(segment);
  });

  it("adds the hash when another package already has the segment", () => {
    const first = pluginSegment("@acme/forms", []);
    const second = pluginSegment("acme-forms", [first]);
    expect(second).not.toBe(first);
    expect(second).toMatch(/^acmeforms[0-9a-f]{6}$/);
  });

  it("adds the hash when a segment followed by _ would start another", () => {
    expect(segmentsClash("acme", "acme_forms")).toBe(true);
    expect(segmentsClash("acme_forms", "acme")).toBe(true);
    expect(segmentsClash("acme", "acmeforms")).toBe(false);
    expect(pluginSegment("acme", ["acme_forms"])).toMatch(/^acme[0-9a-f]{6}$/);
    expect(pluginSegment("@acme/forms", ["acme"])).toMatch(/^acmeforms[0-9a-f]{6}$/);
  });
});

describe("planPluginTables", () => {
  const submissions = {
    columns: {
      id: { type: "uuid", notNull: true },
      form: { type: "text", notNull: true },
      email: { type: "text" },
    },
    primaryKey: ["id"],
    indexes: [{ columns: ["form"] }],
  } as const;
  const answers = {
    columns: { submission: { type: "uuid", notNull: true }, value: { type: "json" } },
    primaryKey: ["submission"],
    foreignKeys: [
      { columns: ["submission"], references: { table: "submissions", columns: ["id"] } },
    ],
  } as const;
  const tables = (input: Record<string, unknown>) => parsePluginTables(input as never);
  const ops = (previous: Record<string, unknown>, next: Record<string, unknown>) =>
    planPluginTables("acme_forms", tables(previous), tables(next)).steps.map((step) =>
      step.op === "createTable" ? `createTable ${step.table.name}` : `${step.op} ${step.field}`,
    );

  it("creates new tables, those a foreign key points to first", () => {
    expect(ops({}, { answers, submissions })).toEqual([
      "createTable cms_p_acme_forms_submissions",
      "createTable cms_p_acme_forms_answers",
    ]);
  });

  it("drops removed tables, those that point to others first", () => {
    expect(ops({ submissions, answers }, {})).toEqual([
      "dropTable answers",
      "dropTable submissions",
    ]);
  });

  it("adds nullable columns and indexes, and drops columns and indexes", () => {
    const next = {
      ...submissions,
      columns: {
        id: submissions.columns.id,
        form: submissions.columns.form,
        phone: { type: "text" },
      },
      indexes: [{ columns: ["form", "phone"], unique: true }],
    };
    expect(ops({ submissions }, { submissions: next })).toEqual([
      "dropIndex submissions",
      "dropColumn submissions.email",
      "addColumn submissions.phone",
      "createIndex submissions",
    ]);
  });

  it("refuses changes it does not migrate, naming them", () => {
    const plan = planPluginTables(
      "acme_forms",
      tables({ submissions, answers }),
      tables({
        submissions: {
          ...submissions,
          columns: {
            ...submissions.columns,
            email: { type: "integer" },
            total: { type: "decimal", decimals: 2, notNull: true },
          },
        },
        answers: { ...answers, primaryKey: ["submission", "value"] },
      }),
    );
    expect(plan.refusals).toEqual([
      {
        field: "submissions.email",
        message:
          'Changing the type, notNull or default of "submissions.email" is not supported: add a new column instead',
      },
      {
        field: "submissions.total",
        message:
          'A column added to the existing table "submissions" is notNull only with a default: "total"',
      },
      {
        field: "answers",
        message: 'Changing the primary or foreign keys of "answers" is not supported',
      },
    ]);
  });

  it("adds a notNull column with a constant default, and refuses changing a default", () => {
    const withDefault = {
      ...submissions,
      columns: { ...submissions.columns, state: { type: "text", notNull: true, default: "new" } },
    };
    expect(ops({ submissions }, { submissions: withDefault })).toEqual([
      "addColumn submissions.state",
    ]);
    const changed = {
      ...submissions,
      columns: { ...submissions.columns, state: { type: "text", notNull: true, default: "old" } },
    };
    expect(
      planPluginTables(
        "acme_forms",
        tables({ submissions: withDefault }),
        tables({ submissions: changed }),
      ).refusals.map((r) => r.field),
    ).toEqual(["submissions.state"]);
  });

  it("has nothing to do for the same declaration, and hashes it", () => {
    const plan = planPluginTables("acme_forms", tables({ submissions }), tables({ submissions }));
    expect(plan.steps).toEqual([]);
    expect(plan.previousHash).toBe(plan.nextHash);
  });
});
