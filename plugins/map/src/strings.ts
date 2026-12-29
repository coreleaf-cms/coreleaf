/** The block's words, in the site's language (English unless it is Spanish), as the base theme's. */
export interface MapStrings {
  readonly viewOnMap: string;
  /** The canvas's name, with the place. */
  readonly mapOf: (place: string) => string;
}

const en: MapStrings = {
  viewOnMap: "View on map",
  mapOf: (place) => `Map of ${place}`,
};

const es: MapStrings = {
  viewOnMap: "Ver en el mapa",
  mapOf: (place) => `Mapa de ${place}`,
};

export function stringsFor(locale: string): MapStrings {
  return locale.toLowerCase().split("-")[0] === "es" ? es : en;
}
