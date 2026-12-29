import type { ContentNode } from "../document.ts";
import { bold, doc, h, italic, li, link, node, p, ul } from "./build.ts";

/** A long blog post: linked headings with anchors, nested lists, linked images. */

const anchored = (level: number, id: string, ...content: (ContentNode | string)[]) =>
  node("heading", { level, id }, ...content);

const toc = (text: string, id: string, ...children: ContentNode[]) =>
  li(p(link(text, `#${id}`)), ...children);

const example = (id: string, name: string, site: string, image: string, alt: string) => [
  anchored(3, id, link(name, site)),
  p(bold(`${name} usa un CMS`), " en su sitio oficial."),
  node("image", { media: image, alt, href: `/wp-content/uploads/${image}.jpg` }),
];

export const blogPost = {
  title: "Diez webs de ejemplo hechas con un CMS",
  excerpt: "Ejemplos de sitios construidos con un CMS.",
  featuredImage: "media-blog-cover",
  body: doc(
    p(
      "Elegir un CMS es una decisión importante; aquí explicamos ",
      link("por qué elegir un CMS", "/razones-para-elegir-un-cms/"),
      " y ",
      bold("quién los usa"),
      ".",
    ),
    p("Índice"),
    ul(
      toc(
        "Webs hechas con un CMS por todo el mundo",
        "por-todo-el-mundo",
        ul(toc("El museo", "el-museo"), toc("La revista", "la-revista")),
      ),
      toc("Observaciones", "observaciones"),
    ),
    anchored(2, "por-todo-el-mundo", "Webs hechas con un CMS por todo el mundo"),
    p(
      "Según ",
      link("un estudio", "https://example.com/estudio/"),
      ", ",
      bold("los CMS sirven buena parte de la web"),
      ".",
    ),
    ...example(
      "el-museo",
      "El museo",
      "https://museum.example.org/",
      "media-blog-museum",
      "Web del museo",
    ),
    ...example(
      "la-revista",
      "La revista",
      "https://magazine.example.org/",
      "media-blog-magazine",
      "Web de la revista",
    ),
    p(
      "Otros medios: ",
      link("El diario", "https://news.example.org/"),
      " y ",
      link("La radio", "https://radio.example.org/"),
      ".",
    ),
    anchored(2, "otras-webs", "Otras webs"),
    node("membership/gate", { plan: "free-subscribers" }),
    anchored(2, "observaciones", "Observaciones"),
    p(
      "Puedes buscar ",
      italic("wp-content"),
      " en el código fuente de una web para saber si usa WordPress.",
    ),
    node(
      "group",
      { variant: "cta" },
      h(3, "Tu negocio necesita una web"),
      ul(li(p("Información para tus clientes")), li(p("Que te encuentren en internet"))),
      p(link("Mira las opciones", "/servicios/creacion-de-pagina-web/#tipos-web")),
    ),
    node("horizontalRule"),
    p(italic("Imagen ilustrativa.")),
  ),
};
