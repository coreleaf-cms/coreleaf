import { describe, expect, it, vi } from "vitest";
import {
  catalogProblems,
  formatDate,
  formatNumber,
  registeredNamespaces,
  registerMessages,
  resolveAdminLocale,
  themeLabel,
  translator,
} from "./i18n.ts";
import { uiMessages } from "./messages.ts";

const messages = registerMessages("test/entries", {
  en: {
    saved: "Saved {title}",
    title: "Entries",
    count: { one: "{count} entry", other: "{count} entries" },
  },
  es: {
    saved: "{title} guardado",
    title: "Entradas",
    count: { one: "{count} entrada", other: "{count} entradas" },
  },
});

// An incomplete translation, as untyped plugin code could ship.
const partial = registerMessages("test/partial", {
  en: { onlyEnglish: "Only in English" },
  es: {} as unknown as { onlyEnglish: string },
});

describe("translator", () => {
  it("interpolates parameters in the locale", () => {
    expect(translator(messages, "es")("saved", { title: "Hola" })).toBe("Hola guardado");
    expect(translator(messages, "en")("title")).toBe("Entries");
  });

  it("picks the plural form with Intl.PluralRules", () => {
    const t = translator(messages, "es");
    expect(t("count", { count: 1 })).toBe("1 entrada");
    expect(t("count", { count: 3 })).toBe("3 entradas");
  });

  it("falls back to English, then to the key, and reports what is missing", () => {
    const onMissing = vi.fn();
    const t = translator(partial, "es", { onMissing });
    expect(t("onlyEnglish")).toBe("Only in English");
    expect(onMissing).toHaveBeenCalledWith("test/partial", "es", "onlyEnglish");
    // A key unknown even to English, as untyped plugin code could ask for.
    const untyped = t as (key: string) => string;
    expect(untyped("nope")).toBe("nope");
    expect(onMissing).toHaveBeenCalledWith("test/partial", "en", "nope");
  });

  it("types keys and parameters from the English catalog", () => {
    const t = translator(messages, "en");
    // @ts-expect-error: unknown key
    t("unknown");
    // @ts-expect-error: missing parameter
    t("saved");
    // @ts-expect-error: plurals need a numeric count
    t("count", { count: "1" });
    expect(t("saved", { title: "A" })).toBe("Saved A");
  });
});

describe("registerMessages", () => {
  it("refuses a namespace registered with other catalogs", () => {
    expect(registeredNamespaces()).toContain("test/entries");
    expect(() => registerMessages("test/entries", { en: { a: "A" } })).toThrow(
      'Messages for "test/entries" are already registered',
    );
  });
});

describe("catalogProblems", () => {
  it("finds missing and extra keys, plural mismatches and parameter mismatches", () => {
    expect(
      catalogProblems(
        { a: "A {x}", b: "B", c: { one: "one", other: "other" } },
        { a: "A {y}", c: "not plural", d: "D" },
      ),
    ).toEqual([
      '"a" has parameters {y}, expected {x}',
      'missing "b"',
      '"c" must be plural',
      'extra "d"',
    ]);
  });

  it("finds nothing wrong in the catalogs of the components", () => {
    expect(catalogProblems(uiMessages.catalogs.en, uiMessages.catalogs.es ?? {})).toEqual([]);
  });
});

describe("themeLabel", () => {
  const header = {
    label: "Header",
    translations: { es: "Cabecera", "es-MX": "Encabezado", "pt-BR": "Cabeçalho" },
  };

  it.each([
    ["the exact locale", "es-MX", "Encabezado"],
    ["the exact locale in another case", "es-mx", "Encabezado"],
    ["the base language of a regional locale", "es-AR", "Cabecera"],
    ["the base language", "es", "Cabecera"],
    ["`label` when neither is there", "pt", "Header"],
    ["`label` for a language without translation", "en", "Header"],
  ])("picks %s", (_, locale, expected) => {
    expect(themeLabel(header, locale)).toBe(expected);
  });

  it("falls back to `label` without translations", () => {
    expect(themeLabel({ label: "Full width", translations: {} }, "es")).toBe("Full width");
  });
});

describe("resolveAdminLocale", () => {
  it("uses the user's choice when the admin has it", () => {
    expect(resolveAdminLocale("es", ["en-US"])).toBe("es");
  });

  it("uses the browser's languages when the choice is null, by tag or by language", () => {
    expect(resolveAdminLocale(null, ["fr-FR", "es-MX", "en"])).toBe("es");
  });

  it("falls back to English", () => {
    expect(resolveAdminLocale(null, ["fr", "de"])).toBe("en");
    expect(resolveAdminLocale("fr", [])).toBe("en");
  });
});

describe("formatting", () => {
  it("formats dates and numbers for the locale", () => {
    const date = Date.UTC(2026, 11, 5, 12);
    expect(formatDate("es", date, { dateStyle: "long", timeZone: "UTC" })).toBe(
      "5 de diciembre de 2026",
    );
    expect(formatNumber("es", 1234.5)).toBe("1234,5");
    expect(formatNumber("en", 1234.5)).toBe("1,234.5");
  });
});
