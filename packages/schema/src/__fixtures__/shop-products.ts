import { bold, doc, li, node, p, ul } from "./build.ts";

/**
 * A shop's simple product and variable product: structured fields next to
 * rich text. Exact prices travel as strings.
 */

export const knitJacket = {
  title: "Chaqueta de punto",
  shortDescription: doc(
    p("Una prenda cálida para las tardes frescas."),
    p("Abotonada al frente, con mangas hasta el codo."),
  ),
  description: doc(
    p("Una prenda cálida para las tardes frescas."),
    node("heading", { level: 3 }, "Detalles del producto:"),
    ul(
      li(p(bold("Material:"), " lana merino.")),
      li(p(bold("Diseño:"), " cuello redondo y bolsillos.")),
      li(p(bold("Talla:"), " única, hasta XL.")),
    ),
    node(
      "blockquote",
      undefined,
      p(bold("Nota importante:"), " la chaqueta se vende sin cinturón."),
    ),
  ),
  price: "25.00",
  stock: 5,
  gallery: [
    "media-jacket-1",
    "media-jacket-2",
    "media-jacket-3",
    "media-jacket-4",
    "media-jacket-5",
  ],
  related: ["entry-wool-scarf", "entry-linen-blouse", "entry-cotton-skirt"],
};

export const linenBlouse = {
  title: "Blusa de lino con botones – BL-001",
  price: "40.00",
  sku: "BL-001",
  gallery: ["media-bl001-1"],
  variants: [{ size: "term-size-m", price: "40.00", stock: 1, image: "media-bl001-1" }],
};
