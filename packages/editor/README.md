# @coreleaf/editor

The Tiptap editor of rich text, built from the content registry of `@coreleaf/schema` (ADR 0022).

- `createExtensions(registry)`: the extensions, only for the nodes and marks the registry has.
- `toEditorContent` and `toDocument`: between the stored document and the editor's JSON.
- `normalizePastedHtml`: pasted HTML cleaned before the schema reads it (Word lists, Google Docs' wrapper, comments, scripts); images are left out and counted. `createExtensions(registry, { onImagesDropped })` applies it to every paste.
- `createExtensions(registry, { placeholder })`: a hint in an empty document, as `data-placeholder` on its paragraph (shown by the host's CSS).
- `cleanHref`: a typed or pasted address as it can be stored, or `null`.

Adding a node or mark starts in the registry; `schema.test.ts` fails while the two differ.
