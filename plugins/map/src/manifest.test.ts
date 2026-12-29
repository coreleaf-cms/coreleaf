// Reads plugin.json with Node: kept out of the plugin's typecheck, like the sections plugin's.
import { existsSync, readFileSync } from "node:fs";
import {
  blockNodeDefinition,
  type ContentDocument,
  createBaseContentRegistry,
  cspSource,
} from "@coreleaf/schema";
import { PluginManifestSchema } from "@coreleaf/schema/manifests";
import { describe, expect, it } from "vitest";
import plugin from "./index.ts";

const manifest = PluginManifestSchema.parse(
  JSON.parse(readFileSync(new URL("../plugin.json", import.meta.url), "utf8")),
);

describe("the map plugin's manifest", () => {
  it("declares the block its module renders, with a place valid in a document", () => {
    expect(Object.keys(manifest.blocks)).toEqual(Object.keys(plugin.blocks ?? {}));
    const registry = createBaseContentRegistry();
    registry.registerNode(blockNodeDefinition("map", "map", manifest.blocks["map"] ?? never()));
    const document = (attrs: Record<string, unknown>): ContentDocument => ({
      type: "doc",
      version: 1,
      content: [{ type: "map/map", attrs }],
    });
    const ready = document({ place: { lat: 19.4326, lng: -99.1332 }, zoom: 15 });
    expect(registry.documentSchema.safeParse(ready).success).toBe(true);
    expect(registry.publishProblems(ready)).toEqual([]);
    expect(registry.publishProblems(document({}))).toEqual([
      { path: ["content", 0, "attrs", "place"], message: "Required", code: "required" },
    ]);
  });

  it("asks only for its settings and for the tiles' origin in img-src, with no provider by default", () => {
    expect(manifest.permissions).toEqual({
      settings: true,
      "render:csp": { "img-src": ["tileUrl"] },
    });
    expect(manifest.settings.map((setting) => [setting.name, setting.default])).toEqual([
      ["tileUrl", ""],
      ["attribution", ""],
    ]);
    expect(cspSource("https://tile.openstreetmap.org/{z}/{x}/{y}.png")).toEqual({
      ok: true,
      origin: "https://tile.openstreetmap.org",
    });
    // The setting's help says what loading tiles shows the provider, in English and Spanish.
    expect(manifest.settings[0]?.description).toContain("IP address");
    expect(manifest.settingDescriptions["tileUrl"]?.["es"]).toContain("dirección IP");
  });

  it("lists its built island and Leaflet's stylesheet, loaded only where the block is", () => {
    expect(manifest.assets).toEqual([
      { path: "./styles.css", uses: { blocks: ["map"], islands: [] } },
      { path: "./dist/client/leaflet.css", uses: { blocks: [], islands: ["map-map"] } },
      { path: "./dist/client/map.js", uses: { blocks: [], islands: ["map-map"] } },
    ]);
    // Built by `pnpm build`; the server's tests build it first (apps/server/turbo.json).
    if (existsSync(new URL("../dist/client/map.js", import.meta.url))) {
      const island = readFileSync(new URL("../dist/client/map.js", import.meta.url), "utf8");
      expect(island).not.toMatch(/from\s*["']leaflet/);
      // Leaflet's BSD-2-Clause notice travels with it.
      expect(island.startsWith("/*! Bundles Leaflet 1.9.4")).toBe(true);
      expect(island).toContain("Copyright (c) 2010-2023, Volodymyr Agafonkin");
      expect(
        [...island.matchAll(/from\s*["']([^"'.][^"']*)["']/g)].map((m) => m[1]).sort(),
      ).toEqual(["preact", "preact/hooks"]);
    }
  });
});

function never(): never {
  throw new Error("The manifest has no map block");
}
