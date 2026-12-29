// @ts-check
// The header menu on small screens (ADR 0029, ADR 0058): a native <details>
// rendered by the layout, folded from the first paint and usable without
// JavaScript. This island only adds behaviour: Escape closes the menu and
// returns the focus to its summary, and a click outside or on a link closes
// it. If it never loads, the <details> still works.

/** @param {Element} element The island's container, around the <details>. */
export default function menuToggle(element) {
  const details = element.querySelector("details.nav-mobile");
  if (!(details instanceof HTMLDetailsElement)) return;
  const summary = details.querySelector("summary");
  details.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !details.open) return;
    details.open = false;
    summary?.focus();
  });
  details.addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest("a") !== null) details.open = false;
  });
  document.addEventListener("click", (event) => {
    if (details.open && event.target instanceof Node && !details.contains(event.target)) {
      details.open = false;
    }
  });
  // For the end-to-end tests; nothing is styled by it.
  details.dataset["enhanced"] = "";
}
