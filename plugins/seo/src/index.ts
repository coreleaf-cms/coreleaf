import {
  definePlugin,
  type HeadElement,
  type PluginHeadData,
  type PublicMedia,
  shorten,
} from "@coreleaf/plugin-kit";

/**
 * The bundled `seo` plugin (ADR 0048): the description, Open Graph and the
 * image that search engines and link previews read. The core gives it what
 * the page shows, resolved; what to show is this plugin's policy, so another
 * SEO plugin can choose otherwise:
 *
 * - the description is the entry's SEO description, else its summary, cut to
 *   about 160 characters; on the front page and the index's page, the site's
 *   tagline; on a term's page, its description;
 * - the title is the entry's SEO title, else the page's own label; the site's
 *   name on the front page;
 * - the image is the entry's SEO image, else its own image: the variant
 *   nearest 1200 px, only for images;
 * - the index's entries are articles; every other page is a website.
 */

/** About the length search engines show of a description. */
export const DESCRIPTION_MAX_LENGTH = 160;

/** The width link previews prefer for an image. */
export const PREVIEW_IMAGE_WIDTH = 1200;

const filled = (text: string | null | undefined): string | null =>
  text == null || text.trim() === "" ? null : text;

/**
 * A WebP file, told by its URL: link previews and some mail clients do not
 * show WebP, so variants in it (ADR 0023, amended) are never a preview.
 */
const isWebp = (url: string) => /\.webp(?:[?#]|$)/i.test(url);

/**
 * An image as link previews show it: absolute, the variant nearest 1200 px
 * that is not WebP, else the original.
 */
function previewImage(found: PublicMedia | null, page: PluginHeadData) {
  if (found === null || !found.mime.startsWith("image/")) return null;
  const nearest = found.variants
    .filter((variant) => !isWebp(variant.url))
    .sort(
      (a, b) =>
        Math.abs(a.width - PREVIEW_IMAGE_WIDTH) - Math.abs(b.width - PREVIEW_IMAGE_WIDTH) ||
        b.width - a.width,
    )[0];
  return {
    // Media URLs are paths on the site or a CDN's absolute URLs.
    url: new URL(nearest?.url ?? found.url, page.url).href,
    width: nearest?.width ?? found.width,
    height: nearest?.height ?? found.height,
    alt: found.alt,
  };
}

/** What this plugin writes in the head of `page`. */
export function headOf(page: PluginHeadData): HeadElement[] {
  const { shown } = page;
  const showsIndex = page.kind === "index-page" || (page.kind === "front-page" && shown === null);
  let description: string | null = null;
  if (showsIndex) description = page.site.tagline;
  else if (shown !== null) {
    description = filled(shown.seo?.description) ?? shown.preview.summary;
  } else description = page.termDescription;
  const cut = description === null ? null : shorten(description, DESCRIPTION_MAX_LENGTH);
  const title =
    filled(shown?.seo?.title) ??
    (page.kind === "front-page" ? page.site.name : (page.label ?? page.site.name));
  const image = shown === null ? null : previewImage(shown.seo?.image ?? shown.preview.image, page);

  const elements: HeadElement[] = [];
  const property = (name: string, content: string | number | null) => {
    if (content !== null) elements.push({ kind: "meta", property: name, content: String(content) });
  };
  if (cut !== null) elements.push({ kind: "meta", name: "description", content: cut });
  property("og:type", shown?.roles.index === true ? "article" : "website");
  property("og:site_name", page.site.name);
  property("og:locale", page.locale.replace(/-/g, "_"));
  property("og:title", title);
  property("og:description", cut);
  property("og:url", page.url);
  if (image !== null) {
    property("og:image", image.url);
    property("og:image:width", image.width);
    property("og:image:height", image.height);
    property("og:image:alt", image.alt);
  }
  return elements;
}

export default definePlugin({ head: headOf });
