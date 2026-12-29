import { describe, expect, it } from "vitest";
import { ThemeManifestSchema } from "./manifest.ts";
import {
  ThemeSettingSchema,
  themeSettingDefault,
  themeSettingKey,
  themeSettingValueSchema,
} from "./theme-settings.ts";

const manifest = (settings: unknown[], extra: Record<string, unknown> = {}) =>
  ThemeManifestSchema.safeParse({ engines: { cms: ">=0.1.0" }, settings, ...extra });
const messages = (result: ReturnType<typeof manifest>) =>
  result.error?.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`) ?? [];

describe("a theme's settings (ADR 0058)", () => {
  it("declares text, long text, URL, boolean, choice and image settings, by snake_case name", () => {
    const result = manifest(
      [
        { name: "footer_text", label: "Footer", type: "text", admin: { multiline: true } },
        { name: "booking_url", label: "Booking", type: "url" },
        { name: "show_dates", label: "Dates", type: "boolean", default: true },
        {
          name: "layout",
          label: "Layout",
          type: "select",
          options: [
            { value: "wide", label: "Wide" },
            { value: "narrow", label: "Narrow" },
          ],
          default: "wide",
        },
        { name: "hero_image", label: "Hero", type: "media", accept: ["image/*"] },
      ],
      { settingLabels: { footer_text: { es: "Pie" } } },
    );
    expect(messages(result)).toEqual([]);
    expect(result.data?.settings.map((setting) => setting.name)).toEqual([
      "footer_text",
      "booking_url",
      "show_dates",
      "layout",
      "hero_image",
    ]);
  });

  it.each([
    [
      { name: "footerText", label: "F", type: "text" },
      "settings.0.name: Use snake_case, e.g. footer_text",
    ],
    [
      { name: "count", label: "C", type: "number" },
      "settings.0.type: Invalid discriminator value. Expected 'text' | 'url' | 'boolean' | 'select' | 'media'",
    ],
    [
      { name: "files", label: "F", type: "media", multiple: true },
      "settings.0.multiple: A setting holds one image",
    ],
    [
      { name: "pdf", label: "P", type: "media", accept: ["application/pdf"] },
      "settings.0.accept: A setting holds an image",
    ],
    [
      { name: "hero", label: "H", type: "media", required: true },
      "settings.0.required: An image setting cannot be required: a theme has no image to start with",
    ],
    [
      { name: "note", label: "N", type: "text", filterable: true },
      "settings.0.filterable: A setting has no filterable",
    ],
  ])("refuses %j", (setting, message) => {
    expect(messages(manifest([setting]))).toContain(message);
  });

  it("refuses a name listed twice, and labels or descriptions of settings it does not have", () => {
    const text = { name: "note", label: "Note", type: "text" };
    expect(
      messages(
        manifest([text, text], {
          settingLabels: { other: { es: "Otro" } },
          settingDescriptions: { note: { es: "Una nota" } },
        }),
      ),
    ).toEqual([
      'settings.1.name: "note" is listed twice',
      'settingLabels.other: No setting "other"',
      'settingDescriptions.note: The setting "note" has no description',
    ]);
  });

  it("keys each setting by its theme, checks its values and gives its default", () => {
    expect(themeSettingKey("@acme/theme-dusk", "footer_text")).toBe(
      "theme.settings.@acme/theme-dusk.footer_text",
    );
    const url = ThemeSettingSchema.parse({ name: "booking_url", label: "B", type: "url" });
    expect(themeSettingValueSchema(url).safeParse("https://example.org/book").success).toBe(true);
    expect(themeSettingValueSchema(url).safeParse("javascript:alert(1)").success).toBe(false);
    expect(themeSettingValueSchema(url).safeParse(null).success).toBe(true);
    expect(themeSettingDefault(url)).toBeNull();
    const flag = ThemeSettingSchema.parse({
      name: "dates",
      label: "D",
      type: "boolean",
      default: true,
    });
    expect(themeSettingDefault(flag)).toBe(true);
  });
});
