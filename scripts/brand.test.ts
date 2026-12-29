// The files of brand/: the logo and its symbol, light and dark, and the
// favicons. Any new version of the logo passes this before it is used.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const BRAND = join(ROOT, "brand");
const read = (file: string) => readFileSync(join(BRAND, file), "utf8");

/** The brand's colors: light, then dark. */
const LIGHT = ["#353583", "#8B85D6", "#2D2D2D"];
const DARK = ["#7C78E8", "#B9B3E6", "#FAFAFA"];
const SVGS = readdirSync(BRAND).filter((file) => file.endsWith(".svg"));

describe("brand/", () => {
  it("holds the logo, the symbol and the favicons", () => {
    expect(readdirSync(BRAND).sort()).toEqual([
      "favicon.ico",
      "favicon.svg",
      "logo-dark.svg",
      "logo-light.svg",
      "symbol-dark.svg",
      "symbol-light.svg",
    ]);
  });

  it.each(SVGS)("%s is paths only: no text, font, script, image or link", (file) => {
    const svg = read(file);
    const tags = new Set([...svg.matchAll(/<([a-zA-Z]+)/g)].map((m) => m[1]));
    const allowed =
      file === "favicon.svg" ? ["svg", "title", "style", "path"] : ["svg", "title", "path"];
    expect([...tags].filter((tag) => !allowed.includes(tag ?? ""))).toEqual([]);
    expect(svg).not.toMatch(/href|\son[a-z]+=|data:|url\(|@import|@font-face|font-family/i);
    expect(svg).toMatch(/<title>CoreLeaf<\/title>/);
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="[-\d. ]+">/);
  });

  it.each(SVGS)("%s uses the brand's colors of its scheme", (file) => {
    const colors = new Set([...read(file).matchAll(/#[0-9A-Fa-f]{6}\b/g)].map((m) => m[0]));
    const expected = file.includes("dark")
      ? DARK
      : file.includes("light")
        ? LIGHT
        : [...LIGHT, ...DARK];
    for (const color of colors) expect(expected).toContain(color);
  });

  it("gives the favicon both schemes", () => {
    expect(read("favicon.svg")).toMatch(/@media \(prefers-color-scheme:dark\)/);
  });

  it("is what the docs serve as their favicons", () => {
    for (const file of ["favicon.svg", "favicon.ico"])
      expect(readFileSync(join(ROOT, "apps/docs/public", file))).toEqual(
        readFileSync(join(BRAND, file)),
      );
  });
});
