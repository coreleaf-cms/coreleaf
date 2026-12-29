// @ts-check
// The islands loader (ADR 0029), served at /assets/core/<hash>/islands.js to
// pages that have islands. It runs in the browser as it is: no build step.
// The server checked each island's props against its schema while rendering
// and wrote them in `data-cms-props`; here they are only parsed. An island
// whose module or props fail keeps the server's HTML and logs a warning: the
// page still works. An island marked `data-cms-load="visible"` is imported
// only when it comes near the screen; its script is not preloaded.
//
// Two kinds of island (ADR 0058): a Liquid theme's, marked `data-cms-mount`,
// is a plain ES module whose default export the loader calls with the
// element and the props; it improves HTML that already works. A plugin's is
// a Preact component the loader hydrates. Preact is imported only for those:
// a page whose islands are all its theme's never loads it.

/** How far from the screen a waiting island starts loading. */
const NEAR = "200px";

/** @param {Element} element */
async function loadIsland(element) {
  const name = element.getAttribute("data-cms-island");
  if (name === null) return;
  try {
    /** @type {unknown} */
    const props = JSON.parse(element.getAttribute("data-cms-props") ?? "{}");
    // `cms-island/<name>` is in the page's import map: the theme's or a plugin's file, hashed.
    /** @type {{ default?: unknown }} */
    const module = await import(`cms-island/${name}`);
    const component = module.default;
    if (typeof component !== "function") {
      throw new Error("its module has no default export of a function");
    }
    if (element.hasAttribute("data-cms-mount")) {
      await /** @type {(element: Element, props: unknown) => unknown} */ (component)(
        element,
        props,
      );
      return;
    }
    const { h, hydrate } = await import("preact");
    hydrate(
      h(
        /** @type {import("preact").FunctionComponent<object>} */ (component),
        /** @type {object} */ (props),
      ),
      element,
    );
  } catch (error) {
    console.warn(`The island "${name}" did not load:`, error);
  }
}

/** @type {IntersectionObserver | null} */
const watcher =
  typeof IntersectionObserver === "function"
    ? new IntersectionObserver(
        (seen) => {
          for (const entry of seen) {
            if (!entry.isIntersecting) continue;
            watcher?.unobserve(entry.target);
            void loadIsland(entry.target);
          }
        },
        { rootMargin: NEAR },
      )
    : null;

for (const element of document.querySelectorAll("[data-cms-island]")) {
  // Without IntersectionObserver, a waiting island loads at once.
  if (element.getAttribute("data-cms-load") === "visible" && watcher !== null) {
    watcher.observe(element);
  } else {
    void loadIsland(element);
  }
}
