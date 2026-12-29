import { doc, h, link, node, p } from "./build.ts";

/** A shop's contact page: a simple page with a form and a map. */

export const shopContact = {
  title: "Contacto",
  body: doc(
    p("Tienda de Ejemplo"),
    h(1, "Escríbenos"),
    p("Envía un mensaje y te responderemos lo antes posible."),
    node(
      "columns",
      undefined,
      node(
        "column",
        undefined,
        h(2, "Envíanos un mensaje"),
        node("contact-forms/form", { form: "contact" }),
      ),
      node(
        "column",
        undefined,
        h(2, "Horarios de atención"),
        p("Todos los días de 11:00 a 20:00"),
        h(2, "Información de contacto"),
        p("Calle de Ejemplo 1, Ciudad de Ejemplo, 00000"),
        p(link("hola@example.com", "mailto:hola@example.com")),
      ),
    ),
    h(2, "Nuestra ubicación"),
    node("embed", {
      url: "https://www.google.com/maps/embed?pb=placeholder",
      provider: "google-maps",
      title: "Mapa de la tienda",
    }),
  ),
};
