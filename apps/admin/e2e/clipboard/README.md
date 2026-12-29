# Clipboard HTML for the paste tests

The paste tests (`../paste.spec.ts`) paste the HTML that Google Docs, Word and web pages put on the clipboard.

- `google-docs.captured.html` and `web-page.captured.html` are **real captures** (Chrome, 2026-12-07) with invented content: their text, links and the document's image (a plain gray bar) were replaced, and the markup kept as captured. The test checks the markup, not the words.
- `word.sample-not-captured.html` is **written by hand**, not captured: there was no machine with the Word desktop app. Until a capture replaces it, pasting from Word is tested only with this sample.
- `web-page.hand-written.html` is **written by hand on purpose**: it holds what a capture rarely does (scripts, `javascript:` links, headings, lists, an image, a code block), for the normalization's safety checks.

## Capturing

1. Open `capture.html` in a browser, straight from the disk. It is not part of the admin's build and sends nothing anywhere.
2. Choose the source and copy a passage from it with headings, bold and italic text, a link, a bulleted list, a numbered list and an image:
   - Google Docs: in Chrome.
   - Word: the desktop app on Windows, and on macOS if you can.
   - A web page: an article in Chrome.
3. Click the box and paste. The page shows the clipboard's `text/html` and downloads it as `<source>.captured.html`.
4. Check that the file holds nothing private (names, contacts, documents of others); replace such text with filler and keep the markup. Then put it here, in place of the matching sample.
5. In `../paste.spec.ts`, point the test to the new file and adjust what it expects to the captured passage.
