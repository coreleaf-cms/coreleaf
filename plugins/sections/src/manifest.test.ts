// Reads plugin.json with Node: kept out of the plugin's typecheck, like the base theme's tokens test.
import { readFileSync } from "node:fs";
import {
  blockNodeDefinition,
  type ContentDocument,
  createBaseContentRegistry,
} from "@coreleaf/schema";
import { PluginManifestSchema } from "@coreleaf/schema/manifests";
import { describe, expect, it } from "vitest";
import plugin from "./index.ts";

const manifest = PluginManifestSchema.parse(
  JSON.parse(readFileSync(new URL("../plugin.json", import.meta.url), "utf8")),
);

describe("the sections plugin's manifest", () => {
  it("declares in plugin.json the blocks its module renders, valid in a document", () => {
    expect(Object.keys(manifest.blocks).sort()).toEqual(Object.keys(plugin.blocks ?? {}).sort());
    expect(manifest.permissions).toEqual({});
    expect(manifest.tables).toEqual({});
    const registry = createBaseContentRegistry();
    for (const [name, block] of Object.entries(manifest.blocks)) {
      registry.registerNode(blockNodeDefinition("sections", name, block));
    }
    const document: ContentDocument = {
      type: "doc",
      version: 1,
      content: [
        { type: "sections/hero", attrs: { heading: "Hi", image: { media: "m1", alt: "" } } },
        { type: "sections/features", attrs: { items: [{ title: "Fast" }] } },
        { type: "sections/cta", attrs: { heading: "Join", buttonLabel: "Go", buttonUrl: "/join" } },
      ],
    };
    expect(registry.documentSchema.safeParse(document).success).toBe(true);
    expect(registry.publishProblems(document)).toEqual([]);
    // Publishing asks for what a block needs: the CTA's button, the hero image's text.
    const incomplete: ContentDocument = {
      type: "doc",
      version: 1,
      content: [
        { type: "sections/hero", attrs: { heading: "Hi", image: { media: "m1", alt: null } } },
        { type: "sections/cta", attrs: { heading: "Join" } },
      ],
    };
    expect(
      registry
        .publishProblems(incomplete)
        .map((problem) => problem.code)
        .sort(),
    ).toEqual(["alt_required", "required", "required"]);
  });
});
