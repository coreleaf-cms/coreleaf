import {
  type ContentDocument,
  type ContentNode,
  createBaseContentRegistry,
} from "@coreleaf/schema";
import {
  blogPost,
  eventHotels,
  landingHome,
  shopContact,
  syntheticRichText,
} from "@coreleaf/schema/fixtures";
import { Editor } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { toDocument, toEditorContent } from "./document.ts";
import { createExtensions } from "./extensions.ts";

/**
 * The real pages of phase 1, task 0 through the editor (phase 2, task 6).
 * They use blocks of themes and plugins that the base registry does not have
 * (plugin nodes are phase 4): `strip` takes those out from an explicit list and
 * reports what it took, and each test checks that report, so a round trip can
 * never pass empty without anyone noticing. Layout blocks that hold blocks are
 * unwrapped (their content stays, their own attributes go); the others are
 * dropped with what they hold.
 */

const registry = createBaseContentRegistry();
const extensions = createExtensions(registry);

/** What is outside the base registry, by name. Nothing else is touched. */
const OUTSIDE = {
  unwrap: ["group", "columns", "column", "hero", "heroSlide", "mediaText", "cards", "card"],
  drop: ["membership/gate", "contact-forms/form", "festival/rateBanner", "buttons", "logoCloud"],
  /** Embeds of providers the base registry does not allow, by the fixture's `provider`. */
  embedsOf: ["google-maps"],
  attrs: [
    "heading.id",
    "heading.textAlign",
    "paragraph.textAlign",
    "image.href",
    "image.size",
    "embed.provider",
    "embed.title",
    "blockquote.cite",
  ],
  marks: ["code"],
} as const;

type Report = Record<string, number>;

function strip(document: ContentDocument): { document: ContentDocument; removed: Report } {
  const removed: Report = {};
  const count = (key: string) => {
    removed[key] = (removed[key] ?? 0) + 1;
  };
  const unwrap: readonly string[] = OUTSIDE.unwrap;
  const drop: readonly string[] = OUTSIDE.drop;
  const embedsOf: readonly string[] = OUTSIDE.embedsOf;
  const attrs: readonly string[] = OUTSIDE.attrs;
  const marks: readonly string[] = OUTSIDE.marks;

  const visit = (node: ContentNode): ContentNode[] => {
    if (drop.includes(node.type)) {
      count(`drop ${node.type}`);
      return [];
    }
    const provider = node.attrs?.["provider"];
    if (node.type === "embed" && typeof provider === "string" && embedsOf.includes(provider)) {
      count(`drop embed ${provider}`);
      return [];
    }
    if (unwrap.includes(node.type)) {
      count(`unwrap ${node.type}`);
      return children(node.content ?? []);
    }
    const out: ContentNode = { ...node };
    if (node.attrs !== undefined) {
      const kept = Object.fromEntries(
        Object.entries(node.attrs).filter(([name]) => {
          const outside = attrs.includes(`${node.type}.${name}`);
          if (outside) count(`${node.type}.${name}`);
          return !outside;
        }),
      );
      if (Object.keys(kept).length > 0) out.attrs = kept;
      else delete out.attrs;
    }
    if (node.marks !== undefined) {
      const kept = node.marks.filter((mark) => {
        const outside = marks.includes(mark.type);
        if (outside) count(`mark ${mark.type}`);
        return !outside;
      });
      if (kept.length > 0) out.marks = kept;
      else delete out.marks;
    }
    if (node.content !== undefined) out.content = merge(children(node.content));
    return [out];
  };
  const children = (content: readonly ContentNode[]): ContentNode[] => content.flatMap(visit);
  return {
    document: { ...document, content: merge(children(document.content)) },
    removed,
  };
}

/** Neighbouring texts with the same marks are one text, as the editor keeps them. */
function merge(content: ContentNode[]): ContentNode[] {
  const out: ContentNode[] = [];
  for (const node of content) {
    const last = out.at(-1);
    if (
      last?.type === "text" &&
      node.type === "text" &&
      JSON.stringify(last.marks ?? []) === JSON.stringify(node.marks ?? [])
    ) {
      out[out.length - 1] = { ...last, text: `${last.text ?? ""}${node.text ?? ""}` };
    } else {
      out.push(node);
    }
  }
  return out;
}

/** Opens a document in the editor, types and takes the text back out, and saves. */
function loadEditSave(document: ContentDocument): ContentDocument {
  const editor = new Editor({
    element: null,
    extensions,
    content: toEditorContent(document),
    injectCSS: false,
  });
  const end = editor.state.doc.content.size;
  // Into the first text block, wherever it is.
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at === -1 && node.isTextblock) at = pos + 1;
    return at === -1;
  });
  expect(at).toBeGreaterThan(0);
  editor.commands.insertContentAt(at, { type: "text", text: "x" });
  expect(editor.state.doc.content.size).toBe(end + 1);
  editor.commands.deleteRange({ from: at, to: at + 1 });
  expect(editor.state.doc.content.size).toBe(end);
  const saved = toDocument(editor.getJSON());
  editor.destroy();
  return saved;
}

// Pinned: a change to a fixture or to the list shows here.
const cases: [string, ContentDocument, Report][] = [
  [
    "blog post",
    blogPost.body,
    { "heading.id": 5, "image.href": 2, "drop membership/gate": 1, "unwrap group": 1 },
  ],
  [
    "shop contact",
    shopContact.body,
    {
      "unwrap columns": 1,
      "unwrap column": 2,
      "drop contact-forms/form": 1,
      "drop embed google-maps": 1,
    },
  ],
  [
    "festival hotels",
    eventHotels.body,
    {
      "drop festival/rateBanner": 1,
      "unwrap group": 1,
      "heading.textAlign": 3,
      "paragraph.textAlign": 1,
      "drop buttons": 1,
      "unwrap columns": 1,
      "unwrap column": 3,
      "image.size": 4,
    },
  ],
  [
    "agency home",
    landingHome.body,
    {
      "unwrap hero": 1,
      "unwrap heroSlide": 3,
      "unwrap mediaText": 1,
      "unwrap group": 1,
      "unwrap cards": 2,
      "unwrap card": 7,
      "drop logoCloud": 1,
    },
  ],
  // Without the code mark, the whole page: every block. Its video's provider
  // and title, and the quote's source, are attributes the base registry does
  // not have (ADR 0022).
  [
    "synthetic rich text",
    syntheticRichText.body,
    { "mark code": 1, "embed.provider": 1, "embed.title": 1, "blockquote.cite": 1 },
  ],
];

describe("task 0 fixtures through the editor", () => {
  it.each(cases)(
    "%s: loads, edits and saves without changing its structure",
    (_, body, expected) => {
      const { document, removed } = strip(body);
      expect(removed).toEqual(expected);
      // What the server stores (normalized: a video's address in its canonical form).
      const stored = registry.documentSchema.parse(document);
      const saved = loadEditSave(stored);
      expect(saved).toEqual(stored);
      expect(registry.documentSchema.parse(saved)).toEqual(saved);
    },
  );

  it("keeps something of every page: no round trip passes empty", () => {
    for (const [name, body] of cases) {
      expect(strip(body).document.content.length, name).toBeGreaterThan(2);
    }
  });

  it("the synthetic page, without the code mark, keeps every block", () => {
    const { document } = strip(syntheticRichText.body);
    expect(document.content.map((node) => node.type)).toEqual(
      syntheticRichText.body.content.map((node) => node.type),
    );
  });
});
