// @ts-check
// The preview bar's script (ADR 0027), served at /assets/core/<hash>/preview.js
// to preview pages only. Its button closes the tab the admin opened; a browser
// that refuses (a tab the reader opened by hand) keeps it open.
const button = document.querySelector("[data-cms-preview-close]");
button?.addEventListener("click", () => {
  window.close();
});
