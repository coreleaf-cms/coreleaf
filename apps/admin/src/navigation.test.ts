import { describe, expect, it } from "vitest";
import { contentHome, type SidebarInput, sidebarGroups, sortCollections } from "./navigation.ts";

const SITE = {
  collections: [
    { slug: "recipes", label: "Recipes" },
    { slug: "posts", label: "Posts" },
    { slug: "events", label: "Events" },
    { slug: "pages", label: "Pages" },
  ],
  singletons: [{ slug: "footer", label: "Footer" }],
  taxonomies: [
    { slug: "tags", label: "Tags" },
    { slug: "categories", label: "Categories" },
  ],
} satisfies Omit<SidebarInput, "capabilities">;

/** Each group's items, by id. */
const groups = (capabilities: string[]) =>
  Object.fromEntries(
    sidebarGroups({ ...SITE, capabilities }).map((group) => [
      group.id,
      group.items.map((item) => item.id),
    ]),
  );

describe("the sidebar", () => {
  it("puts Pages and Posts first, then the other collections by their label", () => {
    expect(sortCollections(SITE.collections).map(({ slug }) => slug)).toEqual([
      "pages",
      "posts",
      "events",
      "recipes",
    ]);
  });

  it("gives an admin the three groups, each in its order", () => {
    expect(
      groups([
        "content:edit",
        "media:upload",
        "terms:manage",
        "menus:manage",
        "collections:manage",
        "users:manage",
        "plugins:manage",
        "theme:manage",
        "settings:manage",
      ]),
    ).toEqual({
      content: [
        "collection:pages",
        "collection:posts",
        "collection:events",
        "collection:recipes",
        "singleton:footer",
        "media",
      ],
      manage: ["taxonomy:categories", "taxonomy:tags", "menus"],
      admin: ["structure", "users", "plugins", "appearance", "settings"],
    });
  });

  it("lists only the collections a scoped capability names", () => {
    expect(groups(["content:edit:posts"])).toEqual({
      content: ["collection:posts", "singleton:footer"],
      manage: [],
    });
  });

  it("leaves out a group without items, but keeps Manage for the plugins' pages", () => {
    expect(groups([])).toEqual({ manage: [] });
    expect(groups(["config:manage"])).toEqual({ manage: [], admin: ["settings"] });
    expect(groups(["menus:manage"])).toEqual({ manage: ["menus"] });
  });

  it("does not take a capability that only begins like another for it", () => {
    expect(groups(["content:edit_others"])).toEqual({ manage: [] });
  });
});

describe("/content", () => {
  it("goes to the first collection the user can edit", () => {
    expect(contentHome(["content:edit"], SITE.collections)).toBe("/content/pages");
    expect(contentHome(["content:edit:recipes"], SITE.collections)).toBe("/content/recipes");
  });

  it("goes to Media without a collection, or to the dashboard without Media", () => {
    expect(contentHome(["media:upload"], SITE.collections)).toBe("/media");
    expect(contentHome(["content:edit"], [])).toBe("/");
    expect(contentHome(["users:manage"], SITE.collections)).toBe("/");
  });
});
