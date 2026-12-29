// Reads plugin.json with Node: kept out of the plugin's typecheck, like the map plugin's.
import { readdirSync, readFileSync } from "node:fs";
import {
  adminModulePaths,
  blockNodeDefinition,
  type ContentDocument,
  createBaseContentRegistry,
} from "@coreleaf/schema";
import {
  declaredPermissions,
  PluginManifestSchema,
  permissionScope,
} from "@coreleaf/schema/manifests";
import { describe, expect, it } from "vitest";
import plugin from "./index.ts";

const manifest = PluginManifestSchema.parse(
  JSON.parse(readFileSync(new URL("../plugin.json", import.meta.url), "utf8")),
);

describe("the forms plugin's manifest", () => {
  it("declares the block its module renders, which names a form by its id", () => {
    expect(Object.keys(manifest.blocks)).toEqual(Object.keys(plugin.blocks ?? {}));
    const registry = createBaseContentRegistry();
    const block = manifest.blocks["form"];
    if (block === undefined) throw new Error("The manifest has no form block");
    registry.registerNode(blockNodeDefinition("forms", "form", block));
    const document = (attrs: Record<string, unknown>): ContentDocument => ({
      type: "doc",
      version: 1,
      content: [{ type: "forms/form", attrs }],
    });
    const ready = document({ form: "0193b5c2-6f1a-7c3e-9a2b-1d4e5f607182" });
    expect(registry.documentSchema.safeParse(ready).success).toBe(true);
    expect(registry.publishProblems(ready)).toEqual([]);
    expect(registry.publishProblems(document({}))).toHaveLength(1);
  });

  it("asks for its tables, its settings, jobs, mail, its public form, its routes, the webhook's host and its admin pages only", () => {
    const { permissions } = manifest;
    expect(
      declaredPermissions(permissions).map((permission) => [
        permission,
        permissionScope(permissions, permission),
      ]),
    ).toEqual([
      ["tables", []],
      ["settings", []],
      ["api:routes", []],
      ["forms:public", []],
      ["http:fetch", ["setting webhookUrl"]],
      ["jobs", []],
      ["mail:send", []],
      ["admin:ui", []],
    ]);
    expect(manifest.capabilities.map((capability) => capability.name)).toEqual([
      "forms:manage",
      "forms:submissions",
    ]);
    // No webhook and no retention by default: nothing leaves the site, nothing is deleted.
    expect(manifest.settings.map((setting) => [setting.name, setting.default])).toEqual([
      ["webhookUrl", undefined],
      ["retentionDays", undefined],
    ]);
    expect(manifest.secrets.map((secret) => secret.name)).toEqual(["webhookSecret"]);
    expect(manifest.settingDescriptions["webhookUrl"]?.["es"]).toContain("datos personales");
  });

  it("keeps submissions with their form, deleted with it, and reads them by form and by date", () => {
    const submissions = manifest.tables["submissions"];
    expect(submissions?.indexes.map((index) => index.columns)).toEqual([["form", "id"], ["at"]]);
    expect(submissions?.foreignKeys).toEqual([
      {
        columns: ["form"],
        references: { table: "forms", columns: ["id"] },
        onDelete: "cascade",
      },
    ]);
  });

  it("lists every module its admin build makes, and nothing else", () => {
    const admin = manifest.admin;
    if (admin === undefined) throw new Error("The manifest has no admin code");
    expect(admin.pages.map((page) => [page.name, page.capability])).toEqual([
      ["forms", "forms:manage"],
      ["submissions", "forms:submissions"],
    ]);
    expect(Object.keys(admin.blockEditors)).toEqual(["form"]);
    const listed = adminModulePaths(admin).map((path) => path.replace(/^\.\/dist\/admin\//, ""));
    // vite.config.ts names them; the build runs before the tests.
    const built = readdirSync(new URL("../dist/admin", import.meta.url));
    expect([...listed].sort()).toEqual([...built].sort());
  });

  it("ships its island, built with Preact from the page's import map and nothing of the kit (ADR 0029)", () => {
    expect(manifest.assets).toContainEqual({
      path: "./dist/client/form.js",
      uses: { blocks: [], islands: ["forms-form"] },
    });
    const island = readFileSync(new URL("../dist/client/form.js", import.meta.url), "utf8");
    // Its bare imports are the import map's; the kit would bring Zod, as it did once through the view.
    const bare = [...island.matchAll(/\bfrom\s*["']([^"'./][^"']*)["']/g)].map((match) => match[1]);
    expect(new Set(bare)).toEqual(new Set(["preact", "preact/hooks"]));
    expect(island).not.toMatch(/ZodError|cms-plugin-kit/);
    expect(island.length).toBeLessThan(16_000);
  });

  it("runs the jobs its module defines, and a public form named submit", () => {
    expect(Object.keys(plugin.jobs ?? {})).toEqual(["webhook", "retention"]);
    expect(plugin.forms?.map((form) => form.name)).toEqual(["submit"]);
  });
});
