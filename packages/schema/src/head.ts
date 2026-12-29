import { z } from "zod";
import { isSafeHref } from "./link.ts";

/**
 * What a plugin adds to the `<head>` of public pages (`render:head`,
 * ADR 0038): elements described as data, which the core serializes and
 * escapes. Never a script that runs, a stylesheet, a refresh or a policy:
 * `meta` has no `http-equiv`, `link` takes a closed list of relations, and
 * JSON-LD is a data block.
 */

/** Names and properties the core writes itself: a plugin's second one would contradict it. */
export const CORE_HEAD_META = ["viewport", "robots", "charset"] as const;

/** Relations a plugin's link may have: none loads a script or a stylesheet. */
export const HEAD_LINK_RELS = [
  "alternate",
  "author",
  "license",
  "me",
  "help",
  "search",
  "prev",
  "next",
  "preconnect",
  "dns-prefetch",
  "icon",
  "apple-touch-icon",
  "manifest",
] as const;

const Text = (max: number) =>
  z
    .string()
    .max(max)
    // Control characters have no place in an attribute.
    // biome-ignore lint/suspicious/noControlCharactersInRegex: refusing them is the point
    .refine((value) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value), {
      message: "Remove the control characters",
    });

const Href = Text(2048).refine((href) => isSafeHref(href), {
  message: "Use an http(s) URL or a path on the site",
});

const MetaName = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9:._-]{0,99}$/, "Use a name such as twitter:card or og:image");

export const HeadMetaSchema = z
  .strictObject({
    kind: z.literal("meta"),
    name: MetaName.optional(),
    property: MetaName.optional(),
    content: Text(2000),
  })
  .superRefine((meta, ctx) => {
    if ((meta.name === undefined) === (meta.property === undefined)) {
      ctx.addIssue({ code: "custom", message: "Give a name or a property, not both" });
    }
    const key = (meta.name ?? meta.property ?? "").toLowerCase();
    if ((CORE_HEAD_META as readonly string[]).includes(key)) {
      ctx.addIssue({
        code: "custom",
        path: [meta.name === undefined ? "property" : "name"],
        message: `The core writes "${key}" itself`,
      });
    }
  });

export const HeadLinkSchema = z.strictObject({
  kind: z.literal("link"),
  rel: z.enum(HEAD_LINK_RELS),
  href: Href,
  hreflang: z
    .string()
    .regex(
      /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$|^x-default$/,
      "Use a language tag such as es or pt-BR",
    )
    .optional(),
  type: z
    .string()
    .regex(/^[a-z]+\/[a-z0-9.+-]+$/, "Use a media type such as application/rss+xml")
    .optional(),
  title: Text(300).optional(),
  sizes: z
    .string()
    .regex(/^(?:any|\d+x\d+(?: \d+x\d+)*)$/, "Use sizes such as 32x32 or any")
    .optional(),
});

/** A string's length in UTF-8 bytes, without platform APIs. */
function utf8Length(text: string): number {
  let bytes = 0;
  for (const character of text) {
    const point = character.codePointAt(0) ?? 0;
    bytes += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/** At most this many bytes of JSON per block. */
export const JSON_LD_MAX_BYTES = 64 * 1024;

export const HeadJsonLdSchema = z.strictObject({
  kind: z.literal("jsonLd"),
  /** A JSON value: an object with `@context` and `@type`, or a list of them. */
  data: z.json().refine((data) => utf8Length(JSON.stringify(data)) <= JSON_LD_MAX_BYTES, {
    message: `JSON-LD is at most ${JSON_LD_MAX_BYTES / 1024} KB`,
  }),
});

export const HeadElementSchema = z.discriminatedUnion("kind", [
  HeadMetaSchema,
  HeadLinkSchema,
  HeadJsonLdSchema,
]);

/** What one plugin adds to one page: at most 50 elements. */
export const HeadElementsSchema = z.array(HeadElementSchema).max(50);

export type HeadElement = z.infer<typeof HeadElementSchema>;
export type HeadMeta = z.infer<typeof HeadMetaSchema>;
export type HeadLink = z.infer<typeof HeadLinkSchema>;
export type HeadJsonLd = z.infer<typeof HeadJsonLdSchema>;

/** A meta name or property, or a family of them: `og:*` is every `og:` key. */
const MetaPattern = z
  .string()
  .regex(
    /^[a-zA-Z][a-zA-Z0-9:._-]{0,99}$|^[a-zA-Z][a-zA-Z0-9._-]{0,97}:\*$/,
    "Use a name such as description, or a family such as og:*",
  );

/**
 * What a plugin writes in the head (ADR 0038, 0048), in `plugin.json`: the
 * meta keys (names or properties, `og:*` for a family), whether it writes
 * JSON-LD, and its links' relations. Read without running its code: the
 * render leaves out what it did not declare, and the admin sees two plugins
 * that write the same keys before activating the second.
 */
export const HeadDeclarationSchema = z
  .strictObject({
    meta: z.array(MetaPattern).max(50).default([]),
    jsonLd: z.boolean().default(false),
    links: z.array(z.enum(HEAD_LINK_RELS)).default([]),
  })
  .refine((head) => head.meta.length > 0 || head.jsonLd || head.links.length > 0, {
    message: "Declare what it writes in the head: meta keys, jsonLd or links",
  });

export type HeadDeclaration = z.output<typeof HeadDeclarationSchema>;

/** The key two plugins may both write: a meta's name or property, `jsonLd`, or `link:<rel>`. */
export function headKeyOf(element: HeadElement): string {
  if (element.kind === "meta") return (element.name ?? element.property ?? "").toLowerCase();
  return element.kind === "jsonLd" ? "jsonLd" : `link:${element.rel}`;
}

const metaMatches = (pattern: string, key: string): boolean => {
  const lower = pattern.toLowerCase();
  return lower.endsWith(":*") ? key.startsWith(lower.slice(0, -1)) : key === lower;
};

/** Whether a declaration covers a key (`headKeyOf`). */
export function headDeclares(declaration: HeadDeclaration, key: string): boolean {
  if (key === "jsonLd") return declaration.jsonLd;
  if (key.startsWith("link:")) {
    return (declaration.links as readonly string[]).includes(key.slice("link:".length));
  }
  return declaration.meta.some((pattern) => metaMatches(pattern, key));
}

/**
 * What `a` and `b` both write, as people read it: for each meta key or family
 * of `a` that meets one of `b`'s, the narrower of the two (`og:title` rather
 * than `og:*`), then `JSON-LD` and `link rel="…"`. Empty when they write
 * nothing in common.
 */
export function headOverlap(a: HeadDeclaration, b: HeadDeclaration): string[] {
  const out: string[] = [];
  const family = (pattern: string) => pattern.endsWith(":*");
  const covers = (pattern: string, other: string) =>
    metaMatches(pattern, family(other) ? other.toLowerCase().slice(0, -1) : other.toLowerCase());
  for (const pattern of a.meta) {
    for (const other of b.meta) {
      if (!covers(pattern, other) && !covers(other, pattern)) continue;
      const narrower = family(pattern) && !family(other) ? other : pattern;
      if (!out.includes(narrower)) out.push(narrower);
    }
  }
  if (a.jsonLd && b.jsonLd) out.push("JSON-LD");
  for (const rel of a.links) if (b.links.includes(rel)) out.push(`link rel="${rel}"`);
  return out;
}
