import { PERMISSIONS } from "@coreleaf/schema";
import { PLUGIN_ICONS } from "@coreleaf/schema/manifests";
import { PlugIcon } from "lucide-react";
import { describe, expect, it } from "vitest";
import { PLUGIN_ICON_COMPONENTS, pluginIcon } from "./plugin-icons.tsx";
import { categoriesOf, PERMISSION_CATEGORIES, PERMISSION_CATEGORY } from "./plugin-permissions.ts";

describe("the Plugins screen's permission groups", () => {
  it("put every permission of the vocabulary in one of its groups", () => {
    expect(Object.keys(PERMISSION_CATEGORY).sort()).toEqual([...PERMISSIONS].sort());
    for (const category of Object.values(PERMISSION_CATEGORY))
      expect(PERMISSION_CATEGORIES).toContain(category);
  });

  it("names each group once, in the screen's order", () => {
    expect(categoriesOf(["mail:send", "tables", "settings", "api:routes", "admin:ui"])).toEqual([
      "data",
      "api",
      "email",
      "admin",
    ]);
    expect(categoriesOf([])).toEqual([]);
  });
});

describe("a plugin's icon", () => {
  it("draws every icon of the schema's list", () => {
    expect(Object.keys(PLUGIN_ICON_COMPONENTS).sort()).toEqual([...PLUGIN_ICONS].sort());
  });

  it("shows plug for no icon or one this admin does not know", () => {
    expect(pluginIcon(null)).toBe(PlugIcon);
    expect(pluginIcon("rocket")).toBe(PlugIcon);
    expect(pluginIcon("map-pin")).toBe(PLUGIN_ICON_COMPONENTS["map-pin"]);
  });
});
