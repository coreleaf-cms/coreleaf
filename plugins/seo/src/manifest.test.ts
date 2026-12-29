// Reads plugin.json with Node: kept out of the plugin's typecheck, like the posts plugin's.
import { readFileSync } from "node:fs";
import { PluginManifestSchema } from "@coreleaf/schema/manifests";
import { describe, expect, it } from "vitest";

const manifest = PluginManifestSchema.parse(
  JSON.parse(readFileSync(new URL("../plugin.json", import.meta.url), "utf8")),
);

describe("the seo plugin's manifest", () => {
  it("asks only to write in the head, and declares the description and Open Graph", () => {
    expect(manifest.permissions).toEqual({ "render:head": true });
    expect(manifest.head).toEqual({ meta: ["description", "og:*"], jsonLd: false, links: [] });
    expect(manifest.tables).toEqual({});
    expect(manifest.collections).toEqual([]);
  });
});
