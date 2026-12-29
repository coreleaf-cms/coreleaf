// The theme engine (ADR 0058): LiquidJS with a fixed configuration, a closed
// list of tags and filters, and no access to the disk. One engine per theme
// version: its parsed templates are kept with it.
import type { ThemeVariablePath } from "@coreleaf/schema";
import type { ThemeIsland } from "@coreleaf/schema/manifests";
import { type Context, Liquid, LiquidError } from "liquidjs";
import {
  assetUrl,
  formatDate,
  formatNumber,
  imageTag,
  imageUrl,
  THEME_CONTEXT,
  type ThemeRenderContext,
  themeContextOf,
  translate,
} from "./filters.ts";
import { islandTag } from "./island-tag.ts";
import { escapeOutput } from "./safe-html.ts";

/**
 * The engine's limits (ADR 0058). `renderLimit` is checked between templates,
 * not inside a filter: it is not a hard limit on CPU, so every filter of the
 * core is bounded by its input.
 */
export const THEME_LIMITS = {
  /** Characters per parse: a template and the parts and layouts it uses. */
  parseLimit: 1_000_000,
  /** Milliseconds per render: rendering is synchronous and blocks the event loop. */
  renderLimit: 250,
  /** LiquidJS's own units: the lengths of the strings and arrays it builds. */
  memoryLimit: 10_000_000,
} as const;

export type ThemeLimits = { readonly [Key in keyof typeof THEME_LIMITS]: number };

/** The tags a theme may use (ADR 0058). `include` is not one: it shares the caller's scope. */
export const THEME_TAGS = [
  "#",
  "assign",
  "block",
  "break",
  "capture",
  "case",
  "comment",
  "continue",
  "cycle",
  // The core's: the template's queries, read before the render (ADR 0058).
  "data",
  "decrement",
  "echo",
  "for",
  "if",
  "increment",
  // The core's: an island of the theme, mounted by its script (ADR 0058).
  "island",
  "layout",
  "liquid",
  "raw",
  "render",
  "tablerow",
  "unless",
] as const;

/** LiquidJS's filters a theme may not use: `raw` would print text unescaped. */
const REFUSED_FILTERS = ["raw"] as const;

/** LiquidJS's tags a theme may not use, and why. */
const REFUSED_TAGS: Readonly<Record<string, string>> = {
  include: "it shares the caller's scope: use render, which is given what it needs",
};

/** The core's filters, which replace LiquidJS's of the same name. */
export const CORE_FILTERS = ["asset_url", "date", "image_tag", "image_url", "number", "t"] as const;

/** Why a theme could not render a page. */
export type ThemeErrorKind = "limit" | "template";

export class ThemeRenderError extends Error {
  override readonly name = "ThemeRenderError";
  readonly kind: ThemeErrorKind;
  /** The template that was rendered. */
  readonly template: string;
  /** For a limit: which one (`parseLimit`, `renderLimit`, `memoryLimit`). */
  readonly limit: keyof ThemeLimits | null;

  constructor(
    kind: ThemeErrorKind,
    template: string,
    limit: keyof ThemeLimits | null,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.kind = kind;
    this.template = template;
    this.limit = limit;
  }
}

/** LiquidJS's messages for its limits, to the option that sets each. */
const LIMIT_MESSAGES: Readonly<Record<string, keyof ThemeLimits>> = {
  "parse length limit exceeded": "parseLimit",
  "template render limit exceeded": "renderLimit",
  "memory alloc limit exceeded": "memoryLimit",
};

/** The limit an error of LiquidJS reports, looking through the errors it wraps. */
function limitOf(error: unknown): keyof ThemeLimits | null {
  let current: unknown = error;
  for (let depth = 0; depth < 10 && current instanceof Error; depth++) {
    for (const [message, limit] of Object.entries(LIMIT_MESSAGES)) {
      if (current.message.includes(message)) return limit;
    }
    current =
      current instanceof LiquidError
        ? (current as LiquidError & { originalError?: unknown }).originalError
        : current.cause;
  }
  return null;
}

function refusedTag(name: string, why: string): Parameters<Liquid["registerTag"]>[1] {
  return {
    parse() {
      throw new Error(`The tag "${name}" is not available to themes: ${why}`);
    },
    render() {},
  };
}

function refusedFilter(name: string) {
  return () => {
    throw new Error(`The filter "${name}" is not available to themes: values are escaped`);
  };
}

/** Named arguments of a filter (`t: year: 2026`), which LiquidJS gives as `[name, value]` pairs. */
function namedArguments(args: readonly unknown[]): Record<string, unknown> {
  const named: Record<string, unknown> = {};
  for (const arg of args) {
    if (Array.isArray(arg) && arg.length === 2 && typeof arg[0] === "string") {
      named[arg[0]] = arg[1];
    }
  }
  return named;
}

/** Where a template is wrong, as LiquidJS reports it. */
export interface TemplateProblem {
  readonly message: string;
  /** 1-based; `null` when LiquidJS gives none. */
  readonly line: number | null;
  readonly column: number | null;
}

/** The core's `data` block (ADR 0058): read by the core before the render, it renders nothing. */
const DATA_TAG: Parameters<Liquid["registerTag"]>[1] = {
  parse(token, remainTokens) {
    while (remainTokens.length > 0) {
      const next = remainTokens.shift();
      if (next !== undefined && "name" in next && next.name === "enddata") return;
    }
    throw new Error(`tag ${token.getText()} not closed`);
  },
  render() {},
};

function problemOf(error: unknown): TemplateProblem {
  const token = (error as { token?: { getPosition?: () => [number, number] } }).token;
  const position = token?.getPosition?.();
  const message = error instanceof Error ? error.message : String(error);
  return {
    // LiquidJS adds the file and position to its message: they are given apart.
    message: message.replace(/, file:[^,]*, line:\d+, col:\d+$/, ""),
    line: position?.[0] ?? null,
    column: position?.[1] ?? null,
  };
}

export interface ThemeEngine {
  /** Renders a template of the theme's files, by its path without `.liquid`. */
  render(
    path: string,
    data: Readonly<Record<string, unknown>>,
    context: ThemeRenderContext,
  ): string;
  /** Whether the theme has that file. */
  has(path: string): boolean;
  /** Parses a file: its first problem, or `null` (`cms check`). */
  problem(path: string): TemplateProblem | null;
  /** The variables a file reads from its data, its parts not followed (`cms check`). */
  variables(path: string): ThemeVariablePath[];
  /**
   * Every variable path a file names, the loops' and the assigns' too, its
   * parts followed through `{% render %}`: what a page loads only when a
   * file reads it (ADR 0027, amended). `null` when the analysis fails.
   */
  paths(path: string): ThemeVariablePath[] | null;
}

/**
 * An engine for one theme version. `files` are its Liquid files, by path
 * with their extension (`templates/single.liquid`, `post-meta.liquid`); a
 * name in `{% render %}` is a path without the extension. `islands` are
 * those `theme.json` declares: `{% island %}` takes only them.
 */
export function createThemeEngine(
  files: Readonly<Record<string, string>>,
  limits: ThemeLimits = THEME_LIMITS,
  islands: Readonly<Record<string, ThemeIsland>> = {},
): ThemeEngine {
  const liquid = new Liquid({
    // The theme's files, given by the core: the engine never reads the disk.
    templates: { ...files },
    extname: ".liquid",
    outputEscape: escapeOutput,
    ownPropertyOnly: true,
    strictFilters: true,
    // An unknown variable prints nothing, as conditionals expect; `cms check` warns.
    strictVariables: false,
    // LiquidJS's own date filters (`date_to_xmlschema`…) in UTC, never the server's zone.
    timezoneOffset: 0,
    // Parsed files kept with the engine, which is one theme version's.
    cache: true,
    parseLimit: limits.parseLimit,
    renderLimit: limits.renderLimit,
    memoryLimit: limits.memoryLimit,
  });
  for (const [name, why] of Object.entries(REFUSED_TAGS)) {
    liquid.registerTag(name, refusedTag(name, why));
  }
  for (const name of REFUSED_FILTERS) liquid.registerFilter(name, refusedFilter(name));
  liquid.registerTag("data", DATA_TAG);
  liquid.registerTag("island", islandTag(islands));
  liquid.registerFilter("date", function (value, ...args) {
    return formatDate(pageContext(this), value, args[0], args[1]);
  });
  liquid.registerFilter("number", function (value, decimals) {
    return formatNumber(pageContext(this), value, decimals);
  });
  liquid.registerFilter("t", function (key, ...args) {
    return translate(pageContext(this), key, namedArguments(args));
  });
  liquid.registerFilter("image_url", (value, width) => imageUrl(value, width));
  liquid.registerFilter("image_tag", (value, ...args) => imageTag(value, namedArguments(args)));
  liquid.registerFilter("asset_url", function (path) {
    return assetUrl(pageContext(this), path);
  });

  return {
    has: (path) => Object.hasOwn(files, `${path}.liquid`),
    problem(path) {
      try {
        liquid.parseFileSync(path);
        return null;
      } catch (error) {
        return problemOf(error);
      }
    },
    variables(path) {
      const segments = liquid.globalVariableSegmentsSync(liquid.parseFileSync(path), {
        partials: false,
      });
      return segments.map((segment) =>
        segment.map((part) => (typeof part === "string" || typeof part === "number" ? part : "*")),
      );
    },
    paths(path) {
      try {
        const segments = liquid.variableSegmentsSync(liquid.parseFileSync(path), {
          partials: true,
        });
        return segments.map((segment) =>
          segment.map((part) =>
            typeof part === "string" || typeof part === "number" ? part : "*",
          ),
        );
      } catch {
        return null;
      }
    },
    render(path, data, context) {
      if (!Object.hasOwn(files, `${path}.liquid`)) {
        throw new ThemeRenderError("template", path, null, `The theme has no file "${path}"`);
      }
      try {
        return liquid.renderFileSync(path, { ...data }, { globals: { [THEME_CONTEXT]: context } });
      } catch (error) {
        const limit = limitOf(error);
        const reason = error instanceof Error ? error.message : String(error);
        throw new ThemeRenderError(
          limit === null ? "template" : "limit",
          path,
          limit,
          limit === null
            ? `The template "${path}" failed: ${reason}`
            : `The template "${path}" went past the theme's ${limit} (${limits[limit]})`,
          { cause: error },
        );
      }
    },
  };
}

function pageContext(filter: { context: Context }): ThemeRenderContext {
  return themeContextOf(filter.context);
}
