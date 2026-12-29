# 0022. Editor and content registry

- Status: Accepted
- Date: 2026-12-05

## Context

Rich text is a ProseMirror-compatible document validated on the server against the content registry of `@coreleaf/schema` (ADR 0002). Phase 2 adds the editor, Tiptap. Risks:

- Tiptap's starter kit enables nodes and marks by default (strike, inline code, underline, hard break, depending on the version). If the editor allows something the registry does not, the user writes content the server refuses on save.
- Two copies of `prosemirror-model` (one from `@coreleaf/schema`, one from Tiptap) would create two incompatible schema classes.
- Embeds stored as HTML would let any script reach the site.
- Content pasted from Google Docs, Word or web pages carries styles, classes and arbitrary HTML.

## Decision

### One set of rules

- The base nodes and marks of phase 2 are registered in `@coreleaf/schema`: `paragraph`, `heading`, `bulletList`, `orderedList`, `listItem`, `blockquote`, `codeBlock`, `horizontalRule`, `hardBreak`, `image` and `embed`; the marks `bold`, `italic` and `link`. The server validates `richText` fields with that registry.
- `@coreleaf/editor` builds its extensions from the registry. The starter kit is configured explicitly: each of its extensions is enabled only when the registry has that node or mark, and every other one is turned off.
- A test compares the editor's schema with `registry.toProseMirrorSchema()` and fails if either has a node or mark the other lacks, or if their content expressions, groups or allowed marks differ.
- The lockfile has one version of `prosemirror-model`; a test of `@coreleaf/schema` fails otherwise, so CI does.
- The editor takes the document's content expression from the registry, and the lists are in the `list` group too, which the editor's list commands look for.
- Tiptap declares attributes the registry does not have (`orderedList.type`) and writes every attribute it declares. `toDocument` drops those, empty values and defaults (`orderedList.start` 1), so opening a document and saving it changes nothing; `image.alt: null` is kept.
- Adding a node or mark to the base set is a change to the registry, not to the editor.

### Attributes and links

- The base set has the minimum attributes: `heading.level` (1 to 6), `orderedList.start`, `codeBlock.language`, `image.media` and `image.alt`, `embed.url`, `link.href`. Unknown attributes are refused; adding an optional one later is an additive change of the registry.
- `link.href` accepts `https:`, `http:`, `mailto:`, `tel:`, a site path (`/…`) or an anchor (`#…`) and nothing else. It is checked as written and with HTML entities decoded; white space and control characters are refused anywhere rather than removed. The rule is the attribute's schema, so the editor, pasting and the API share it.

### Images and embeds

- `image` keeps the media id and the alt text, never a URL; its content is the caption. Images are chosen from the media library.
- `image.alt` is `null` while not filled in, which a draft allows and publishing refuses (`alt_required`); `""` means decorative, which the editor marks explicitly.
- The media of images are media references, like those of media fields (ADR 0015): they must exist, and a media item used inside rich text cannot be deleted. They are kept in `cms_content_media` (per entry, or per singleton and locale, by column), written with every save and renamed or deleted with their column by definition migrations. Documents stored before this table existed are registered by a data migration that runs once, under the schema lease, in batches of one transaction, resumable and logged, and recorded in `cms_settings` (`internal.data.content_media`). Unlike search labels, the server runs it before serving: until it has run, a media item used in an older document could be deleted. A boot that cannot get the lease or fails the run does not serve. Any node type declares which of its attributes hold media ids (one or an array) with `.meta(MEDIA_ID)` on the attribute's schema; the registry collects every one of them, so `image.media` and the nodes of plugins (galleries, covers) are covered by the same mechanism. Marks are not scanned.
- `embed` stores only a URL. The provider is derived from it (`normalizeEmbedUrl`), so the two cannot disagree. The URL must be an `https` address of a video of an allowed provider: YouTube (`watch`, `youtu.be`, `shorts`, `embed`, `m.youtube.com`) or Vimeo (`vimeo.com/<id>`, `player.vimeo.com/video/<id>`). The server stores the normalized URL, keeping only the start time of its parameters, and refuses any other. The hash of an unlisted Vimeo video is kept (`vimeo.com/<id>/<hash>`, `player.vimeo.com/video/<id>?h=<hash>`): without it the video does not play, and it ends up in the public HTML anyway. The embed's HTML is never stored; the render generates it (phase 3).
- Each allowed provider declares its embed origin (`https://www.youtube-nocookie.com`, `https://player.vimeo.com`). The admin's `frame-src` is built from that list (ADR 0018), and the editor shows the provider's player. A provider without a known embed origin is shown as a card with the provider and the URL.

### Documents the registry does not know

- A stored document with an unknown node, mark or attribute (imported content, a disabled plugin) is kept as it is: a write that does not send that field, or sends it equal to what is stored (compared on the server, never trusting a flag of the client), leaves it untouched and is not refused because of it. A changed document is validated in full.
- Publishing an entry whose document does not validate is refused, with an error on the field that names the unknown node, mark or attribute (`unknown_node`, `unknown_mark`, `unknown_attribute`). If a disabled plugin added it, the fix is to activate it again, not to publish what cannot be rendered. An entry already published stays so, and its other fields can be changed.
- The editor opens such a document read-only, with a notice, and the form does not send it. A version with nodes silently removed is never saved.

### In the admin

- The editor is a lazy chunk, loaded with the first rich text field. `@coreleaf/schema` keeps the registry (`registry.ts`) apart from the document's structure (`document.ts`), so the admin's initial chunk, which validates entries, does not bring the registry and ProseMirror with it.
- Tiptap's CSS is not injected (the admin's policy has no `'unsafe-inline'` for styles); the admin has the few rules ProseMirror needs.
- The toolbar is one row (`role="toolbar"`, one tab stop, arrows move along it), with icons and tooltips that give each control's name and shortcut (`⌘B` on Apple systems, `Ctrl+B` elsewhere, as ProseMirror reads `navigator.platform`). Groups: block type (a menu: normal text, headings 2 to 4); bold, italic, link; bulleted list, numbered list, quote; "Insert" (image, video, code block, divider). When it does not fit, the quote, then the numbered list, then the bulleted list move to "More"; nothing else ever does: images and videos are what people look for, and `/` is not found alone.
- The writing area reads as text, styled with the `--cms-*` tokens: headings of clearly different sizes, visible bullets and numbers, a quote with a side border, monospaced code, a divider, about 70ch wide and centered. It grows with its content, from about twelve lines, and never scrolls inside.
- An empty document shows "Type, or press / to insert a block": a ProseMirror plugin of `@coreleaf/editor` puts `class="is-empty"` and `data-placeholder` on its paragraph, and CSS shows it with `::before { content: attr(data-placeholder) }`. Attributes, not styles: nothing breaks the policy, and no `@tiptap/extensions`.
- Images and videos are blocks with their picture or player, the alternative text or the address below, and "Edit" and "Remove" while selected. One dialog inserts and edits an image: choose it from the library, then describe it, or mark it "Decorative image" (`alt=""`). An image not described shows "No alternative text", a button that opens the dialog: a reminder in a draft; when publishing, the error (`…content.3.attrs.alt`) takes the editor to that image and opens its dialog. Error paths inside a document keep the nodes' indices for that.
- `⌘K` (`Ctrl+K`) is the link, and only while the focus is in the editor: browsers use `Ctrl+K` for their search bar.
- `/` opens a list of blocks driven from the editor: the focus stays in the text, which points at the highlighted option with `aria-activedescendant`.
- Embedded players are framed with `sandbox` and `referrerpolicy="strict-origin-when-cross-origin"`: the admin sends `same-origin`, and YouTube refuses to play without a referrer.
- Errors inside a document (`…body.content.0.attrs.alt`) are shown on its field.

### Paste

- Pasted HTML goes through the editor's schema: anything without a node or mark in the registry is dropped or turned into plain text. No `style` or `class` attribute, unknown tag or script reaches the document.
- Before the schema reads it, `normalizePastedHtml` (`@coreleaf/editor`) removes what it would misread:
  - comments, Word's conditional comments among them, and scripts, styles, forms and frames;
  - Google Docs' `<b id="docs-internal-guid-…">` wrapper, which is not bold;
  - Word's list paragraphs (`mso-list`), which become real lists by their marker (`1.` numbered, `·` bulleted), one level: a nested level joins its list; `<o:p>` and other namespaced tags.
- Bold and italic given as styles (Google Docs) become `<strong>` and `<em>`, and every `style` attribute is removed. The schema would read styles through the CSSOM, which the admin's policy leaves empty: no `'unsafe-inline'` (ADR 0018).
- Pasted images, remote or `data:`, are neither downloaded nor inserted; the editor says how many were left out and asks to upload them to the library. Pasted links go through `cleanHref`, the rule of the registry.
- Tests paste clipboard HTML of Google Docs, Word and a web page in the admin, save, and check the stored document: valid in the registry (the server accepted it) and with its structure (headings, lists, links, bold, italic). Until real captures replace them, the files are representative samples written by hand, named and marked as not captured. A page outside the admin's build (`apps/admin/e2e/clipboard/capture.html`) captures them.

## Consequences

- The editor cannot produce a document the server refuses, and plugins that add blocks (phase 4) register them in one place.
- Strike, underline and inline code are not available until they are added to the registry. Tables are a candidate for after phase 2.
- New embed providers are a change to the allowlist, reviewed like a security change.

## Amendment (2026-12-21, ADR 0050)

`scripts/check-boundaries.ts` counts the versions of `prosemirror-model` (and of the other single-copy packages) among what the shipped workspaces reach; a tooling workspace (`apps/docs`) is left out. The test of `@coreleaf/schema` still counts the whole lockfile.
