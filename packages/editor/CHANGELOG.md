# @coreleaf/editor

## 0.6.1

### Patch Changes

- Updated dependencies [2baf026]
- Updated dependencies [5294623]
  - @coreleaf/schema@0.6.1

## 0.6.0

### Patch Changes

- Updated dependencies [18bce69]
- Updated dependencies [2ea6bff]
- Updated dependencies [afd868f]
- Updated dependencies [a859970]
- Updated dependencies [782be06]
- Updated dependencies [97e58d7]
- Updated dependencies [5ed7e08]
- Updated dependencies [3cad8da]
- Updated dependencies [38bc7f4]
- Updated dependencies [058f8ed]
- Updated dependencies [014e46b]
- Updated dependencies [5df85b8]
- Updated dependencies [e8eb451]
- Updated dependencies [b4f41e4]
- Updated dependencies [321ddc9]
- Updated dependencies [ff98f01]
- Updated dependencies [7f8b80e]
  - @coreleaf/schema@0.6.0

## 0.2.0

### Minor Changes

- 347e1f6: Plugins' blocks in the editor (ADR 0036): `GET /api/blocks` lists the blocks of installed plugins; the rich text editor inserts a running plugin's blocks from `/` and the Insert menu and edits them with a form generated from their attrs; a deactivated plugin's blocks are kept and locked. `@coreleaf/editor` adds `pluginBlockNode`.

### Patch Changes

- Updated dependencies
- Updated dependencies [d3fd9af]
- Updated dependencies [4bc7ab0]
- Updated dependencies [c4b074c]
- Updated dependencies [941878c]
- Updated dependencies
- Updated dependencies [a60aed6]
- Updated dependencies [4286913]
- Updated dependencies [5e14f12]
- Updated dependencies [5c15799]
- Updated dependencies [4e83a5f]
- Updated dependencies [099a322]
- Updated dependencies [6382a65]
- Updated dependencies [67fed65]
- Updated dependencies [632c568]
- Updated dependencies [e0eda13]
- Updated dependencies
- Updated dependencies [a97e365]
- Updated dependencies [79ae2a1]
- Updated dependencies [93d0c66]
- Updated dependencies [2213e28]
- Updated dependencies
- Updated dependencies [45c9cff]
- Updated dependencies [667f7c0]
- Updated dependencies [713dc5c]
- Updated dependencies [17e911e]
- Updated dependencies [6c96182]
- Updated dependencies [808ef4d]
  - @coreleaf/schema@0.5.0

## 0.1.1

### Patch Changes

- Updated dependencies [9dfb4fa]
- Updated dependencies [a0b777c]
- Updated dependencies [cb374dd]
- Updated dependencies [0de28d3]
- Updated dependencies [35ddee3]
- Updated dependencies [b747812]
- Updated dependencies [35ddee3]
- Updated dependencies [3c1cffb]
- Updated dependencies [13c70fe]
- Updated dependencies [d47a5a2]
- Updated dependencies [ec7b131]
- Updated dependencies [358ea3a]
- Updated dependencies [f3d0330]
- Updated dependencies [fa6b189]
- Updated dependencies [51ebd71]
- Updated dependencies [25e0760]
- Updated dependencies [172e521]
- Updated dependencies [f2ee650]
- Updated dependencies [44438c5]
  - @coreleaf/schema@0.4.0

## 0.1.0

### Minor Changes

- 4a8ee07: `@coreleaf/editor`: Tiptap extensions built from the content registry, conversion to and from stored documents, and link cleaning. Lists are also in the `list` group.
- 5345f88: The editor reads as text: styled headings, lists, quotes, code and dividers at a reading width, and a hint in an empty document. Images and videos are blocks with edit and remove actions; an image without alternative text opens its dialog when publishing fails. A stored node with `content: []` no longer breaks the editor.
- 88b9718: Pasting from Google Docs, Word and web pages keeps headings, lists, links, bold and italic, and nothing else. Pasted images are left out, with a notice to upload them to the media library.

### Patch Changes

- 500563e: Tests: the task 0 fixtures round-trip through the editor, and a document with every base block opens in the admin with no Content-Security-Policy error.
- 8ae5de5: Paste, checked against real clipboard captures: line breaks that end a block go (Google Docs ends every list item with two), a break between blocks becomes an empty paragraph, and a dropped element such as a video's `<iframe>` leaves no empty paragraph behind.
- Updated dependencies [dad1bd7]
- Updated dependencies [4a8ee07]
- Updated dependencies [36a1d42]
- Updated dependencies [99a5a20]
- Updated dependencies [c8991dd]
- Updated dependencies [5418be6]
- Updated dependencies [0e8bd4a]
- Updated dependencies [e0c6509]
- Updated dependencies [69e5414]
- Updated dependencies [2cbcff0]
- Updated dependencies [f8090cc]
- Updated dependencies [3fd1350]
- Updated dependencies [0f8f21b]
- Updated dependencies [f2b2c58]
- Updated dependencies [4341b34]
- Updated dependencies [a1f7dc0]
  - @coreleaf/schema@0.3.0
