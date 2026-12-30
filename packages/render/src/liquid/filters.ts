import type { ThemeImage } from "@coreleaf/schema";
import type { Context } from "liquidjs";
import { escapeHtml, SafeHtml } from "./safe-html.ts";

// The core's own Liquid filters (ADR 0058). Each one is bounded by its input:
// the engine's render limit is checked between templates, not inside a filter.

/** A theme's strings (`locales/<locale>.json`), by locale, and the locale they fall back to. */
export interface ThemeStrings {
  readonly defaultLocale: string;
  readonly byLocale: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

/** What the core's filters read from the page being rendered; templates never see it. */
export interface ThemeRenderContext {
  /** The site's locale, a BCP 47 tag. */
  readonly locale: string;
  /** The site's IANA time zone (`site.timeZone`). */
  readonly timeZone: string;
  readonly strings: ThemeStrings;
  /** The URL of a file of the theme's assets, or `null` when the theme has no such file. */
  readonly assetUrl: (path: string) => string | null;
  /**
   * The admin's preview of a page (ADR 0027), in the editor's language: what
   * degraded is shown beside it. Absent on the public site, which shows nothing.
   */
  readonly preview?: { readonly islandOff: (island: string) => string } | undefined;
}

/** The key of the page's context among the render's globals: a template cannot name it. */
export const THEME_CONTEXT = Symbol("cms.context");

/** The page's context, from the render's globals: for the core's filters and tags. */
export function themeContextOf(context: Context): ThemeRenderContext {
  const globals = context.globals as Readonly<Record<symbol, unknown>>;
  const found = globals[THEME_CONTEXT];
  if (found === undefined) throw new Error("A theme filter ran outside a page's render");
  return found as ThemeRenderContext;
}

/** `date`'s styles, as `Intl.DateTimeFormat` names them. */
const DATE_STYLES = ["full", "long", "medium", "short"] as const;
type DateStyle = (typeof DATE_STYLES)[number];

const isStyle = (value: unknown): value is DateStyle =>
  typeof value === "string" && (DATE_STYLES as readonly string[]).includes(value);

/** Formatters by locale, zone and styles: a few per site, kept for the process. */
const formatters = new Map<string, Intl.DateTimeFormat>();
const FORMATTERS_KEPT = 256;

function formatter(
  locale: string,
  timeZone: string,
  dateStyle: DateStyle,
  timeStyle: DateStyle | undefined,
): Intl.DateTimeFormat {
  const key = `${locale}|${timeZone}|${dateStyle}|${timeStyle ?? ""}`;
  const known = formatters.get(key);
  if (known !== undefined) return known;
  const made = new Intl.DateTimeFormat(locale, {
    dateStyle,
    ...(timeStyle !== undefined && { timeStyle }),
    timeZone,
  });
  if (formatters.size >= FORMATTERS_KEPT) formatters.clear();
  formatters.set(key, made);
  return made;
}

/** A date from what a template holds: an ISO string, a timestamp or a `Date`. */
function dateOf(value: unknown): Date | null {
  const date =
    value instanceof Date
      ? value
      : typeof value === "string" || typeof value === "number"
        ? new Date(value)
        : null;
  return date === null || Number.isNaN(date.getTime()) ? null : date;
}

/**
 * `{{ post.published_at | date }}`: the date in the site's locale and time
 * zone, never the server's. The first argument is the date's style (`long`
 * by default, `full`, `medium` or `short`), the second the time's, which
 * adds the time. Anything that is not a date prints nothing.
 */
export function formatDate(
  context: ThemeRenderContext,
  value: unknown,
  dateStyle: unknown = "long",
  timeStyle?: unknown,
): string {
  const date = dateOf(value);
  if (date === null) return "";
  const style = isStyle(dateStyle) ? dateStyle : "long";
  // A date field's `YYYY-MM-DD` is a day of the calendar, not a moment: no zone moves it.
  if (typeof value === "string" && CALENDAR_DAY.test(value)) {
    return formatter(context.locale, "UTC", style, undefined).format(date);
  }
  const time = isStyle(timeStyle) ? timeStyle : undefined;
  return formatter(context.locale, context.timeZone, style, time).format(date);
}

const CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/;

const numberFormats = new Map<string, Intl.NumberFormat>();

/**
 * `{{ row.value | number: row.decimals }}`: a number in the site's locale,
 * grouped from five digits only (a year stays 2026). With decimals, exactly
 * that many: a price keeps its zeros. A decimal string is formatted without
 * going through a float; anything else prints nothing.
 */
export function formatNumber(
  context: ThemeRenderContext,
  value: unknown,
  decimals?: unknown,
): string {
  const digits =
    typeof decimals === "number" && Number.isInteger(decimals) && decimals >= 0 && decimals <= 20
      ? decimals
      : undefined;
  let shown: number | Intl.StringNumericLiteral;
  if (typeof value === "number" && Number.isFinite(value)) shown = value;
  else if (typeof value === "string" && /^-?\d{1,30}(?:\.\d{1,30})?$/.test(value)) {
    shown = value as Intl.StringNumericLiteral;
  } else return "";
  const key = `${context.locale}|${digits ?? ""}`;
  let format = numberFormats.get(key);
  if (format === undefined) {
    format = new Intl.NumberFormat(context.locale, {
      useGrouping: "min2",
      ...(digits !== undefined && { minimumFractionDigits: digits, maximumFractionDigits: digits }),
    });
    if (numberFormats.size >= FORMATTERS_KEPT) numberFormats.clear();
    numberFormats.set(key, format);
  }
  return format.format(shown);
}

/** The locales a string is looked up in: the site's, its language, then the theme's default. */
function lookupLocales(locale: string, defaultLocale: string): readonly string[] {
  const language = locale.split("-")[0] ?? locale;
  return [...new Set([locale, language, defaultLocale])];
}

/** A theme string's placeholders: `{name}`. */
const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

/**
 * `{{ "footer.rights" | t: year: 2026 }}`: the theme's string in the site's
 * locale, then its language, then the theme's default locale; the key itself
 * when none has it. Named arguments fill `{name}` placeholders, once.
 */
export function translate(
  context: ThemeRenderContext,
  key: unknown,
  values: Readonly<Record<string, unknown>>,
): string {
  const name = typeof key === "string" ? key : String(key ?? "");
  const { byLocale, defaultLocale } = context.strings;
  let text: string | undefined;
  for (const locale of lookupLocales(context.locale, defaultLocale)) {
    const strings = byLocale[locale];
    if (strings !== undefined && Object.hasOwn(strings, name)) {
      text = strings[name];
      break;
    }
  }
  if (text === undefined) return name;
  return text.replace(PLACEHOLDER, (whole, placeholder: string) =>
    Object.hasOwn(values, placeholder) ? String(values[placeholder] ?? "") : whole,
  );
}

/**
 * `{{ "./img/logo.svg" | asset_url }}`: a file of the theme's assets, named as
 * theme.json `assets` lists it (with its `./`), or nothing when it is not listed.
 */
export function assetUrl(context: ThemeRenderContext, path: unknown): string {
  return typeof path === "string" ? (context.assetUrl(path) ?? "") : "";
}

/** An image as a template holds it, checked: anything else is not one. */
function imageOf(value: unknown): ThemeImage | null {
  if (typeof value !== "object" || value === null) return null;
  const image = value as Partial<ThemeImage>;
  return typeof image.src === "string" &&
    typeof image.url === "string" &&
    typeof image.mime === "string" &&
    Array.isArray(image.variants)
    ? (image as ThemeImage)
    : null;
}

/**
 * `{{ post.image | image_url }}`: the image's `src`. With a width
 * (`image_url: 640`), the narrowest variant at least that wide, else the
 * widest there is. Nothing for what is not an image.
 */
export function imageUrl(value: unknown, width?: unknown): string {
  const image = imageOf(value);
  if (image === null) return "";
  if (typeof width !== "number" || !Number.isFinite(width) || width <= 0) return image.src;
  const fitting = image.variants.find((variant) => variant.width >= width);
  if (fitting !== undefined) return fitting.url;
  if (image.width !== null && image.width >= width) return image.url;
  return image.variants.at(-1)?.url ?? image.url;
}

const LOADING = ["lazy", "eager"] as const;
/** The values of `fetchpriority` (HTML): anything else writes none. */
export const FETCH_PRIORITIES = ["high", "low", "auto"] as const;

/**
 * `{{ post.image | image_tag: sizes: "(min-width: 48rem) 42rem, 100vw", class: "cover" }}`:
 * an `<img>` with its `src`, `srcset`, `sizes`, size and alternative text,
 * lazy unless `loading: "eager"`. Named options: `sizes` (`100vw` by
 * default), `class`, `alt` (the image's own by default), `loading`,
 * `fetchpriority` (`high`, `low` or `auto`: the page's main image is
 * `high`, and then eager unless `loading` says otherwise). Every value is
 * escaped; nothing for what is not an image.
 */
export function imageTag(value: unknown, options: Readonly<Record<string, unknown>>): SafeHtml {
  const image = imageOf(value);
  if (image === null || !image.mime.startsWith("image/")) return SafeHtml.trusted("");
  const text = (name: string) => {
    const option = options[name];
    return typeof option === "string" ? option : null;
  };
  const priority = text("fetchpriority");
  const fetchPriority =
    priority !== null && (FETCH_PRIORITIES as readonly string[]).includes(priority)
      ? priority
      : null;
  const written = text("loading");
  const loading =
    written !== null && (LOADING as readonly string[]).includes(written)
      ? written
      : fetchPriority === "high"
        ? "eager"
        : "lazy";
  const attributes: [string, string][] = [["src", image.src]];
  if (image.srcset !== null) {
    attributes.push(["srcset", image.srcset], ["sizes", text("sizes") ?? "100vw"]);
  }
  attributes.push(["alt", text("alt") ?? image.alt]);
  if (image.width !== null) attributes.push(["width", String(image.width)]);
  if (image.height !== null) attributes.push(["height", String(image.height)]);
  const className = text("class");
  if (className !== null && className !== "") attributes.push(["class", className]);
  attributes.push(["loading", loading]);
  if (fetchPriority !== null) attributes.push(["fetchpriority", fetchPriority]);
  attributes.push(["decoding", "async"]);
  const html = attributes.map(([name, text]) => `${name}="${escapeHtml(text)}"`).join(" ");
  return SafeHtml.trusted(`<img ${html}>`);
}
