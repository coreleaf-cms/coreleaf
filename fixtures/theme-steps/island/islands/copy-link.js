// The link to a post, as a button that copies it (ADR 0029, ADR 0058). The
// template renders a plain link, which works without JavaScript; this script
// only improves it where the browser can copy.

/**
 * @param {Element} element The island's container, around the link.
 * @param {{ url?: string }} props What the template passed to the island.
 */
export default function copyLink(element, props) {
  const link = element.querySelector("a");
  if (link === null || !navigator.clipboard) return;
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = link.textContent;
  button.addEventListener("click", async () => {
    await navigator.clipboard.writeText(new URL(props.url ?? link.href, location.href).href);
    button.setAttribute("aria-label", `${link.textContent} ✓`);
  });
  link.replaceWith(button);
}
