import { z } from "zod";
import { MEDIA_MIME_TYPES } from "./config.ts";
import { canonicalLocale } from "./entry.ts";
import { parseUrl } from "./internal/url.ts";
import { isSafeHref } from "./link.ts";
import { PackageNameSchema } from "./theme.ts";

/** A canonical BCP 47 tag, as the site's locale settings store it (ADR 0012). */
export const LocaleTagSchema = z
  .string()
  .refine((tag) => canonicalLocale(tag) === tag, "Use a canonical BCP 47 locale tag");

/**
 * `reading.frontPage` showing the site's index (ADR 0046). Its stored value
 * stays `posts`, from before the index became a role: sites keep it as is.
 */
export const FRONT_PAGE_INDEX = "posts";

/** The most entries a listing page shows. */
export const MAX_PER_PAGE = 100;

/** Entries per listing page when `reading.perPage` is not set. */
export const DEFAULT_PER_PAGE = 10;

/** OpenStreetMap, the default of `maps.urlTemplate`. */
export const DEFAULT_MAP_URL_TEMPLATE =
  "https://www.openstreetmap.org/?mlat={lat}&mlon={lng}#map=16/{lat}/{lng}";

const MAP_PLACEHOLDER = /\{([^{}]*)\}/g;

/**
 * A "View on map" URL template: `https:` only, with `{lat}` and `{lng}`, and
 * no other placeholder. It is a link: no tiles load, the CSP does not change.
 */
export const MapUrlTemplateSchema = /* @__PURE__ */ (() =>
  z
    .string()
    .max(500)
    .refine((template) => /^https:\/\/[^/\\]/i.test(template), {
      message: "Use an https: URL",
      params: { code: "map_url_template" },
    })
    .refine((template) => template.includes("{lat}") && template.includes("{lng}"), {
      message: "Include {lat} and {lng}",
      params: { code: "map_url_template" },
    })
    .refine(
      (template) =>
        [...template.matchAll(MAP_PLACEHOLDER)].every(
          ([, name]) => name === "lat" || name === "lng",
        ),
      { message: "Only {lat} and {lng} can be replaced", params: { code: "map_url_template" } },
    )
    .refine(
      (template) => {
        const sample = mapUrl(template, { lat: 0, lng: 0 });
        return isSafeHref(sample) && parseUrl(sample) !== null;
      },
      { message: "Not a valid URL", params: { code: "map_url_template" } },
    ))();

/** A coordinate as a URL shows it: at most 6 decimals (about 11 cm), never an exponent. */
export function formatCoordinate(value: number): string {
  const text = value.toFixed(6).replace(/\.?0+$/, "");
  return text === "-0" ? "0" : text;
}

/** The "View on map" link of a place, from a template that `MapUrlTemplateSchema` accepted. */
export function mapUrl(template: string, place: { lat: number; lng: number }): string {
  return template
    .replaceAll("{lat}", formatCoordinate(place.lat))
    .replaceAll("{lng}", formatCoordinate(place.lng));
}

/**
 * The built-in site settings and their values (ADR 0010, ADR 0025). Keys are
 * camelCase and dot-separated. The core's settings registry gives them their
 * defaults; plugins add their own settings from phase 4.
 */
export const SiteNameSchema = z.string().trim().min(1).max(200);

/** An IANA name's shape: `UTC`, or areas and a location, each capitalized (`America/Caracas`). */
const TIME_ZONE_NAME = /^(?:UTC|[A-Z][A-Za-z]*(?:\/[A-Z][A-Za-z0-9_+-]*){1,2})$/;

/** Whether `Intl` knows the zone. Its own list names some zones by their old names. */
function knownTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/**
 * The site's time zone (ADR 0058): an IANA name such as `America/Caracas`, or
 * `UTC`. Dates are stored in UTC; only the dates a theme formats use it.
 */
export const TimeZoneSchema = z
  .string()
  .max(64)
  .refine(
    (name) => TIME_ZONE_NAME.test(name) && knownTimeZone(name),
    "Use an IANA time zone name, such as America/Caracas, or UTC",
  );
/** The networks a site's social links name (ADR 0058, amended); `other` carries a label. */
export const SOCIAL_NETWORKS = [
  "instagram",
  "facebook",
  "linkedin",
  "x",
  "youtube",
  "tiktok",
  "whatsapp",
  "other",
] as const;

export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number];

/** The most social links a site keeps. */
export const MAX_SOCIAL_LINKS = 20;

/**
 * One of the site's social links: a network of the closed list and an
 * `https:` address (`https://wa.me/…` for WhatsApp); `other` gives its label.
 * Site identity, not the theme's: it survives a change of theme and the SEO
 * plugin can read it (ADR 0058, amended).
 */
export const SocialLinkSchema = /* @__PURE__ */ (() =>
  z
    .strictObject({
      network: z.enum(SOCIAL_NETWORKS),
      url: z
        .string()
        .trim()
        .max(2000)
        .refine(
          (url) => {
            const parsed = parseUrl(url);
            return parsed !== null && parsed.protocol === "https:" && isSafeHref(url);
          },
          { message: "Use an https: address", params: { code: "social_https" } },
        ),
      /** What the link is called; only for `other`, where it is required. */
      label: z.string().trim().min(1).max(60).optional(),
    })
    .superRefine((link, ctx) => {
      if (link.network === "other" && link.label === undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["label"],
          message: "Name this link",
          params: { code: "social_label_required" },
        });
      }
      if (link.network !== "other" && link.label !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["label"],
          message: "Only a link of another network has a label",
          params: { code: "social_label_extra" },
        });
      }
      if (link.network === "whatsapp" && parseUrl(link.url)?.hostname !== "wa.me") {
        ctx.addIssue({
          code: "custom",
          path: ["url"],
          message: "A WhatsApp link is https://wa.me/ and the number",
          params: { code: "social_whatsapp" },
        });
      }
    }))();

export type SocialLink = z.output<typeof SocialLinkSchema>;

export const SiteSettingsSchema = /* @__PURE__ */ (() =>
  z.object({
    /** The site's name, set by the installer (ADR 0024). */
    siteName: SiteNameSchema,
    /**
     * A short line about the site: the feed's description, the description of
     * the front page and the posts' index, and the front page's `<title>`.
     * Default: `""`, none.
     */
    "site.tagline": z.string().trim().max(200),
    /** The time zone the theme's dates are shown in (ADR 0058). Default: `UTC`. */
    "site.timeZone": TimeZoneSchema,
    /** The site's logo: a media item of the library, an image (ADR 0058, amended). Default: `null`. */
    "site.logo": z.string().min(1).max(64).nullable(),
    /**
     * The site's icon: a media item of the library, an image, best square and
     * at least 512 pixels; the core makes the favicon and the home-screen icons
     * from it (ADR 0027, amended). Default: `null`.
     */
    "site.icon": z.string().min(1).max(64).nullable(),
    /** The site's social links, in the admin's order (ADR 0058, amended). Default: none. */
    "site.social": z.array(SocialLinkSchema).max(MAX_SOCIAL_LINKS),
    defaultLocale: LocaleTagSchema,
    enabledLocales: z.array(LocaleTagSchema).min(1),
    /** Largest upload, in bytes (ADR 0015). Default: 10 MB. */
    "media.maxBytes": z.int().positive(),
    /** Accepted upload types. Default: all of `MEDIA_MIME_TYPES`. */
    "media.allowedMimeTypes": z.array(z.enum(MEDIA_MIME_TYPES)).min(1),
    /** `attachment` (default) downloads PDFs; `inline` shows them in the browser. */
    "media.pdfDisposition": z.enum(["attachment", "inline"]),
    /** What `/` shows (ADR 0027): `posts` (default), the posts' index, or the id of a page. */
    "reading.frontPage": z.union([z.literal(FRONT_PAGE_INDEX), z.string().min(1).max(64)]),
    /** The page that shows the posts' index when the front page is a page; `null`: none. */
    "reading.postsPage": z.string().min(1).max(64).nullable(),
    /** Entries per page of a listing (posts' index, archives, terms). Default: 10. */
    "reading.perPage": z.int().min(1).max(MAX_PER_PAGE),
    /** Every page says `noindex`, and `robots.txt` disallows everything. Default: `false`. */
    "reading.discourageSearchEngines": z.boolean(),
    /** The "View on map" link of `location` values. Default: OpenStreetMap. */
    "maps.urlTemplate": MapUrlTemplateSchema,
    /** The active theme's package name (ADR 0026). Default: the base theme. */
    "theme.active": PackageNameSchema,
  }))();

export type SiteSettings = z.output<typeof SiteSettingsSchema>;
export type SiteSettingKey = keyof SiteSettings;

/** What `defineConfig` accepts under `settings`: some built-in settings, with their types. */
export type SettingsConfigInput = Partial<z.input<typeof SiteSettingsSchema>> & {
  /** A plugin's settings, `plugin.<package name>.<name>` (ADR 0039): checked at boot. */
  [key: `plugin.${string}`]: unknown;
  /** A theme's settings, `theme.settings.<package name>.<name>` (ADR 0058): checked at boot. */
  [key: `theme.settings.${string}`]: unknown;
};

/** The Reading settings (ADR 0027). */
export type ReadingSettings = Pick<
  SiteSettings,
  "reading.frontPage" | "reading.postsPage" | "reading.perPage" | "reading.discourageSearchEngines"
>;

/**
 * The rule between Reading settings, with the key its issue belongs to: the
 * front page and the posts page are different pages. A posts page set while
 * the front page shows the posts is kept and ignored, so switching the kind
 * of front page needs no other change. Whether the ids are pages is checked
 * by the core, which reads entries.
 */
export function readingIssues(
  reading: Pick<ReadingSettings, "reading.frontPage" | "reading.postsPage">,
): { key: "reading.postsPage"; message: string }[] {
  const front = reading["reading.frontPage"];
  const posts = reading["reading.postsPage"];
  if (posts === null || front === FRONT_PAGE_INDEX || front !== posts) return [];
  return [
    {
      key: "reading.postsPage",
      message: "The front page and the posts page must be different pages",
    },
  ];
}

/** The posts page in use: none while the front page shows the posts or is that same page. */
export function effectivePostsPage(
  reading: Pick<ReadingSettings, "reading.frontPage" | "reading.postsPage">,
): string | null {
  const front = reading["reading.frontPage"];
  const posts = reading["reading.postsPage"];
  return front === FRONT_PAGE_INDEX || front === posts ? null : posts;
}
