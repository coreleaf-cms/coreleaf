import {
  type BlockLoadContext,
  defineIsland,
  definePlugin,
  isSafeHref,
  LocationValueSchema,
  mapUrl,
} from "@coreleaf/plugin-kit";
import type { ComponentChild } from "preact";
import { z } from "zod";
import { stringsFor } from "./strings.ts";
import { type MapProps, MapView } from "./view.ts";

/**
 * The bundled `map` plugin (phase 4 step 5c): a block that shows a place.
 * On the server it renders the place's address (or coordinates) and the
 * site's "View on map" link. With a tile provider and its attribution set,
 * the island draws an interactive map, loaded when it comes near the screen;
 * the provider's origin enters the page's CSP only there (`render:csp`,
 * ADR 0049). There is no provider by default.
 */

const MapPropsSchema = z.strictObject({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  zoom: z.int().min(1).max(19),
  place: z.string().max(600),
  link: z.string().max(2048).nullable(),
  linkText: z.string().max(100),
  mapLabel: z.string().max(700),
  tiles: z.string().max(2048).nullable(),
  attribution: z.string().max(300).nullable(),
}) satisfies z.ZodType<MapProps>;

const MapIsland = defineIsland({
  name: "map-map",
  props: MapPropsSchema,
  component: MapView,
  load: "visible",
});

const DEFAULT_ZOOM = 15;

/** What the block's load reads: the provider, from its settings, and the site's link and language. */
interface MapData {
  readonly tiles: string | null;
  readonly attribution: string | null;
  readonly linkTemplate: string;
  readonly locale: string;
}

/**
 * A tile template the island can use: `https:` with `{z}`, `{x}` and `{y}`.
 * The core already refused any value whose origin the CSP cannot take.
 */
export function tileTemplate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const template = value.trim();
  return template.startsWith("https://") && ["{z}", "{x}", "{y}"].every((p) => template.includes(p))
    ? template
    : null;
}

const textOf = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : null;

const isMapData = (data: unknown): data is MapData =>
  typeof data === "object" && data !== null && "linkTemplate" in data && "locale" in data;

/** The block's props from its attrs and what its load read; `null` without a valid place. */
export function mapProps(attrs: Readonly<Record<string, unknown>> | undefined, data: MapData) {
  const parsed = LocationValueSchema.safeParse(attrs?.["place"]);
  if (!parsed.success) return null;
  const { lat, lng } = parsed.data;
  const zoomValue = attrs?.["zoom"];
  const zoom =
    typeof zoomValue === "number" &&
    Number.isInteger(zoomValue) &&
    zoomValue >= 1 &&
    zoomValue <= 19
      ? zoomValue
      : DEFAULT_ZOOM;
  // Without an address, the coordinates, as the base theme writes them.
  const place = textOf(parsed.data.address) ?? `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  const link = mapUrl(data.linkTemplate, { lat, lng });
  const strings = stringsFor(data.locale);
  const tiles = data.attribution === null ? null : data.tiles;
  return {
    lat,
    lng,
    zoom,
    place,
    link: isSafeHref(link) ? link : null,
    linkText: strings.viewOnMap,
    mapLabel: strings.mapOf(place),
    tiles,
    attribution: tiles === null ? null : data.attribution,
  } satisfies MapProps;
}

export default definePlugin({
  blocks: {
    map: {
      async load(_attrs, ctx: BlockLoadContext): Promise<MapData> {
        const { settings } = ctx.context;
        return {
          tiles: tileTemplate(settings.get("tileUrl")),
          attribution: textOf(settings.get("attribution")),
          linkTemplate: ctx.site.mapLinkTemplate,
          locale: ctx.site.locale,
        };
      },
      render: ({ node, data }): ComponentChild => {
        if (!isMapData(data)) return null;
        const props = mapProps(node.attrs, data);
        if (props === null) return null;
        // Static without a provider: no island, so no script and no change to the page's CSP.
        return props.tiles === null ? MapView(props) : MapIsland(props);
      },
    },
  },
});
