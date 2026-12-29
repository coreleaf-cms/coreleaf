import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";

/**
 * Pasted HTML before the editor's schema reads it (ADR 0022). The schema
 * already keeps only what the registry knows (no `style`, `class` or unknown
 * tag reaches a document, and links go through `cleanHref`); this removes what
 * it would misread: Word's list markers and namespaced tags, Google Docs'
 * wrapper, scripts, comments and images, which are never downloaded nor
 * inserted. Bold and italic given as styles become `<strong>` and `<em>`, and
 * every `style` goes: the schema would read them through the CSSOM, which the
 * admin's policy keeps empty (no `'unsafe-inline'`, ADR 0018). Runs in the
 * browser: it needs `DOMParser`.
 */

export interface PastedHtml {
  html: string;
  /** How many images were left out. */
  images: number;
}

/** Elements whose content is not text to keep. */
const DROPPED = [
  "script",
  "style",
  "meta",
  "link",
  "title",
  "template",
  "noscript",
  "iframe",
  "object",
  "embed",
  "button",
  "input",
  "select",
  "textarea",
  "picture source",
  "br.Apple-interchange-newline",
].join(", ");

/** What makes an element worth keeping without any text. */
const CONTENT = "img, hr, br, figure[data-media], div[data-embed]";

function unwrap(element: Element): void {
  element.replaceWith(...element.childNodes);
}

/** Removes `element` and its ancestors up to `stop` while they hold nothing. */
function pruneEmpty(element: Element | null, stop: Element): void {
  let current = element;
  while (
    current !== null &&
    current !== stop &&
    (current.textContent ?? "").trim() === "" &&
    current.querySelector(CONTENT) === null
  ) {
    const parent = current.parentElement;
    current.remove();
    current = parent;
  }
}

/** Blocks whose last line breaks would only add empty lines. */
const BLOCKS = "p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th";

/** Whether nothing with text or content follows `node` inside `block`. */
function endsBlock(node: Node, block: Element): boolean {
  for (let current: Node | null = node; current !== null && current !== block; ) {
    for (let next = current.nextSibling; next !== null; next = next.nextSibling) {
      if ((next.textContent ?? "").trim() !== "") return false;
      if (
        next.nodeType === 1 &&
        ((next as Element).matches(CONTENT) || (next as Element).querySelector(CONTENT) !== null)
      ) {
        return false;
      }
    }
    current = current.parentNode;
  }
  return true;
}

/**
 * Line breaks that end a block: Google Docs ends every list item with two,
 * and puts one between blocks for an empty line.
 * The last ones go first, so a run of them goes whole.
 */
function trailingBreaks(document: Document, body: HTMLElement): void {
  // A break between blocks is an empty line of the document: an empty paragraph.
  for (const br of [...body.querySelectorAll(":scope > br")]) {
    br.replaceWith(document.createElement("p"));
  }
  for (const br of [...body.querySelectorAll("br")].reverse()) {
    const block = br.parentElement?.closest(BLOCKS);
    if (block !== null && block !== undefined && endsBlock(br, block)) br.remove();
  }
}

/** The declarations of a `style` attribute, by lower-case property. */
function declarations(element: Element): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of (element.getAttribute("style") ?? "").split(";")) {
    const colon = part.indexOf(":");
    if (colon > 0) {
      out.set(
        part.slice(0, colon).trim().toLowerCase(),
        part
          .slice(colon + 1)
          .trim()
          .toLowerCase(),
      );
    }
  }
  return out;
}

const BOLD = /^(bold(er)?|[5-9]\d{2,})$/;
const NOT_BOLD = /^(normal|lighter|[1-4]\d{2})$/;

/** Bold and italic from styles as tags, the way Tiptap's own rules read them; then no `style`. */
function stylesToTags(document: Document, body: HTMLElement): void {
  const wrap = (element: Element, tag: string) => {
    const inner = document.createElement(tag);
    inner.append(...element.childNodes);
    element.append(inner);
  };
  for (const element of [...body.querySelectorAll("[style]")]) {
    const style = declarations(element);
    const weight = style.get("font-weight") ?? "";
    const fontStyle = style.get("font-style") ?? "";
    element.removeAttribute("style");
    const tag = element.localName;
    if ((tag === "b" || tag === "strong") && NOT_BOLD.test(weight)) unwrap(element);
    else if ((tag === "i" || tag === "em") && fontStyle === "normal") unwrap(element);
    else if (/^h[1-6]$/.test(tag)) continue;
    else {
      if (BOLD.test(weight)) wrap(element, "strong");
      if (fontStyle === "italic" || fontStyle === "oblique") wrap(element, "em");
    }
  }
}

function removeComments(document: Document): void {
  const walker = document.createTreeWalker(document, NodeFilter.SHOW_COMMENT);
  const comments: Node[] = [];
  while (walker.nextNode() !== null) comments.push(walker.currentNode);
  for (const comment of comments) comment.parentNode?.removeChild(comment);
}

const WORD_LIST = /mso-list:\s*(l\d+)\s+level\d+/i;
const WORD_MARKER = /mso-list:\s*ignore/i;
/** `1.`, `a)`, `(iv)`: a numbered item; anything else (`·`, `o`, `§`) is a bullet. */
const NUMBERED = /^\(?[0-9a-z]{1,5}[.)]$/i;

/**
 * Word writes list items as paragraphs with `mso-list` and a typed marker.
 * They become real lists, one level: nested levels join their list.
 */
function wordLists(document: Document, body: HTMLElement): void {
  for (const paragraph of [...body.querySelectorAll("p")]) {
    const list = WORD_LIST.exec(paragraph.getAttribute("style") ?? "")?.[1];
    if (list === undefined) continue;
    const marker = [...paragraph.querySelectorAll("span")].find((span) =>
      WORD_MARKER.test(span.getAttribute("style") ?? ""),
    );
    const numbered = NUMBERED.test((marker?.textContent ?? "").trim());
    if (marker !== undefined) {
      const parent = marker.parentElement;
      marker.remove();
      pruneEmpty(parent, paragraph);
    }
    const tag = numbered ? "ol" : "ul";
    const previous = paragraph.previousElementSibling;
    let target =
      previous !== null &&
      previous.localName === tag &&
      previous.getAttribute("data-word-list") === list
        ? previous
        : null;
    if (target === null) {
      target = document.createElement(tag);
      target.setAttribute("data-word-list", list);
      paragraph.before(target);
    }
    const item = document.createElement("li");
    const content = document.createElement("p");
    content.append(...paragraph.childNodes);
    item.append(content);
    target.append(item);
    paragraph.remove();
  }
}

export function normalizePastedHtml(html: string): PastedHtml {
  const document = new DOMParser().parseFromString(html, "text/html");
  const { body } = document;
  // Word's conditional comments (`<!--[if gte vml 1]>`) go with the rest.
  removeComments(document);
  // A dropped element leaves no empty block behind (a video's `<p><iframe>`).
  for (const element of [...body.querySelectorAll(DROPPED)]) {
    const parent = element.parentElement;
    element.remove();
    pruneEmpty(parent, body);
  }
  // Google Docs wraps everything in a `<b>` that is not bold.
  for (const element of [...body.querySelectorAll('b[id^="docs-internal-guid"]')]) {
    unwrap(element);
  }
  const images = [...body.querySelectorAll("img")];
  for (const image of images) {
    const parent = image.parentElement;
    image.remove();
    pruneEmpty(parent, body);
  }
  for (const element of [...body.querySelectorAll("picture")]) element.remove();
  wordLists(document, body);
  stylesToTags(document, body);
  // Office's namespaced tags: `<o:p>` holds only spacing, the others wrap content.
  for (const element of [...body.querySelectorAll("*")]) {
    if (!element.localName.includes(":")) continue;
    if (element.localName === "o:p") {
      const parent = element.parentElement;
      element.remove();
      pruneEmpty(parent, body);
    } else {
      unwrap(element);
    }
  }
  trailingBreaks(document, body);
  return { html: body.innerHTML, images: images.length };
}

export interface PasteRulesOptions {
  /** After each paste of HTML: how many images were left out, `0` included. */
  onImagesDropped: (count: number) => void;
}

export const PasteRules = Extension.create<PasteRulesOptions>({
  name: "pasteRules",
  addOptions: () => ({ onImagesDropped: () => {} }),
  addProseMirrorPlugins() {
    const { onImagesDropped } = this.options;
    return [
      new Plugin({
        key: new PluginKey("pasteRules"),
        props: {
          transformPastedHTML: (html) => {
            const pasted = normalizePastedHtml(html);
            onImagesDropped(pasted.images);
            return pasted.html;
          },
        },
      }),
    ];
  },
});
