// The core's part of a preview page (ADR 0027): its bar and the notice that
// stands in for a block without a component. Their text follows the admin's
// language, which the admin sends with the values; the site's otherwise.
import { type ComponentChild, h } from "preact";

interface PreviewText {
  bar: string;
  close: string;
  unknownBlock: string;
  /** A Liquid theme's island whose props failed (ADR 0058, amended). */
  islandOff: (island: string) => string;
}

const TEXT: Readonly<Record<"en" | "es", PreviewText>> = {
  en: {
    bar: "Preview — unpublished changes",
    close: "Close tab",
    unknownBlock: "Unknown block",
    islandOff: (island) => `The island "${island}" is off on this page`,
  },
  es: {
    bar: "Vista previa — cambios sin publicar",
    close: "Cerrar pestaña",
    unknownBlock: "Bloque desconocido",
    islandOff: (island) => `La isla «${island}» está desactivada en esta página`,
  },
};

/** The text of a language tag: its base language's, English when there is none. */
export function previewText(language: string): PreviewText {
  const base = language.toLowerCase().split("-")[0];
  return base === "es" ? TEXT.es : TEXT.en;
}

/** The bar above the page; its button closes the tab (`preview.js`). */
export function previewBar(text: PreviewText): ComponentChild {
  return h(
    "div",
    { class: "cms-preview-bar", role: "status" },
    h("span", null, text.bar),
    h("button", { type: "button", "data-cms-preview-close": "" }, text.close),
  );
}

/** What the preview shows where the public page renders nothing. */
export function unknownBlockNotice(text: PreviewText, type: string): ComponentChild {
  return h("p", { class: "cms-preview-unknown", role: "note" }, `${text.unknownBlock}: ${type}`);
}
