import { doc, h, node, p, simpleList } from "./build.ts";

/** An agency's home page: a landing composed of sections. */

const service = (image: string, title: string, text: string) =>
  node("card", { image, alt: title }, h(3, title), p(text));

const role = (image: string, label: string) => node("card", { image, alt: "" }, p(label));

const client = (image: string, alt: string) => node("logo", { image, alt });

export const landingHome = {
  title: "Estudio",
  body: doc(
    node(
      "hero",
      undefined,
      node(
        "heroSlide",
        {
          image: "media-studio-hero-1",
          alt: "Equipo del estudio en la oficina",
          tagline: "Donde las ideas encuentran a su gente",
        },
        h(1, "Somos un estudio digital para marcas pequeñas con ideas grandes."),
      ),
      node(
        "heroSlide",
        {
          image: "media-studio-hero-2",
          alt: "Presentación de resultados en una sala de juntas",
          tagline: "Ideas claras, webs sencillas.",
        },
        p("Acompañamos a cada marca con estrategia, diseño y tecnología."),
      ),
      node(
        "heroSlide",
        {
          image: "media-studio-hero-3",
          alt: "",
          tagline: "Un estudio, muchos oficios",
        },
        p("Tenemos soluciones pensadas para ti."),
      ),
    ),
    node(
      "mediaText",
      {
        image: "media-studio-about",
        alt: "Persona trabajando con un portátil",
        imagePosition: "end",
      },
      h(2, "¿Quiénes somos?"),
      p("Trabajamos sobre todo con:"),
      simpleList(
        "Comercios de barrio",
        "Escuelas y academias",
        "Restaurantes y cafeterías",
        "Estudios de diseño",
      ),
    ),
    node("group", { variant: "highlight" }, h(2, "¡Muchos años haciendo webs!")),
    node(
      "cards",
      { layout: "carousel" },
      h(2, "Servicios principales"),
      service(
        "media-studio-service-1",
        "Estrategia digital",
        "Redes sociales, boletines y desarrollo web.",
      ),
      service(
        "media-studio-service-2",
        "Contenido",
        "Textos e imágenes que conectan con tu público.",
      ),
      service("media-studio-service-3", "Cursos en línea", "Plataformas para enseñar a distancia."),
      service("media-studio-service-4", "Eventos", "Eventos en línea y presenciales."),
    ),
    node(
      "cards",
      { layout: "grid" },
      h(2, "Nuestro equipo"),
      role("media-studio-team-1", "Diseño de vídeo y web"),
      role("media-studio-team-2", "Coordinación de proyectos"),
      role("media-studio-team-3", "Especialistas en anuncios"),
    ),
    node(
      "logoCloud",
      undefined,
      h(2, "¿Con quién hemos trabajado?"),
      client("media-studio-client-1", "Cliente Uno"),
      client("media-studio-client-2", "Cliente Dos"),
      client("media-studio-client-3", "Cliente Tres"),
    ),
  ),
};
