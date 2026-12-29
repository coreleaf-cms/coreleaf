// Theme packages for the tests of the public site (ADR 0026, ADR 0058):
// Liquid themes written to a folder, as a site would install them. Not part
// of the build (`tsconfig.build.json`).
//
// Each template renders `<main data-template="<name>">`. An entry titled
// "Break the template" makes it go past the engine's memory limit, for the
// 500 page and System's list.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** The title that makes a template fail. */
export const BREAKING_TITLE = "Break the template";

export interface TestThemeOptions {
  name?: string | undefined;
  version?: string | undefined;
  templates?: readonly string[] | undefined;
  /**
   * Named templates by collection, in the manifest and as files: each
   * renders `<main data-template="<collection>/<name>">`, labelled
   * "<Name> layout", so a label never equals its identifier.
   */
  namedTemplates?: Record<string, readonly string[]> | undefined;
  /** Menu locations by name, with their labels. */
  menuLocations?: Record<string, string> | undefined;
  /** A template that does not parse: the theme is refused when it is loaded. */
  broken?: boolean | undefined;
  /** More of `theme.json`: tokens, fonts, assets… */
  manifest?: Record<string, unknown> | undefined;
  /** More files, by path in the package: assets, or Liquid files that replace the written ones. */
  files?: Record<string, string | Uint8Array> | undefined;
}

/** A template of the fixture: its name, the entry's title and body, a term, a listing, a link home. */
export function fixtureTemplate(name: string): string {
  return [
    "{%- if page %}{% assign entry = page %}{% else %}{% assign entry = post %}{% endif -%}",
    `{%- if entry.title == ${JSON.stringify(BREAKING_TITLE)} %}{% for i in (1..100000000) %}{{ i }}{% endfor %}{% endif -%}`,
    `<main data-template="${name}">`,
    "{%- if entry %}<h1>{{ entry.title }}</h1>{% endif -%}",
    "{%- if entry.body %}<article>{{ entry.body }}</article>{% endif -%}",
    "{%- if term %}<h1>{{ term.name }}</h1>{% endif -%}",
    "{%- if listing -%}",
    "<section><ul>{% for item in listing.items %}<li>{{ item.title }}</li>{% endfor %}</ul>",
    "<p>Page {{ listing.page }} of {{ listing.pages }}</p></section>",
    "{%- endif -%}",
    '<a href="{{ site.url }}/">Home</a></main>',
  ].join("");
}

/** Writes a theme package in `dir`; returns its name. */
export function writeTestTheme(dir: string, options: TestThemeOptions = {}): string {
  const name = options.name ?? "theme-test";
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name, version: options.version ?? "1.0.0", type: "module" }),
  );
  writeFileSync(
    join(dir, "theme.json"),
    JSON.stringify({
      engines: { cms: ">=0.0.0" },
      namedTemplates: Object.fromEntries(
        Object.entries(options.namedTemplates ?? {}).map(([collection, names]) => [
          collection,
          Object.fromEntries(
            names.map((name) => [
              name,
              { label: `${name[0]?.toUpperCase()}${name.slice(1)} layout` },
            ]),
          ),
        ]),
      ),
      menuLocations: Object.fromEntries(
        Object.entries(options.menuLocations ?? {}).map(([location, label]) => [
          location,
          { label },
        ]),
      ),
      ...options.manifest,
    }),
  );
  const files: Record<string, string | Uint8Array> = {};
  for (const template of options.templates ?? ["index"]) {
    files[`templates/${template}.liquid`] = fixtureTemplate(template);
  }
  for (const [collection, names] of Object.entries(options.namedTemplates ?? {})) {
    for (const template of names) {
      files[`templates/${collection}/${template}.liquid`] = fixtureTemplate(
        `${collection}/${template}`,
      );
    }
  }
  if (options.broken === true) files["templates/index.liquid"] = "{% if %}";
  Object.assign(files, options.files);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return name;
}
