import type { NodeRender } from "@coreleaf/render";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import plugin, { mapProps, tileTemplate } from "./index.ts";

const OSM = "https://www.openstreetmap.org/?mlat={lat}&mlon={lng}#map=16/{lat}/{lng}";
const TILES = "https://tile.example.org/{z}/{x}/{y}.png";
const place = { lat: 19.4326, lng: -99.1332, address: "Zócalo, Ciudad de México" };

const data = (overrides: Record<string, unknown> = {}) => ({
  tiles: null,
  attribution: null,
  linkTemplate: OSM,
  locale: "en",
  ...overrides,
});

const blocks = (plugin.blocks ?? {}) as Readonly<
  Record<string, { render: NodeRender; load: (attrs: unknown, ctx: unknown) => Promise<unknown> }>
>;
const block = blocks["map"] ?? missing();

function missing(): never {
  throw new Error("The plugin has no map block");
}

function render(attrs: Record<string, unknown>, loaded: unknown): string {
  return renderToString(
    h(
      () =>
        (block.render as (props: unknown) => never)({
          node: { type: "map/map", attrs },
          children: null,
          context: { media: () => undefined },
          data: loaded,
        }),
      {},
    ),
  );
}

describe("the map plugin's block", () => {
  it("renders the place and the site's map link, static without a provider", () => {
    const html = render({ place }, data());
    expect(html).toBe(
      '<figure class="map-block"><figcaption class="map-block-caption"><span class="map-block-place">Zócalo, Ciudad de México</span> <a href="https://www.openstreetmap.org/?mlat=19.4326&amp;mlon=-99.1332#map=16/19.4326/-99.1332">View on map</a></figcaption></figure>',
    );
    expect(html).not.toContain("data-cms-island");
  });

  it("writes the coordinates without an address, and its words in Spanish on a Spanish site", () => {
    const html = render({ place: { lat: 1.5, lng: -2.25 } }, data({ locale: "es-MX" }));
    expect(html).toContain('<span class="map-block-place">1.50000, -2.25000</span>');
    expect(html).toContain(">Ver en el mapa</a>");
  });

  it("is an island that waits to be seen, with the provider's attribution, once both are set", () => {
    const html = render(
      { place, zoom: 12 },
      data({ tiles: TILES, attribution: "© Example <b>contributors</b>" }),
    );
    expect(html).toContain('data-cms-island="map-map"');
    expect(html).toContain('data-cms-load="visible"');
    expect(html).toContain(
      '<div class="map-block-canvas" role="region" aria-label="Map of Zócalo, Ciudad de México"></div>',
    );
    // The attribution is text, escaped: never markup.
    expect(html).toContain(
      '<small class="map-block-attribution">© Example &lt;b>contributors&lt;/b></small>',
    );
    expect(html).not.toContain("<b>");
    const props = /data-cms-props="([^"]*)"/.exec(html)?.[1]?.replaceAll("&quot;", '"');
    expect(
      JSON.parse(props?.replaceAll("&amp;", "&").replaceAll("&lt;", "<") ?? "{}"),
    ).toMatchObject({
      zoom: 12,
      tiles: TILES,
    });
    // Without the attribution, a provider is not enough.
    expect(render({ place }, data({ tiles: TILES }))).not.toContain("data-cms-island");
  });

  it("shows nothing without a valid place or without its load's data", () => {
    expect(render({}, data())).toBe("");
    expect(render({ place: { lat: 91, lng: 0 } }, data())).toBe("");
    expect(render({ place }, undefined)).toBe("");
  });

  it("drops a map link the site's template makes unsafe, and keeps a zoom only from 1 to 19", () => {
    expect(mapProps({ place }, data({ linkTemplate: "javascript:{lat}{lng}" }))?.link).toBeNull();
    expect(mapProps({ place, zoom: 25 }, data())?.zoom).toBe(15);
    expect(mapProps({ place, zoom: 3 }, data())?.zoom).toBe(3);
  });

  it("takes a tile template with https and {z}, {x} and {y} only", () => {
    expect(tileTemplate(` ${TILES} `)).toBe(TILES);
    expect(tileTemplate("https://tile.example.org/{z}/{x}.png")).toBeNull();
    expect(tileTemplate("http://tile.example.org/{z}/{x}/{y}.png")).toBeNull();
    expect(tileTemplate("")).toBeNull();
    expect(tileTemplate(undefined)).toBeNull();
  });

  it("loads its settings and the site's link and language", async () => {
    const { load } = block;
    const settings: Record<string, string> = { tileUrl: TILES, attribution: " © Example " };
    await expect(
      load(
        { place },
        {
          context: { settings: { get: (name: string) => settings[name] } },
          site: { mapLinkTemplate: OSM, locale: "es" },
        },
      ),
    ).resolves.toEqual({ tiles: TILES, attribution: "© Example", linkTemplate: OSM, locale: "es" });
  });
});
