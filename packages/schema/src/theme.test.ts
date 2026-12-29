import { describe, expect, it } from "vitest";
import {
  ColorTokenSchema,
  LengthTokenSchema,
  PackagePathSchema,
  ThemeTokenOverridesSchema,
  ThemeTokensSchema,
  themeAssetExtension,
  themeOfTokensSettingKey,
  themeTokensSettingKey,
} from "./theme.ts";

/** Payloads that would inject CSS, leak a visit or load a remote font (ADR 0030). */
const INJECTIONS = [
  "red;}body{display:none",
  "#fff;",
  "#fff}",
  "url(https://tracker.example/x)",
  "#fff/*",
  "*/#fff",
  "</style><script>alert(1)</script>",
  "\\\\23 fff",
  "oklch(50% 0.1 250);x:y",
  "oklch(50% 0.1 250) url(x)",
  "@import url(https://fonts.googleapis.com/css2?family=Inter)",
  "var(--x)",
  "calc(1px + 1px)",
  "",
  " #fff",
  "#fff ",
  "#fff\n",
];

describe("ColorTokenSchema", () => {
  it.each([
    "#fff",
    "#ffff",
    "#3b82f6",
    "#3b82f680",
    "oklch(98% 0.01 250)",
    "oklch(0.5 0.2 -30)",
    "oklch(62.5% 0.15 140deg / 0.5)",
    "oklch(1 0 0 / 50%)",
  ])("accepts %s", (value) => {
    expect(ColorTokenSchema.safeParse(value).success).toBe(true);
  });

  it.each([
    ...INJECTIONS,
    "blue",
    "rgb(0 0 0)",
    "hsl(0 0% 0%)",
    "oklab(0.5 0 0)",
    "#12345",
    "oklch(101% 0 0)",
    "oklch(1.5 0 0)",
    "oklch(50% -0.1 0)",
    "oklch(50% 0.1 0 / 2)",
    "oklch(50%,0.1,0)",
  ])("refuses %s", (value) => {
    expect(ColorTokenSchema.safeParse(value).success).toBe(false);
  });
});

describe("LengthTokenSchema", () => {
  it.each(["0", "0px", "1rem", "0.5em", "100%", "12.3456px", ".5rem"])("accepts %s", (value) => {
    expect(LengthTokenSchema.safeParse(value).success).toBe(true);
  });

  it.each([...INJECTIONS, "8", "-4px", "10vh", "1.23456px", "1e3px", "1 px", "1PX"])(
    "refuses %s",
    (value) => {
      expect(LengthTokenSchema.safeParse(value).success).toBe(false);
    },
  );
});

describe("ThemeTokensSchema", () => {
  it("defaults every group to empty", () => {
    expect(ThemeTokensSchema.parse({})).toEqual({ colors: {}, spacing: {}, typography: {} });
  });

  it("refuses an injection in a token's name", () => {
    for (const name of ["a;b", "a}", "--x", "a b", "A"]) {
      expect(ThemeTokensSchema.safeParse({ colors: { [name]: "#fff" } }).success, name).toBe(false);
    }
  });
});

describe("ThemeTokenOverridesSchema", () => {
  it("takes any group, partly, and checks every value with the grammar", () => {
    expect(ThemeTokenOverridesSchema.parse({ colors: { primary: "#0a0a0a" } })).toEqual({
      colors: { primary: "#0a0a0a" },
    });
    for (const value of INJECTIONS) {
      expect(
        ThemeTokenOverridesSchema.safeParse({ colors: { primary: value } }).success,
        value,
      ).toBe(false);
      expect(ThemeTokenOverridesSchema.safeParse({ spacing: { gap: value } }).success, value).toBe(
        false,
      );
    }
    expect(ThemeTokenOverridesSchema.safeParse({ shadows: {} }).success).toBe(false);
    expect(
      ThemeTokenOverridesSchema.safeParse({ typography: { body: { font: "Inter, x" } } }).success,
    ).toBe(false);
  });
});

describe("the theme.tokens settings", () => {
  it("are keyed by the theme's package name", () => {
    expect(themeTokensSettingKey("@coreleaf/theme-base")).toBe("theme.tokens.@coreleaf/theme-base");
    expect(themeOfTokensSettingKey("theme.tokens.@coreleaf/theme-base")).toBe(
      "@coreleaf/theme-base",
    );
    expect(themeOfTokensSettingKey("theme.tokens.theme-aurora")).toBe("theme-aurora");
    for (const key of ["theme.tokens.", "theme.tokens.Bad", "theme.tokens.../x", "theme.active"]) {
      expect(themeOfTokensSettingKey(key), key).toBeNull();
    }
  });
});

describe("PackagePathSchema and themeAssetExtension", () => {
  it("accepts paths inside the package", () => {
    for (const path of ["./theme.js", "./dist/a.b.css", "./@scope/x_y-z.woff2"]) {
      expect(PackagePathSchema.safeParse(path).success, path).toBe(true);
    }
  });

  it("knows only the extensions the CMS serves", () => {
    expect(themeAssetExtension("./a/LOGO.SVG")).toBe("svg");
    expect(themeAssetExtension("./a/x.mjs")).toBe("mjs");
    for (const path of ["./a.html", "./a.jpeg", "./a.ttf", "./a", "./a.css.map"]) {
      expect(themeAssetExtension(path), path).toBeNull();
    }
  });
});
