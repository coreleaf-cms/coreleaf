import { parseUrl } from "./internal/url.ts";

/**
 * The addresses a link in rich text may have (ADR 0022). An allowlist: only
 * `https:`, `http:`, `mailto:`, `tel:`, a site path (`/…`) or an anchor
 * (`#…`). Everything else, `javascript:`, `data:` and `vbscript:` included,
 * is refused. The editor, the paste rules and the API share it through the
 * registry.
 */

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  colon: ":",
  sol: "/",
  bsol: "\\",
  tab: "\t",
  newline: "\n",
  nbsp: " ",
};

/** HTML character references decoded, so an encoded scheme cannot hide. */
function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);?/gi, (match, body: string) => {
    if (body.startsWith("#")) {
      const hex = body[1] === "x" || body[1] === "X";
      const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
      return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

/** White space and control characters: browsers drop some of them inside a URL. */
const UNSAFE_CHARACTERS = /[\s\p{Cc}\p{Cf}]/u;

function allowed(url: string): boolean {
  // `//host` and `/\host` leave the site without naming a scheme.
  if (url.startsWith("/")) return !/^\/[/\\]/.test(url);
  if (url.startsWith("#")) return true;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase();
  if (scheme === "mailto" || scheme === "tel") return url.length > scheme.length + 1;
  if (scheme === "http" || scheme === "https") {
    return /^https?:\/\/[^/\\]/i.test(url) && parseUrl(url) !== null;
  }
  return false;
}

/**
 * Whether `href` may be stored. It is checked as written and as a browser
 * could read it (entities decoded); white space and control characters are
 * refused anywhere, never silently removed.
 */
export function isSafeHref(href: string): boolean {
  const decoded = decodeEntities(href);
  if (UNSAFE_CHARACTERS.test(href) || UNSAFE_CHARACTERS.test(decoded)) return false;
  return allowed(href) && allowed(decoded);
}
