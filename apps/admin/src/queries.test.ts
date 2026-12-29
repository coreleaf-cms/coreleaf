import { describe, expect, it } from "vitest";
import { appearanceSections, settingsSections } from "./queries.ts";

describe("settings sections", () => {
  it("opens the sections each capability allows", () => {
    expect(settingsSections([])).toEqual([]);
    expect(settingsSections(["config:manage"])).toEqual(["config"]);
    expect(settingsSections(["settings:manage"])).toEqual([
      "general",
      "social",
      "reading",
      "language",
      "links",
      "media",
      "secrets",
      "system",
      "email",
      "backups",
    ]);
    expect(settingsSections(["settings:manage", "config:manage"])).toContain("config");
  });
});

describe("appearanceSections", () => {
  it("opens Theme, Tokens and Theme settings with theme:manage; Menus is its own screen since the redesign", () => {
    expect(appearanceSections(["theme:manage", "menus:manage"])).toEqual([
      "theme",
      "tokens",
      "settings",
    ]);
    expect(appearanceSections(["menus:manage"])).toEqual([]);
    expect(appearanceSections(["content:edit"])).toEqual([]);
  });
});
