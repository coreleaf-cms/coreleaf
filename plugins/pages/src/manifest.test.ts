// Reads plugin.json with Node: kept out of the plugin's typecheck, like the sections plugin's.
import { readFileSync } from "node:fs";
import { PluginManifestSchema } from "@coreleaf/schema/manifests";
import { describe, expect, it } from "vitest";
import plugin from "./index.ts";

const manifest = PluginManifestSchema.parse(
  JSON.parse(readFileSync(new URL("../plugin.json", import.meta.url), "utf8")),
);

describe("the pages plugin's manifest", () => {
  it("declares its content types and the permission to define them, and runs no code of its own", () => {
    const slugs = [...manifest.collections, ...manifest.taxonomies].map((item) => item.slug);
    expect(manifest.permissions["content:define"]).toEqual({ slugs });
    expect(manifest.tables).toEqual({});
    expect(manifest.blocks).toEqual({});
    expect(plugin).toEqual({});
  });
});
