// Writes the docs' reference from the sources (ADR 0050): the permissions'
// vocabulary, the hooks, the core's settings, the CLI, the API's routes, and
// the JSON Schemas of `plugin.json` and `theme.json`, and the data a theme's
// templates see. Values come from the
// packages' public exports; descriptions from the doc comments beside them.
//
//   node --conditions=development scripts/reference.ts           writes the pages
//   node --conditions=development scripts/reference.ts --check   fails when they differ
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { BUILT_IN_SETTINGS, DATA_BLOCK_SCHEMAS, HOOK_TIMING } from "@coreleaf/core";
import {
  CONTENT_PACK_ENTRY_STATUSES,
  CONTENT_PACK_LIMITS,
  CONTENT_PACK_SETTINGS,
  ContentPackSchema,
  PERMISSIONS,
  THEME_FIELD_VALUES,
  THEME_NODE_ATTRS,
  ThemeDataSchema,
  ThemeErrorDataSchema,
  ThemeImageSchema,
} from "@coreleaf/schema";
import {
  PLUGIN_ICONS,
  PluginManifestSchema,
  PluginPermissionsSchema,
  ThemeManifestSchema,
} from "@coreleaf/schema/manifests";
import { API_ROUTES } from "@coreleaf/sdk";
import { z } from "zod";
import { DOCS_BASE, DOCS_SITE } from "../src/lib/links.ts";

const DOCS = join(import.meta.dirname, "..");
const ROOT = join(DOCS, "../..");
const PAGES = join(DOCS, "src/content/docs/reference");
const SCHEMAS = join(DOCS, "public/schemas");
/** The same schemas inside `coreleaf`, where a site's `$schema` points (ADR 0062). */
const PACKAGE_SCHEMAS = join(ROOT, "apps/server/schemas");
const REPOSITORY = "https://github.com/coreleaf-cms/coreleaf/blob/main";

type JsonSchema = {
  type?: string | string[];
  description?: string;
  $ref?: string;
  const?: unknown;
  enum?: unknown[];
  items?: JsonSchema;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
};

const source = (path: string) => readFileSync(join(ROOT, path), "utf8");

/** A link to an ADR by its number: the build fails when it is not there. */
function adr(number: number): string {
  const prefix = String(number).padStart(4, "0");
  const file = readdirSync(join(ROOT, "docs/adr")).find((name) => name.startsWith(`${prefix}-`));
  if (file === undefined) throw new Error(`ADR ${prefix} is not in docs/adr`);
  return `[ADR ${prefix}](${REPOSITORY}/docs/adr/${file})`;
}

/** The doc comments of a block of source, by the key that follows each one. */
function docComments(text: string, start: string, end: string): Map<string, string> {
  const from = text.indexOf(start);
  if (from === -1) throw new Error(`"${start}" is not in the source any more`);
  const block = text.slice(from, text.indexOf(end, from));
  const comments = new Map<string, string>();
  for (const [, body, key] of block.matchAll(/\/\*\*([\s\S]*?)\*\/\s*"?([\w.:$-]+)"?\s*:/g)) {
    if (body === undefined || key === undefined) continue;
    comments.set(
      key,
      body
        .split("\n")
        .map((line) => line.replace(/^\s*\*\s?/, "").trim())
        .filter((line) => line !== "")
        .join(" "),
    );
  }
  return comments;
}

/** A cell of a Markdown table. */
const cell = (text: string) => text.replaceAll("|", "\\|").replaceAll("\n", " ");
const code = (text: string) => `\`${text}\``;

/** A JSON Schema's type, as a reader says it. */
function typeOf(schema: JsonSchema): string {
  if (schema.const !== undefined) return code(JSON.stringify(schema.const));
  if (schema.enum !== undefined) return schema.enum.map((v) => code(JSON.stringify(v))).join(", ");
  const union = schema.anyOf ?? schema.oneOf;
  if (union !== undefined) return [...new Set(union.map(typeOf))].join(" or ");
  if (schema.type === "array") {
    return schema.items === undefined ? "list" : `list of ${typeOf(schema.items)}`;
  }
  if (schema.type === "object" && schema.properties !== undefined) {
    return `object with ${Object.keys(schema.properties).map(code).join(", ")}`;
  }
  if (Array.isArray(schema.type)) return schema.type.join(" or ");
  return schema.type ?? "any value";
}

const jsonSchemaOf = (schema: z.ZodType) =>
  z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as JsonSchema;

function page(
  title: string,
  description: string,
  order: number,
  from: string[],
  body: string,
): string {
  const sources = from.map((path) => `[${code(path)}](${REPOSITORY}/${path})`).join(", ");
  return [
    "---",
    // JSON strings are YAML strings: a colon in a description stays text.
    `title: ${JSON.stringify(title)}`,
    `description: ${JSON.stringify(description)}`,
    "sidebar:",
    `  order: ${order}`,
    "---",
    "",
    `:::note[Generated]`,
    `Written by \`pnpm --filter @coreleaf/docs reference\` from ${sources}. Do not edit it: change the source and run it again.`,
    ":::",
    "",
    body.trimEnd(),
    "",
  ].join("\n");
}

function permissionsPage(): string {
  const comments = docComments(
    source("packages/schema/src/manifest.ts"),
    "export const PluginPermissionsSchema",
    "satisfies Record<Permission",
  );
  const shape = jsonSchemaOf(PluginPermissionsSchema).properties ?? {};
  const rows = PERMISSIONS.map((permission) => {
    const scope = shape[permission];
    const scoped = scope === undefined || scope.const === true ? "—" : typeOf(scope);
    return `| ${code(permission)} | ${cell(scoped)} | ${cell(comments.get(permission) ?? "")} |`;
  });
  return page(
    "Permissions",
    "The closed vocabulary of what a plugin may do.",
    1,
    ["packages/schema/src/permissions.ts", "packages/schema/src/manifest.ts"],
    `A plugin declares what it may do under \`permissions\` in \`plugin.json\`; anything it does not declare is denied, and there are no wildcards. A permission without a scope takes \`true\`. The admin shows each one in words before a plugin is installed, and an update that adds one waits for approval. See ${adr(34)}.

| Permission | Scope | What it allows |
| --- | --- | --- |
${rows.join("\n")}`,
  );
}

function hooksPage(): string {
  const text = source("packages/core/src/hooks.ts");
  const comments = docComments(text, "export interface HookMap", "\n}\n");
  const kinds = new Map(
    [...text.matchAll(/"([\w:]+)":\s*(FilterHook|ActionHook)/g)].map(([, name, kind]) => [
      name,
      kind === "FilterHook" ? "filter" : "action",
    ]),
  );
  const rows = Object.entries(HOOK_TIMING).map(
    ([name, timing]) =>
      `| ${code(name)} | ${kinds.get(name) ?? ""} | ${timing.moment} | ${cell(comments.get(name) ?? "")} |`,
  );
  return page(
    "Hooks",
    "Every hook of the CMS: filters that change a value, actions that react to one.",
    2,
    ["packages/core/src/hooks.ts"],
    `A filter receives a value and returns it, changed or not; an action receives a payload and returns nothing. A \`before\` hook may reject the operation by throwing; an \`after\` hook runs once the change is committed, and its failures are logged without undoing it. Handlers run in priority order with a timeout, and an owner that keeps failing is disabled by the circuit breaker. See ${adr(8)}.

| Hook | Kind | Moment | What it is |
| --- | --- | --- | --- |
${rows.join("\n")}`,
  );
}

function settingsPage(): string {
  const comments = docComments(
    source("packages/schema/src/settings.ts"),
    "export const SiteSettingsSchema",
    "}))();",
  );
  const rows = BUILT_IN_SETTINGS.map((setting) => {
    const fallback =
      setting.default === undefined
        ? "set by the installer"
        : code(JSON.stringify(setting.default));
    const who = setting.capability === undefined ? "" : ` Needs ${code(setting.capability)}.`;
    return `| ${code(setting.key)} | ${cell(typeOf(jsonSchemaOf(setting.schema)))} | ${cell(fallback)} | ${cell(`${comments.get(setting.key) ?? ""}${who}`.trim())} |`;
  });
  return page(
    "Settings",
    "The core's site settings, their types and defaults.",
    3,
    ["packages/core/src/settings.ts", "packages/schema/src/settings.ts"],
    `The site's settings are changed in the admin, or set in \`cms.config.ts\` under \`settings\`, which locks them. Plugins add their own, as \`plugin.<package name>.<name>\`. See ${adr(10)} and ${adr(25)}.

| Setting | Type | Default | What it is |
| --- | --- | --- | --- |
${rows.join("\n")}`,
  );
}

/** The CLI's usage, as it prints it. */
function cliUsage(): string {
  const run = spawnSync(process.execPath, ["--conditions=development", "src/cli.ts"], {
    cwd: join(ROOT, "apps/server"),
    encoding: "utf8",
    env: { ...process.env, NO_COLOR: "1" },
  });
  const usage = `${run.stdout}${run.stderr}`.trim();
  if (!usage.startsWith("Usage:")) throw new Error(`The CLI did not print its usage:\n${usage}`);
  return usage;
}

function cliPage(): string {
  const usage = cliUsage();
  return page(
    "CLI",
    "The server's command line.",
    4,
    ["apps/server/src/cli.ts"],
    `The CLI runs on the server, with its database, as the system: \`pnpm --filter coreleaf cli <command>\` in the repository. Its usage, as it prints it:

\`\`\`text
${usage}
\`\`\``,
  );
}

function apiPage(): string {
  const groups = new Map<string, string[]>();
  for (const route of [...API_ROUTES].sort(
    (a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method),
  )) {
    const group = route.path.split("/")[2] ?? "";
    const rows = groups.get(group) ?? [];
    const summary =
      route.internal === true
        ? `**Internal**, for the admin; it may change in any version. ${route.summary}`
        : route.summary;
    rows.push(`| ${route.method} | ${code(route.path)} | ${cell(summary)} |`);
    groups.set(group, rows);
  }
  const sections = [...groups].map(
    ([group, rows]) =>
      `## ${code(`/api/${group}`)}\n\n| Method | Path | What it does |\n| --- | --- | --- |\n${rows.join("\n")}`,
  );
  return page(
    "API routes",
    "Every route of the admin's API, from its typed contract.",
    5,
    ["packages/sdk/src/api.ts", "packages/sdk/src/routes"],
    `The admin's API, as \`@coreleaf/sdk\` declares it: the server implements each contract once, and the admin calls it through the typed client. It uses the admin's session; the public read API for headless sites comes in phase 6.

${sections.join("\n\n")}`,
  );
}

function manifestsPage(): string {
  return page(
    "Manifests",
    "The JSON Schemas of plugin.json and theme.json.",
    6,
    ["packages/schema/src/manifest.ts"],
    `A plugin's \`plugin.json\` and a theme's \`theme.json\` are read and checked before any of their code runs. Their JSON Schemas, generated from the same Zod schemas the CMS checks them with, let an editor complete and check them as you type:

- [\`plugin.schema.json\`](${DOCS_BASE}/schemas/plugin.schema.json)
- [\`theme.schema.json\`](${DOCS_BASE}/schemas/theme.schema.json)

Both ship inside the \`coreleaf\` package, in \`schemas/\`, at the version the site runs: point the file's \`$schema\` at that copy, which works offline. From a theme in a site's \`themes/my-theme/\`:

\`\`\`json
{ "$schema": "../../node_modules/coreleaf/schemas/theme.schema.json" }
\`\`\`

The addresses above are for a theme or plugin with no site at hand. The CMS ignores the key. A JSON Schema cannot say everything the CMS checks (a setting's default within its own bounds, a permission's scope matching what the blocks declare): \`cli check\` runs every check.

## A plugin's icon

\`icon\` in \`plugin.json\` names how the Plugins screen shows it, from these icons of [lucide](https://lucide.dev/icons/). Any other name shows \`plug\`, and \`cli check\` warns:

${PLUGIN_ICONS.map((icon) => `\`${icon}\``).join(", ")}.`,
  );
}

/** A theme variable's type, as a template author says it: `nil`, `SafeHtml`. */
function liquidTypeOf(schema: JsonSchema): string {
  const options = schema.anyOf ?? [schema];
  const nullable = options.some(
    (option) =>
      option.type === "null" || (Array.isArray(option.type) && option.type.includes("null")),
  );
  const value = options.find((option) => option.type !== "null") ?? schema;
  let type: string;
  if (value.$ref !== undefined) type = "menu item";
  else if (value.type === "array" && value.items?.$ref !== undefined) type = "list of menu items";
  else if (value.type === "array" && value.items?.properties !== undefined)
    type = "list of objects";
  else if (value.properties !== undefined || value.type === "object") type = "object";
  else if (value.type === undefined && value.const === undefined && value.enum === undefined) {
    type = "`SafeHtml`";
  } else {
    const types = Array.isArray(value.type) ? value.type.filter((t) => t !== "null") : null;
    type = types === null ? typeOf(value) : types.join(" or ");
  }
  return nullable ? `${type} or \`nil\`` : type;
}

/** Every variable under a JSON Schema object, depth first, by its Liquid path. */
function variables(schema: JsonSchema, path: string, rows: string[]): void {
  const object = schema.anyOf?.find((option) => option.properties !== undefined) ?? schema;
  for (const [name, property] of Object.entries(object.properties ?? {})) {
    const at = `${path}.${name}`;
    rows.push(
      `| ${code(at)} | ${cell(liquidTypeOf(property))} | ${cell(property.description ?? "")} |`,
    );
    const nested = property.anyOf?.find((option) => option.properties !== undefined) ?? property;
    if (nested.properties !== undefined) variables(nested, at, rows);
  }
}

/** The core's Liquid filters, from their doc comments in the render package (ADR 0058). */
function liquidFilters(): string[] {
  const text = readFileSync(join(ROOT, "packages/render/src/liquid/filters.ts"), "utf8");
  const rows: string[] = [];
  for (const [, body] of text.matchAll(/\/\*\*([\s\S]*?)\*\//g)) {
    const words = (body ?? "")
      .split("\n")
      .map((line) => line.replace(/^\s*\*\s?/, "").trim())
      .filter((line) => line !== "")
      .join(" ");
    const name = /^`\{\{[^`]*?\| (\w+)/.exec(words)?.[1];
    if (name !== undefined) rows.push(`| ${code(name)} | ${cell(words)} |`);
  }
  if (rows.length === 0) throw new Error("No filter's doc comment in the render package");
  return rows.sort();
}

/** The tags a theme may use and the engine's limits, from the render package's source. */
function liquidEngine(): { tags: string[]; limits: string[] } {
  const text = readFileSync(join(ROOT, "packages/render/src/liquid/engine.ts"), "utf8");
  const from = text.indexOf("export const THEME_TAGS = [");
  if (from === -1) throw new Error("THEME_TAGS is not in the render package any more");
  const list = text.slice(from, text.indexOf("] as const", from));
  const tags = [...list.matchAll(/^\s*"([^"]+)",/gm)].map(([, tag]) => code(tag ?? ""));
  const limits = [...docComments(text, "export const THEME_LIMITS", "} as const")].map(
    ([name, words]) => {
      const value = new RegExp(`${name}: ([\\d_]+)`).exec(text)?.[1]?.replaceAll("_", " ") ?? "";
      return `| ${code(name)} | ${value} | ${cell(words)} |`;
    },
  );
  return { tags, limits };
}

/** A data block's queries and filters, from the core's schemas (ADR 0058). */
function dataBlock(): { queries: string[]; filters: string[] } {
  const options = (schema: z.ZodType) => {
    const json = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as JsonSchema;
    return json.anyOf ?? json.oneOf ?? [json];
  };
  const queries = options(DATA_BLOCK_SCHEMAS.query).map((query) => {
    const [first, ...rest] = Object.entries(query.properties ?? {});
    const [kind, property] = first ?? ["", undefined];
    const named = rest
      .map(([name, option]) => `${code(name)}: ${option.description ?? ""}`)
      .join("; ");
    return `| ${code(`{ "${kind}": … }`)} | ${cell(`${query.description ?? ""}. ${code(kind)}: ${property?.description ?? ""}`)} | ${cell(named === "" ? "none" : named)} |`;
  });
  const filters = options(DATA_BLOCK_SCHEMAS.filter).map((filter) => {
    const op = String(filter.properties?.["op"]?.const ?? "");
    const keys = Object.keys(filter.properties ?? {})
      .filter((key) => key !== "op")
      .map(code)
      .join(", ");
    return `| ${code(op)} | ${keys} | ${cell(filter.description ?? "")} |`;
  });
  return { queries, filters };
}

function themeDataPage(): string {
  const data = z.toJSONSchema(ThemeDataSchema, {
    io: "output",
    unrepresentable: "any",
  }) as JsonSchema;
  const rows: string[] = [];
  for (const [name, property] of Object.entries(data.properties ?? {})) {
    rows.push(
      `| ${code(name)} | ${cell(liquidTypeOf(property))} | ${cell(property.description ?? "")} |`,
    );
    // `post` is `page` again: its variables are not listed twice.
    if (name !== "post") variables(property, name, rows);
  }
  const image: string[] = [];
  variables(jsonSchemaOf(ThemeImageSchema), "image", image);
  const errorPage: string[] = [];
  for (const [name, property] of Object.entries(
    jsonSchemaOf(ThemeErrorDataSchema).properties ?? {},
  )) {
    errorPage.push(
      `| ${code(name)} | ${cell(liquidTypeOf(property))} | ${cell(property.description ?? "")} |`,
    );
    variables(property, name, errorPage);
  }
  const values = Object.entries(THEME_FIELD_VALUES).map(
    ([type, value]) => `| ${code(type)} | ${cell(value)} |`,
  );
  const nodes = Object.entries(THEME_NODE_ATTRS).map(([type, schema]) => {
    const attrs = Object.entries(jsonSchemaOf(schema).properties ?? {})
      .map(([name, attr]) => `${code(name)}: ${attr.description ?? liquidTypeOf(attr)}`)
      .join("; ");
    return `| ${code(type)} | ${cell(attrs === "" ? "none" : attrs)} |`;
  });
  const filters = liquidFilters();
  const engine = liquidEngine();
  const block = dataBlock();
  return page(
    "Theme data",
    "What a theme's Liquid templates see: every variable, its type and what it holds.",
    7,
    [
      "packages/schema/src/theme-data.ts",
      "packages/core/src/liquid-theme.ts",
      "packages/render/src/liquid/filters.ts",
      "packages/render/src/liquid/engine.ts",
    ],
    `A theme's templates see plain data, every name in snake_case: a field named \`featuredImage\` is \`page.fields.featured_image\`. A value marked \`SafeHtml\` is HTML the core rendered, printed as it is; everything else is escaped. \`cms check\` warns about a variable that is not here. See ${adr(58)}.

## Variables

| Variable | Type | What it is |
| --- | --- | --- |
${rows.join("\n")}

The results of a template's own queries, declared in its \`{% data %}\` block, are there too, by the names the block gives them.

## Data block

A template's \`{% data %}\` block, first in the file, is one JSON object: each key is the name the template reads, each value a query, its kind as its first key. Names of fields are in snake_case. A template declares 10 queries at most, the layout as many, and one of them all may be paginated. \`cms check\` checks the block's shape; a field the site's collection does not have, or cannot filter on, makes the query empty, with a notice in Settings › System.

| Query | What it gives | Options |
| --- | --- | --- |
${block.queries.join("\n")}

### Filters

An \`entries\` query's \`filters\`, each \`{ "field": …, "op": … }\` with the keys of its operator. \`any\`, \`range\` and \`boolean\` need a field marked filterable in the collection, as a listing's filters do (${adr(32)}). \`"to": "page"\` in a template that never shows an entry (\`home\`, \`archive\`, \`taxonomy\`, \`404\`, \`500\`) is refused by \`cms check\`.

| \`op\` | Keys | What matches |
| --- | --- | --- |
${block.filters.join("\n")}

## The error page

\`templates/500.liquid\`, when a theme has one, is the page a failed render answers with. It receives far less than a page: when a page failed because of its own data, its error page cannot depend on that data. So it gets no \`page\`, \`listing\`, \`menus\` nor \`settings\`, its \`{% data %}\` block is never run, no layout wraps it, and an island in it never mounts. \`cms check\` warns of any other variable it reads, also through a part's parameters. If it fails too, the core's own 500 answers.

| Variable | Type | What it is |
| --- | --- | --- |
${errorPage.join("\n")}

## Images

\`page.image\`, a media field and an image node's \`image\` are all this. \`{{ image | image_tag }}\` writes it as an \`<img>\`; \`{{ image | image_url: 640 }}\` gives one of its addresses.

| Variable | Type | What it is |
| --- | --- | --- |
${image.join("\n")}

## Field values

What each field type gives in \`page.fields\`.

| Field type | Value |
| --- | --- |
${values.join("\n")}

## Rich text nodes

A theme renders a core node itself with \`parts/blocks/<type>.liquid\`, which sees \`node.type\`, \`node.attrs\` and \`node.content\` (its children, already rendered, as \`SafeHtml\`).

| Node | \`node.attrs\` |
| --- | --- |
${nodes.join("\n")}

## Tags

A theme may use these tags: ${engine.tags.join(", ")}. \`data\` declares the template's queries, in strict JSON, at its start; \`island\` mounts one of the theme's islands, with the props \`theme.json\` declares. \`include\` is refused: it shares every variable with the part, where \`render\` passes only what it is given.

## Filters

LiquidJS's standard filters, except \`raw\`, and the core's, which replace any of the same name:

| Filter | What it does |
| --- | --- |
${filters.join("\n")}

## Limits

Past a limit, the page answers with the theme's \`templates/500.liquid\`, or the core's 500, and the log names the template and the limit.

| Limit | Value | What it bounds |
| --- | --- | --- |
${engine.limits.join("\n")}`,
  );
}

function contentPackPage(): string {
  const text = readFileSync(join(ROOT, "packages/schema/src/content-pack.ts"), "utf8");
  const start = text.indexOf("export const CONTENT_PACK_LIMITS");
  const source = text.slice(start, text.indexOf("} as const", start));
  const limits = Object.entries(CONTENT_PACK_LIMITS).map(([name, value]) => {
    const words = new RegExp(`/\\*\\* ([^*]+) \\*/\\s*${name}:`).exec(source)?.[1] ?? "";
    return `| ${code(name)} | ${value.toLocaleString("en")} | ${cell(words)} |`;
  });
  return page(
    "Content pack",
    "The JSON Schema of a starter's sample content, content.<locale>.json.",
    8,
    ["packages/schema/src/content-pack.ts"],
    `A content pack is a starter's sample content: a \`content.<locale>.json\` per language and the media files beside it, loaded once into an empty site through the core's services. Its JSON Schema, generated from the same Zod schema the CMS checks it with:

- [\`content-pack.schema.json\`](${DOCS_BASE}/schemas/content-pack.schema.json)

It ships inside the \`coreleaf\` package, in \`schemas/\`. From a site's \`content/\` folder:

\`\`\`json
{ "$schema": "../node_modules/coreleaf/schemas/content-pack.schema.json", "version": 1 }
\`\`\`

Version ${code("1")} is closed: an unknown key is an error, and any change is a new version. The schema checks what the file says on its own; which value is a reference (a relation, a media field, a block's attr, a theme setting) follows the site's definitions, checked when the pack loads.

## Entry statuses

${CONTENT_PACK_ENTRY_STATUSES.map(code).join(", ")}. Never \`scheduled\`, and a \`publishedAt\` never in the future.

## Settings

The core's settings a pack may set, beside the active theme's own (\`theme.settings.<theme>.<name>\`):

${Object.keys(CONTENT_PACK_SETTINGS)
  .map((key) => `- ${code(key)}`)
  .join("\n")}

## Limits

| Limit | Value | What it bounds |
| --- | --- | --- |
${limits.join("\n")}`,
  );
}

const schemaFile = (schema: z.ZodType) =>
  `${JSON.stringify(
    z.toJSONSchema(schema, { io: "input", unrepresentable: "any", target: "draft-2020-12" }),
    null,
    2,
  )}\n`;

/** The published docs, where a new site's `AGENTS.md` points. */
const DOCS_PAGES = `${DOCS_SITE}${DOCS_BASE}`;

/**
 * The reference parts of a new site's \`AGENTS.md\` (the alpha's task 4):
 * the commands as \`cms\` prints them, and the variables a template sees.
 * \`create-coreleaf\` ships this file and appends it to \`AGENTS.md\`.
 */
function agentsReference(): string {
  const usage = cliUsage().replace(/^ {2}cli /gm, "  cms ");
  const data = z.toJSONSchema(ThemeDataSchema, {
    io: "output",
    unrepresentable: "any",
  }) as JsonSchema;
  const rows = Object.entries(data.properties ?? {}).map(
    ([name, property]) =>
      `| ${code(name)} | ${cell(liquidTypeOf(property))} | ${cell(property.description ?? "")} |`,
  );
  return `<!-- Generated from CoreLeaf's sources with its docs' reference: never edit it by hand. -->

## Every command

Run them as \`npx cms <command>\` (or \`pnpm cms <command>\`) in this folder.

\`\`\`text
${usage}
\`\`\`

## The data a template sees

Every variable a Liquid template sees at its top level; their fields, the filters and the tags are in the [theme data reference](${DOCS_PAGES}/reference/theme-data/).

| Variable | Type | What it holds |
| --- | --- | --- |
${rows.join("\n")}
`;
}

/** Every file the reference is made of, by path. */
export function referenceFiles(): Map<string, string> {
  return new Map([
    [join(PAGES, "permissions.md"), permissionsPage()],
    [join(PAGES, "hooks.md"), hooksPage()],
    [join(PAGES, "settings.md"), settingsPage()],
    [join(PAGES, "cli.md"), cliPage()],
    [join(PAGES, "api.md"), apiPage()],
    [join(PAGES, "manifests.md"), manifestsPage()],
    [join(PAGES, "theme-data.md"), themeDataPage()],
    [join(PAGES, "content-pack.md"), contentPackPage()],
    [join(ROOT, "packages/create-coreleaf/agents-reference.md"), agentsReference()],
    [join(SCHEMAS, "plugin.schema.json"), schemaFile(PluginManifestSchema)],
    [join(SCHEMAS, "theme.schema.json"), schemaFile(ThemeManifestSchema)],
    [join(PACKAGE_SCHEMAS, "plugin.schema.json"), schemaFile(PluginManifestSchema)],
    [join(PACKAGE_SCHEMAS, "theme.schema.json"), schemaFile(ThemeManifestSchema)],
    [join(SCHEMAS, "content-pack.schema.json"), schemaFile(ContentPackSchema)],
    [join(PACKAGE_SCHEMAS, "content-pack.schema.json"), schemaFile(ContentPackSchema)],
  ]);
}

if (import.meta.main) {
  const check = process.argv.includes("--check");
  const stale: string[] = [];
  for (const [path, text] of referenceFiles()) {
    const current = existsSync(path) ? readFileSync(path, "utf8") : null;
    if (current === text) continue;
    if (check) {
      stale.push(relative(ROOT, path));
      continue;
    }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    console.log(`Wrote ${relative(ROOT, path)}`);
  }
  if (stale.length > 0) {
    console.error(
      `The docs' reference is not what the sources say: run \`pnpm --filter @coreleaf/docs reference\`.\n${stale.map((p) => `  ${p}`).join("\n")}`,
    );
    process.exit(1);
  }
  if (check) console.log("Docs' reference: up to date");
}
