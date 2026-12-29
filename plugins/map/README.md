# @coreleaf/plugin-map

A bundled plugin: the **Map** block (`map/map`) shows a place, with an interactive map once the site's owner chooses a tile provider.

- **The place** is the block's own `location` attr (latitude, longitude and an optional address), with a zoom from 1 to 19 (15 by default). A document stays portable: the block does not depend on a field of the entry it is in.
- **Without a provider** (the default) the block is static: the address, or the coordinates, and the site's "View on map" link (`maps.urlTemplate`, Settings → General). No script loads, and the page's Content-Security-Policy does not change.
- **With a provider** (Plugins → Map → Settings: a tile address with `{z}`, `{x}` and `{y}`, and the provider's attribution), the block becomes an island that draws the map with [Leaflet](https://leafletjs.com/). It loads only when the map comes near the screen ([ADR 0029](../../docs/adr/0029-public-assets-islands-and-csp.md)), and the provider's origin enters the page's `img-src` only on pages with a map ([ADR 0049](../../docs/adr/0049-plugin-blocks-that-widen-the-page-csp.md)).

Loading tiles shows each visitor's IP address to the provider, and providers ask for their attribution to show on the map: the settings say so, and the block shows the attribution as text under the map. Leaflet's own attribution control is off, because it writes HTML.

It asks for two permissions: `settings` and `render:csp` (`img-src` from `tileUrl`).

## Build

`pnpm build` compiles the server module with `tsc` and the island with Vite (`vite.config.ts`) into `dist/client/map.js`, with Leaflet inside and Preact left to the page's import map; Leaflet's stylesheet is copied to `dist/client/leaflet.css`. The server's tests build it first (`apps/server/turbo.json`).

## Third-party code

Leaflet 1.9.4 is a build dependency, bundled into the island. It is distributed under the BSD-2-Clause licence: © 2010-2023 Volodymyr Agafonkin, © 2010-2011 CloudMade. Its licence is kept in the bundle's header and in `node_modules/leaflet/LICENSE`.
