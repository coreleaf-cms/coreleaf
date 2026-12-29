import { type ComponentChild, h, type Ref } from "preact";

/**
 * What the map block shows, the same on the server and in the browser's
 * island (ADR 0029): a place's text and its "View on map" link, and, with a
 * tile provider, a canvas the island fills with the map and the provider's
 * attribution. Every text goes through Preact's escaping.
 */
export interface MapProps {
  readonly lat: number;
  readonly lng: number;
  readonly zoom: number;
  /** The address, or the coordinates when there is none. */
  readonly place: string;
  /** The "View on map" link, or `null` when the site's template gives none that is safe. */
  readonly link: string | null;
  readonly linkText: string;
  /** The canvas's name for assistive technology. */
  readonly mapLabel: string;
  /** The tiles' URL template, or `null` for a static map. */
  readonly tiles: string | null;
  /** The provider's attribution; shown whenever there are tiles. */
  readonly attribution: string | null;
}

export function MapView(props: MapProps & { canvas?: Ref<HTMLDivElement> }): ComponentChild {
  const interactive = props.tiles !== null && props.attribution !== null;
  return h(
    "figure",
    { class: interactive ? "map-block map-block-interactive" : "map-block" },
    interactive
      ? h("div", {
          class: "map-block-canvas",
          role: "region",
          "aria-label": props.mapLabel,
          ref: props.canvas,
        })
      : null,
    h(
      "figcaption",
      { class: "map-block-caption" },
      h("span", { class: "map-block-place" }, props.place),
      props.link === null ? null : [" ", h("a", { href: props.link }, props.linkText)],
      interactive ? h("small", { class: "map-block-attribution" }, props.attribution) : null,
    ),
  );
}
