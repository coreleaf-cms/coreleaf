import {
  type ContentDocument,
  type ContentNode,
  EMBED_PROVIDERS,
  imageSources,
  isSafeHref,
  type Mark,
  normalizeEmbedUrl,
  type PublicMedia,
} from "@coreleaf/schema";
import { type ComponentChild, type ComponentChildren, Fragment, h, type VNode } from "preact";
import { recordBlock } from "./islands.ts";

/**
 * Rich text rendered from the content registry (ADR 0022, ADR 0027): one
 * component per node and mark of the base registry. Text always goes through
 * Preact's escaping; nothing is inserted as raw HTML.
 */

/** What rendering a document needs besides the document. */
/**
 * What a plugin's block loaded for this page (ADR 0036): its data, or
 * `missing` when its load failed, timed out or did not run for this node.
 */
export type BlockDataState =
  | {
      readonly status: "loaded";
      readonly data: unknown;
      /** Which showing of the block, with its attrs, on the page this is, from 1. */
      readonly appearance?: number;
    }
  | { readonly status: "missing" };

export interface RichTextContext {
  /** The media an image node points to, resolved; `undefined` when it is gone. */
  readonly media: (id: string) => PublicMedia | undefined;
  /** The `sizes` of images; the theme gives it. Default: `100vw`. */
  readonly sizes?: string | undefined;
  /** Called for each node or mark type without a component; it renders nothing. */
  readonly onUnknown?: ((kind: "node" | "mark", type: string) => void) | undefined;
  /**
   * What a node type without a component shows instead of nothing: the
   * preview's notice of the core (ADR 0027). The public site leaves it unset.
   */
  readonly unknownNode?: ((type: string) => ComponentChildren) | undefined;
  /** The data a plugin's block loaded before the render; the pipeline gives it. */
  readonly blockData?: ((node: ContentNode) => BlockDataState) | undefined;
}

export interface NodeRenderProps {
  readonly node: ContentNode;
  /** The node's content, already rendered. */
  readonly children: ComponentChildren;
  readonly context: RichTextContext;
}

export interface MarkRenderProps {
  readonly mark: Mark;
  readonly children: ComponentChildren;
}

export type NodeRender = (props: NodeRenderProps) => ComponentChild;
export type MarkRender = (props: MarkRenderProps) => ComponentChild;

/** The `sizes` of an image when the theme gives none. */
export const DEFAULT_IMAGE_SIZES = "100vw";

const attr = (node: ContentNode, name: string): unknown => node.attrs?.[name];

/** Only `[a-z0-9+#-]`: a language name becomes a class. */
const LANGUAGE = /^[a-z0-9+#-]{1,50}$/i;

/** The referrer an embed's player gets: the site's origin, never the page's path. */
export const EMBED_REFERRER_POLICY = "strict-origin-when-cross-origin";
export const EMBED_ALLOW = "fullscreen; picture-in-picture; encrypted-media";

/** The player URL of an embed, or `null` when its URL is not an allowed video. */
export function embedPlayerUrl(url: string): { src: string; title: string } | null {
  const embed = normalizeEmbedUrl(url);
  if (embed === null) return null;
  const player = new URL(embed.playerUrl);
  // Vimeo's "do not track"; YouTube's player is already youtube-nocookie.com.
  if (embed.provider === "vimeo") player.searchParams.set("dnt", "1");
  return { src: player.href, title: `${EMBED_PROVIDERS[embed.provider].label} video` };
}

function image({ node, children, context }: NodeRenderProps): ComponentChild {
  const id = attr(node, "media");
  const media = typeof id === "string" ? context.media(id) : undefined;
  if (media === undefined) return null;
  const own = attr(node, "alt");
  const alt = typeof own === "string" ? own : (media.alt ?? "");
  const hasCaption = node.content !== undefined && node.content.length > 0;
  const sources = imageSources(media);
  return h(
    "figure",
    null,
    h("img", {
      src: sources.src,
      ...(sources.srcset !== undefined && {
        srcset: sources.srcset,
        sizes: context.sizes ?? DEFAULT_IMAGE_SIZES,
      }),
      alt,
      ...(media.width !== null && { width: media.width }),
      ...(media.height !== null && { height: media.height }),
      loading: "lazy",
      decoding: "async",
    }),
    hasCaption ? h("figcaption", null, children) : null,
  );
}

function embed({ node }: NodeRenderProps): ComponentChild {
  const url = attr(node, "url");
  const player = typeof url === "string" ? embedPlayerUrl(url) : null;
  if (player === null) return null;
  return h(
    "div",
    { class: "embed" },
    h("iframe", {
      src: player.src,
      title: player.title,
      width: 560,
      height: 315,
      loading: "lazy",
      referrerpolicy: EMBED_REFERRER_POLICY,
      allow: EMBED_ALLOW,
      allowfullscreen: true,
    }),
  );
}

/** Components for every node type of the base registry. */
export const NODE_RENDERS: Readonly<Record<string, NodeRender>> = {
  paragraph: ({ children }) => h("p", null, children),
  heading: ({ node, children }) => {
    const level = attr(node, "level");
    const n = typeof level === "number" && level >= 1 && level <= 6 ? Math.trunc(level) : 2;
    return h(`h${n}`, null, children);
  },
  bulletList: ({ children }) => h("ul", null, children),
  orderedList: ({ node, children }) => {
    const start = attr(node, "start");
    return h("ol", typeof start === "number" && start !== 1 ? { start } : null, children);
  },
  listItem: ({ children }) => h("li", null, children),
  blockquote: ({ children }) => h("blockquote", null, children),
  codeBlock: ({ node, children }) => {
    const language = attr(node, "language");
    const valid = typeof language === "string" && LANGUAGE.test(language);
    return h("pre", null, h("code", valid ? { class: `language-${language}` } : null, children));
  },
  horizontalRule: () => h("hr", null),
  hardBreak: () => h("br", null),
  image,
  embed,
};

/** Components for every mark type of the base registry. */
export const MARK_RENDERS: Readonly<Record<string, MarkRender>> = {
  bold: ({ children }) => h("strong", null, children),
  italic: ({ children }) => h("em", null, children),
  // Checked again although the document was validated (defence in depth):
  // a refused address renders its text without a link.
  link: ({ mark, children }) => {
    const href = mark.attrs?.["href"];
    return typeof href === "string" && isSafeHref(href)
      ? h("a", { href }, children)
      : h(Fragment, null, children);
  },
};

export interface RenderOverrides {
  readonly nodes?: Readonly<Record<string, NodeRender>> | undefined;
  readonly marks?: Readonly<Record<string, MarkRender>> | undefined;
}

/** A document as a Preact tree; a theme's overrides win over the base components. */
export function renderRichText(
  document: ContentDocument,
  context: RichTextContext,
  overrides: RenderOverrides = {},
): VNode {
  const nodeRender = (type: string) =>
    (Object.hasOwn(overrides.nodes ?? {}, type) ? overrides.nodes?.[type] : undefined) ??
    (Object.hasOwn(NODE_RENDERS, type) ? NODE_RENDERS[type] : undefined);
  const markRender = (type: string) =>
    (Object.hasOwn(overrides.marks ?? {}, type) ? overrides.marks?.[type] : undefined) ??
    (Object.hasOwn(MARK_RENDERS, type) ? MARK_RENDERS[type] : undefined);

  const text = (node: ContentNode): ComponentChildren => {
    let out: ComponentChildren = node.text ?? "";
    // The first mark is the outermost element.
    for (const mark of [...(node.marks ?? [])].reverse()) {
      const render = markRender(mark.type);
      if (render === undefined) {
        context.onUnknown?.("mark", mark.type);
        continue;
      }
      out = h(render, { mark, children: out });
    }
    return out;
  };

  const visit = (nodes: readonly ContentNode[]): ComponentChildren[] =>
    nodes.map((node) => {
      if (node.type === "text") return text(node);
      const render = nodeRender(node.type);
      if (render === undefined) {
        context.onUnknown?.("node", node.type);
        return context.unknownNode?.(node.type) ?? null;
      }
      recordBlock(node.type);
      return h(render, { node, context, children: visit(node.content ?? []) });
    });

  return h(Fragment, null, visit(document.content));
}
