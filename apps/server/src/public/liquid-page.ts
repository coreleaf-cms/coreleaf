// A Liquid theme's page (ADR 0058): its template, then `layout.liquid` with
// the template's HTML as `content`. The data blocks' results come in the
// data model's shape; rich text is the core's HTML, its core nodes rendered
// by the theme's `parts/blocks/<type>.liquid` when it has them.
import type { CompiledLiquidTheme } from "@coreleaf/core";
import type { Queries } from "@coreleaf/plugin-kit";
import {
  type RenderOverrides,
  type RichTextContext,
  richTextHtml,
  SafeHtml,
  type ThemeDataInput,
  type ThemeDataSources,
  type ThemeNodeRender,
  type ThemeRenderContext,
  themeData,
  themeNodeAttrs,
  themeQueryResult,
} from "@coreleaf/render";
import { DocumentSchema, type ThemeErrorData } from "@coreleaf/schema";

/** The data blocks' results, in the data model's shape, by name. */
export function liquidResults(
  queries: Queries,
  data: Readonly<Record<string, unknown>>,
  sources: ThemeDataSources,
  options: { readonly path: string; readonly pageUrl: (page: number) => string },
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, query] of Object.entries(queries)) {
    out[name] = themeQueryResult(query.kind, data[name], sources, {
      ...options,
      ...(query.kind === "entries" && { fields: query.fields }),
    });
  }
  return out;
}

/** The theme's renders of core nodes: its `parts/blocks/<type>.liquid`. */
export function liquidNodes(
  theme: CompiledLiquidTheme,
  context: ThemeRenderContext,
): Record<string, ThemeNodeRender> {
  const nodes: Record<string, ThemeNodeRender> = {};
  for (const type of theme.nodes) {
    nodes[type] = (node) =>
      SafeHtml.trusted(theme.engine.render(`blocks/${type}`, { node }, context));
  }
  return nodes;
}

/** A rich text value as a Liquid template prints it, or `null` when it is not a document. */
export function liquidRichText(
  value: unknown,
  rich: {
    readonly context: RichTextContext;
    readonly overrides: RenderOverrides;
    readonly nodes: Readonly<Record<string, ThemeNodeRender>>;
  },
): SafeHtml | null {
  const document = DocumentSchema.safeParse(value);
  if (!document.success) return null;
  return richTextHtml(document.data, rich.context, rich.overrides, {
    nodes: rich.nodes,
    attrsOf: (node) => themeNodeAttrs(node, (id) => rich.context.media(id) ?? null),
  });
}

/** The page's HTML inside `<body>`: the template, in the layout when the theme has one. */
export function renderLiquidBody(input: {
  readonly theme: CompiledLiquidTheme;
  readonly template: string;
  readonly data: ThemeDataInput;
  readonly layoutResults: Readonly<Record<string, unknown>>;
  readonly sources: ThemeDataSources;
  readonly context: ThemeRenderContext;
}): SafeHtml {
  const { theme, context } = input;
  const data = themeData(input.data, input.sources);
  const body = theme.engine.render(input.template, data, context);
  if (!theme.engine.has("layout")) return SafeHtml.trusted(body);
  const around = themeData({ ...input.data, results: input.layoutResults }, input.sources);
  return SafeHtml.trusted(
    theme.engine.render("layout", { ...around, content: SafeHtml.trusted(body) }, context),
  );
}

/**
 * The data of `templates/500.liquid`, as `ThemeErrorDataSchema` declares it:
 * `cms check` warns of any other variable, so the two never drift apart.
 */
export function themeErrorData(site: ThemeDataInput["site"], status: number): ThemeErrorData {
  return {
    site: {
      name: site.name,
      tagline: site.tagline,
      url: site.url,
      locale: site.locale,
      time_zone: site.timeZone,
    },
    error: { status },
  };
}

/**
 * The theme's `templates/500.liquid`, when it has one: the site and the
 * status only, so that it does not fail for the page's own cause. `null`
 * without it, or when it fails too: the core's 500 answers.
 */
export function renderLiquidError(
  theme: CompiledLiquidTheme,
  site: ThemeDataInput["site"],
  status: number,
  context: ThemeRenderContext,
): SafeHtml | null {
  if (!theme.engine.has("templates/500")) return null;
  try {
    return SafeHtml.trusted(
      theme.engine.render("templates/500", themeErrorData(site, status), context),
    );
  } catch {
    return null;
  }
}
