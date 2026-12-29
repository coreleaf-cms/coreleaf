// The sidebar's model (the admin's redesign, R-2): the dashboard, then three
// groups, each item shown only with its capability, and a group without items
// not shown. Pure, so its rules are tested without a browser; the server still
// checks every request.

/** What an item opens: a screen of the admin, or one of the site's definitions. */
export type NavIcon =
  | "dashboard"
  | "pages"
  | "posts"
  | "collection"
  | "singleton"
  | "media"
  | "taxonomy"
  | "menus"
  | "structure"
  | "users"
  | "plugins"
  | "appearance"
  | "settings";

export interface NavLink {
  /** Unique in the sidebar. */
  readonly id: string;
  /** A key of the admin's catalog, or the text of a definition's label. */
  readonly label: { readonly key: NavKey } | { readonly text: string };
  readonly icon: NavIcon;
  /** The path under `/admin`. */
  readonly to: string;
  /** Active only on its own path, not on those under it. */
  readonly exact?: boolean;
}

export type NavKey =
  | "nav.dashboard"
  | "nav.media"
  | "nav.menus"
  | "nav.structure"
  | "nav.users"
  | "nav.plugins"
  | "nav.appearance"
  | "nav.settings";

export type NavGroupId = "content" | "manage" | "admin";

export interface NavGroup {
  readonly id: NavGroupId;
  readonly items: readonly NavLink[];
}

/** A definition the sidebar lists: its slug and its plural or single label. */
export interface NavDefinition {
  readonly slug: string;
  readonly label: string;
}

export interface SidebarInput {
  readonly capabilities: readonly string[];
  readonly collections: readonly NavDefinition[];
  readonly singletons: readonly NavDefinition[];
  readonly taxonomies: readonly NavDefinition[];
}

/** The user holds `capability`, or one of its scoped forms (`content:edit:posts`). */
export function holds(capabilities: readonly string[], capability: string): boolean {
  return capabilities.some((c) => c === capability || c.startsWith(`${capability}:`));
}

/** The collection's own: `content:edit`, or `content:edit:<slug>`. */
const edits = (capabilities: readonly string[], slug: string) =>
  capabilities.includes("content:edit") || capabilities.includes(`content:edit:${slug}`);

/** Pages and Posts first, the rest by their label. */
export function sortCollections<T extends NavDefinition>(collections: readonly T[]): T[] {
  const first = ["pages", "posts"];
  const rank = (slug: string) => {
    const at = first.indexOf(slug);
    return at === -1 ? first.length : at;
  };
  return [...collections].sort(
    (a, b) => rank(a.slug) - rank(b.slug) || a.label.localeCompare(b.label),
  );
}

/** The collections the user can edit, in the sidebar's order. */
export function editableCollections<T extends NavDefinition>(
  capabilities: readonly string[],
  collections: readonly T[],
): T[] {
  return sortCollections(collections.filter(({ slug }) => edits(capabilities, slug)));
}

const link = (id: string, key: NavKey, icon: NavIcon, to: string): NavLink => ({
  id,
  label: { key },
  icon,
  to,
});

/** The dashboard, alone above the groups. */
export const DASHBOARD: NavLink = {
  ...link("dashboard", "nav.dashboard", "dashboard", "/"),
  exact: true,
};

/** The sidebar's groups for this user, without the plugins' pages (they load later, into Manage). */
export function sidebarGroups(input: SidebarInput): NavGroup[] {
  const { capabilities: caps } = input;
  const content: NavLink[] = [
    ...editableCollections(caps, input.collections).map(
      ({ slug, label }): NavLink => ({
        id: `collection:${slug}`,
        label: { text: label },
        icon: slug === "pages" ? "pages" : slug === "posts" ? "posts" : "collection",
        to: `/content/${slug}`,
      }),
    ),
    ...(holds(caps, "content:edit")
      ? input.singletons.map(
          ({ slug, label }): NavLink => ({
            id: `singleton:${slug}`,
            label: { text: label },
            icon: "singleton",
            to: `/singletons/${slug}`,
          }),
        )
      : []),
    ...(holds(caps, "media:upload") ? [link("media", "nav.media", "media", "/media")] : []),
  ];
  const manage: NavLink[] = [
    ...(caps.includes("terms:manage")
      ? sortByLabel(input.taxonomies).map(
          ({ slug, label }): NavLink => ({
            id: `taxonomy:${slug}`,
            label: { text: label },
            icon: "taxonomy",
            to: `/taxonomies/${slug}`,
          }),
        )
      : []),
    ...(caps.includes("menus:manage") ? [link("menus", "nav.menus", "menus", "/menus")] : []),
  ];
  const admin: NavLink[] = [
    ...(caps.includes("collections:manage")
      ? [link("structure", "nav.structure", "structure", "/structure")]
      : []),
    ...(caps.includes("users:manage") ? [link("users", "nav.users", "users", "/users")] : []),
    ...(caps.includes("plugins:manage")
      ? // Exact: a plugin's page (`/plugins/<name>/<page>`) is its own item in Manage.
        [{ ...link("plugins", "nav.plugins", "plugins", "/plugins"), exact: true }]
      : []),
    ...(caps.includes("theme:manage")
      ? [link("appearance", "nav.appearance", "appearance", "/appearance")]
      : []),
    ...(caps.includes("settings:manage") || caps.includes("config:manage")
      ? [link("settings", "nav.settings", "settings", "/settings")]
      : []),
  ];
  return (
    [
      { id: "content", items: content },
      { id: "manage", items: manage },
      { id: "admin", items: admin },
    ] satisfies NavGroup[]
  ).filter((group) => group.items.length > 0 || group.id === "manage");
}

const sortByLabel = <T extends NavDefinition>(items: readonly T[]) =>
  [...items].sort((a, b) => a.label.localeCompare(b.label));

/**
 * Where `/content` goes (the owner, Q3): the first collection the user can
 * edit; with none, Media if they can reach it; otherwise the dashboard.
 */
export function contentHome(
  capabilities: readonly string[],
  collections: readonly NavDefinition[],
): string {
  const [first] = editableCollections(capabilities, collections);
  if (first !== undefined) return `/content/${first.slug}`;
  return holds(capabilities, "media:upload") ? "/media" : "/";
}
