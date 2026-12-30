import { RoleSchema } from "@coreleaf/schema";
import type { QueryClient } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  redirect,
} from "@tanstack/react-router";
import { z } from "zod";
import { installQuery } from "./install.ts";
import { contentHome } from "./navigation.ts";
import {
  AppearanceSectionSchema,
  appearanceSections,
  appearanceSettingsQuery,
  appearanceThemesQuery,
  appearanceTokensQuery,
  collectionQuery,
  collectionsQuery,
  defaultOrderOf,
  describedDefinitionQuery,
  EntryListSearchSchema,
  entriesInOrderQuery,
  entriesQuery,
  entryQuery,
  isDefinitionKind,
  menuLocationsQuery,
  menuQuery,
  menusQuery,
  SettingsSectionSchema,
  settingsQuery,
  settingsSections,
  singletonDefinitionQuery,
  singletonQuery,
  singletonsQuery,
  siteQuery,
  taxonomiesQuery,
  taxonomyQuery,
  termsQuery,
} from "./queries.ts";
import { ErrorPage, NotFoundPage } from "./routes/errors.tsx";
import { Layout } from "./routes/layout.tsx";
import { Dashboard } from "./routes/pages.tsx";
import { meQuery } from "./session.ts";

export interface RouterContext {
  readonly queryClient: QueryClient;
}

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: Outlet,
  errorComponent: ErrorPage,
  notFoundComponent: NotFoundPage,
});

/** A site without users opens the installer instead of sign-in (ADR 0024). */
async function requireInstalled(queryClient: QueryClient): Promise<void> {
  if ((await queryClient.ensureQueryData(installQuery)) !== null) {
    throw redirect({ to: "/install", hash: window.location.hash.replace(/^#/, "") });
  }
}

const installRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "install",
  async beforeLoad({ context }) {
    if ((await context.queryClient.ensureQueryData(installQuery)) === null) {
      throw redirect({ to: "/" });
    }
  },
}).lazy(() => import("./routes/install.lazy.tsx").then((m) => m.InstallRoute));

const signInRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "sign-in",
  validateSearch: z.object({ redirect: z.string().optional() }),
  async beforeLoad({ context }) {
    const me = await context.queryClient.ensureQueryData(meQuery);
    if (me !== null) throw redirect({ to: "/" });
    await requireInstalled(context.queryClient);
  },
}).lazy(() => import("./routes/sign-in.lazy.tsx").then((m) => m.SignInRoute));

/** A password set by an admin is changed before anything else (D5 of phase 2 task 10). */
const changePasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "change-password",
  async beforeLoad({ context }) {
    const me = await context.queryClient.ensureQueryData(meQuery);
    if (me === null) throw redirect({ to: "/sign-in" });
    if (!me.mustChangePassword) throw redirect({ to: "/" });
  },
}).lazy(() => import("./routes/change-password.lazy.tsx").then((m) => m.ChangePasswordRoute));

/** A signed-in user with no capability, such as a member (ADR 0009). */
const noAccessRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "no-access",
  async beforeLoad({ context }) {
    const me = await context.queryClient.ensureQueryData(meQuery);
    if (me === null) throw redirect({ to: "/sign-in" });
    if (me.capabilities.length > 0) throw redirect({ to: "/" });
  },
}).lazy(() => import("./routes/no-access.lazy.tsx").then((m) => m.NoAccessRoute));

/** Every page but sign-in: signed-out visitors are sent to sign in (ADR 0018). */
const sessionRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "session",
  async beforeLoad({ context, location }) {
    const me = await context.queryClient.ensureQueryData(meQuery);
    if (me === null) {
      await requireInstalled(context.queryClient);
      throw redirect({ to: "/sign-in", search: { redirect: location.href } });
    }
    if (me.mustChangePassword) throw redirect({ to: "/change-password" });
    if (me.capabilities.length === 0) throw redirect({ to: "/no-access" });
    return { me };
  },
  component: Layout,
});

const dashboardRoute = createRoute({
  getParentRoute: () => sessionRoute,
  path: "/",
  /** `welcome`: the site was just installed (ADR 0024). */
  validateSearch: z.object({ welcome: z.boolean().optional() }),
  component: Dashboard,
});

/** Settings' index (the redesign's R-6): groups of rows, each opening its page. */
const settingsIndexRoute = createRoute({
  getParentRoute: () => sessionRoute,
  path: "settings",
  beforeLoad: ({ context }) => {
    if (settingsSections(context.me.capabilities).length === 0) throw redirect({ to: "/" });
  },
}).lazy(() => import("./routes/settings-index.lazy.tsx").then((m) => m.SettingsIndexRoute));

/** A section's page: Settings › <section>; its unsaved changes are asked about before leaving. */
const settingsRoute = createRoute({
  getParentRoute: () => sessionRoute,
  path: "settings/$section",
  params: {
    parse: ({ section }) => ({ section: SettingsSectionSchema.parse(section) }),
    stringify: ({ section }) => ({ section }),
  },
  beforeLoad: ({ context, params }) => {
    if (!settingsSections(context.me.capabilities).includes(params.section)) {
      throw redirect({ to: "/settings" });
    }
  },
  loader: ({ context }) =>
    Promise.all([
      context.me.capabilities.includes("settings:manage")
        ? context.queryClient.ensureQueryData(settingsQuery)
        : undefined,
      context.queryClient.ensureQueryData(siteQuery),
    ]),
}).lazy(() => import("./routes/settings.lazy.tsx").then((m) => m.SettingsRoute));

/** Appearance opens at the first section the user may open (ADR 0026, ADR 0031). */
const appearanceIndexRoute = createRoute({
  getParentRoute: () => sessionRoute,
  path: "appearance",
  beforeLoad: ({ context }) => {
    const [first] = appearanceSections(context.me.capabilities);
    if (first === undefined) throw redirect({ to: "/" });
    throw redirect({ to: "/appearance/$section", params: { section: first } });
  },
});

const appearanceRoute = createRoute({
  getParentRoute: () => sessionRoute,
  path: "appearance/$section",
  params: {
    parse: ({ section }) => ({ section: AppearanceSectionSchema.parse(section) }),
    stringify: ({ section }) => ({ section }),
  },
  beforeLoad: ({ context, params }) => {
    if (!appearanceSections(context.me.capabilities).includes(params.section)) {
      throw redirect({ to: "/appearance" });
    }
  },
  loader: ({ context, params }) => {
    const { queryClient } = context;
    return params.section === "tokens"
      ? queryClient.ensureQueryData(appearanceTokensQuery)
      : params.section === "settings"
        ? queryClient.ensureQueryData(appearanceSettingsQuery)
        : queryClient.ensureQueryData(appearanceThemesQuery);
  },
}).lazy(() => import("./routes/appearance.lazy.tsx").then((m) => m.AppearanceRoute));

/** Menus (`menus:manage`), in the sidebar's Manage group (the redesign's R-2). */
const menusRoute = createRoute({
  getParentRoute: () => sessionRoute,
  path: "menus",
  beforeLoad: ({ context }) => {
    if (!context.me.capabilities.includes("menus:manage")) throw redirect({ to: "/" });
  },
  loader: ({ context: { queryClient } }) =>
    Promise.all([
      queryClient.ensureQueryData(menusQuery),
      queryClient.ensureQueryData(menuLocationsQuery),
    ]),
}).lazy(() => import("./routes/menus.lazy.tsx").then((m) => m.MenusRoute));

// One menu, on a page of its own (R-5).
const menuRoute = createRoute({
  getParentRoute: () => sessionRoute,
  path: "menus/$id",
  beforeLoad: ({ context }) => {
    if (!context.me.capabilities.includes("menus:manage")) throw redirect({ to: "/" });
  },
  loader: ({ context: { queryClient }, params }) =>
    queryClient.ensureQueryData(menuQuery(params.id)),
}).lazy(() => import("./routes/menu.lazy.tsx").then((m) => m.MenuRoute));

/** Menus' URL before the redesign: it stays, as a redirect, at least until 1.0 (the owner, Q3). */
const appearanceMenusRoute = createRoute({
  getParentRoute: () => sessionRoute,
  path: "appearance/menus",
  beforeLoad: () => {
    throw redirect({ to: "/menus", replace: true });
  },
});

/**
 * The content screens load as their own chunk, with the forms and their
 * inputs; the loaders stay here so data and code load in parallel.
 */
const contentScreens = () => import("./routes/content.lazy.tsx");

/**
 * `/content` is no screen since the redesign (its collections are the sidebar's
 * Content group): it goes to the first collection the user can edit, else Media,
 * else the dashboard (the owner, Q3).
 */
const contentRoute = createRoute({
  getParentRoute: () => sessionRoute,
  path: "content",
  async beforeLoad({ context }) {
    const { items } = await context.queryClient.ensureQueryData(collectionsQuery);
    const home = contentHome(
      context.me.capabilities,
      items.map(({ definition }) => ({ slug: definition.slug, label: definition.labels.plural })),
    );
    const collection = /^\/content\/(.+)$/.exec(home)?.[1];
    if (collection !== undefined) {
      throw redirect({ to: "/content/$collection", params: { collection }, replace: true });
    }
    throw redirect({ to: home === "/media" ? "/media" : "/", replace: true });
  },
});

const entriesRoute = createRoute({
  getParentRoute: () => sessionRoute,
  path: "content/$collection",
  validateSearch: EntryListSearchSchema,
  loaderDeps: ({ search }) => search,
  loader: async ({ context: { queryClient, me }, params, deps }) => {
    // The order a list opens with depends on the collection: by hand when sortable.
    const definition = await queryClient.ensureQueryData(collectionQuery(params.collection));
    const fallback = defaultOrderOf(definition);
    const { q, status, author, term, trashed } = deps;
    const reorderable =
      fallback === "manual" &&
      (deps.order ?? fallback) === "manual" &&
      [q, status, author, term, trashed].every((value) => value === undefined);
    await Promise.all([
      queryClient.ensureQueryData(entriesQuery(params.collection, deps, me.id, fallback)),
      // The whole manual order, to drag, without the page showing first.
      reorderable && queryClient.ensureQueryData(entriesInOrderQuery(params.collection)),
    ]);
  },
}).lazy(() => contentScreens().then((m) => m.EntriesListRoute));

const newEntryRoute = createRoute({
  getParentRoute: () => sessionRoute,
  path: "content/$collection/new",
  loader: ({ context: { queryClient }, params }) =>
    queryClient.ensureQueryData(collectionQuery(params.collection)),
}).lazy(() => contentScreens().then((m) => m.NewEntryRoute));

/**
 * An editor copies what it opens with into its own state, so it must open with
 * the current version, never a cached one: its data is fetched again on every
 * visit (`fetchQuery`), the router waits for that instead of showing what it
 * kept (`staleReloadMode`), and a preload on hover is never reused
 * (`preloadStaleTime`). Definitions keep their cache.
 */
const EDITOR = { staleTime: 0, preloadStaleTime: 0 } as const;

const editEntryRoute = createRoute({
  getParentRoute: () => sessionRoute,
  path: "content/$collection/$id",
  ...EDITOR,
  loader: {
    handler: ({ context: { queryClient }, params }) =>
      Promise.all([
        queryClient.ensureQueryData(collectionQuery(params.collection)),
        queryClient.fetchQuery(entryQuery(params.collection, params.id)),
      ]),
    staleReloadMode: "blocking",
  },
}).lazy(() => contentScreens().then((m) => m.EditEntryRoute));

const singletonRoute = createRoute({
  getParentRoute: () => sessionRoute,
  path: "singletons/$singleton",
  ...EDITOR,
  loader: {
    handler: ({ context: { queryClient }, params }) =>
      Promise.all([
        queryClient.ensureQueryData(singletonDefinitionQuery(params.singleton)),
        queryClient.fetchQuery(singletonQuery(params.singleton)),
      ]),
    staleReloadMode: "blocking",
  },
}).lazy(() => contentScreens().then((m) => m.SingletonRoute));

const termsRoute = createRoute({
  getParentRoute: () => sessionRoute,
  path: "taxonomies/$taxonomy",
  // A search among the terms, kept in the URL (R-5).
  validateSearch: z.object({ q: z.string().max(200).optional() }),
  ...EDITOR,
  loader: {
    handler: ({ context: { queryClient }, params }) =>
      Promise.all([
        queryClient.ensureQueryData(taxonomyQuery(params.taxonomy)),
        queryClient.fetchQuery(termsQuery(params.taxonomy)),
      ]),
    staleReloadMode: "blocking",
  },
}).lazy(() => import("./routes/terms.lazy.tsx").then((m) => m.TermsRoute));

const accountRoute = createRoute({ getParentRoute: () => sessionRoute, path: "account" }).lazy(() =>
  import("./routes/account.lazy.tsx").then((m) => m.AccountRoute),
);

const structureRoute = createRoute({
  getParentRoute: () => sessionRoute,
  path: "structure",
  loader: ({ context: { queryClient } }) =>
    Promise.all([
      queryClient.ensureQueryData(collectionsQuery),
      queryClient.ensureQueryData(singletonsQuery),
      queryClient.ensureQueryData(taxonomiesQuery),
    ]),
}).lazy(() => import("./routes/structure.lazy.tsx").then((m) => m.StructureRoute));

const structureScreens = () => import("./routes/structure-editor.lazy.tsx");

const newDefinitionRoute = createRoute({
  getParentRoute: () => sessionRoute,
  path: "structure/$kind/new",
  loader: ({ context: { queryClient } }) =>
    Promise.all([
      queryClient.ensureQueryData(collectionsQuery),
      queryClient.ensureQueryData(taxonomiesQuery),
    ]),
}).lazy(() => structureScreens().then((m) => m.NewDefinitionRoute));

const definitionRoute = createRoute({
  getParentRoute: () => sessionRoute,
  path: "structure/$kind/$slug",
  loader: ({ context: { queryClient }, params }) =>
    Promise.all([
      queryClient.ensureQueryData(collectionsQuery),
      queryClient.ensureQueryData(taxonomiesQuery),
      isDefinitionKind(params.kind)
        ? queryClient.ensureQueryData(describedDefinitionQuery(params.kind, params.slug))
        : undefined,
    ]),
}).lazy(() => structureScreens().then((m) => m.DefinitionRoute));

const mediaRoute = createRoute({ getParentRoute: () => sessionRoute, path: "media" }).lazy(() =>
  import("./routes/media.lazy.tsx").then((m) => m.MediaRoute),
);

const pluginsRoute = createRoute({
  getParentRoute: () => sessionRoute,
  path: "plugins",
  /** `settings`: a plugin whose settings open on arrival (Settings' index links them, R-6). */
  validateSearch: z.object({ settings: z.string().max(214).optional() }),
  beforeLoad: ({ context }) => {
    if (!context.me.capabilities.includes("plugins:manage")) throw redirect({ to: "/" });
  },
}).lazy(() => import("./routes/plugins.lazy.tsx").then((m) => m.PluginsRoute));

// A plugin's admin page (ADR 0037): `/plugins/<package name>/<page>`.
// Only `<plugin>/<page>`: `/plugins` itself is the Plugins screen.
const pluginPageRoute = createRoute({
  getParentRoute: () => sessionRoute,
  path: "plugins/$",
  params: {
    parse: ({ _splat = "" }: { _splat?: string | undefined }) => _splat.includes("/") && { _splat },
  },
}).lazy(() => import("./routes/plugin-page.lazy.tsx").then((m) => m.PluginPageRoute));

const usersRoute = createRoute({
  getParentRoute: () => sessionRoute,
  path: "users",
  validateSearch: z.object({ role: RoleSchema.optional() }),
}).lazy(() => import("./routes/users.lazy.tsx").then((m) => m.UsersRoute));

// A user opens in a panel over the list (the redesign's R-5): a child of it.
const userRoute = createRoute({ getParentRoute: () => usersRoute, path: "$id" }).lazy(() =>
  import("./routes/user.lazy.tsx").then((m) => m.UserRoute),
);

const routeTree = rootRoute.addChildren([
  installRoute,
  signInRoute,
  changePasswordRoute,
  noAccessRoute,
  sessionRoute.addChildren([
    dashboardRoute,
    settingsIndexRoute,
    settingsRoute,
    appearanceIndexRoute,
    appearanceMenusRoute,
    appearanceRoute,
    menusRoute,
    menuRoute,
    contentRoute,
    entriesRoute,
    newEntryRoute,
    editEntryRoute,
    singletonRoute,
    termsRoute,
    mediaRoute,
    pluginsRoute,
    pluginPageRoute,
    accountRoute,
    structureRoute,
    newDefinitionRoute,
    definitionRoute,
    usersRoute.addChildren([userRoute]),
  ]),
]);

export function createAdminRouter(queryClient: QueryClient) {
  return createRouter({
    routeTree,
    basepath: "/admin",
    context: { queryClient },
    defaultPreload: "intent",
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAdminRouter>;
  }
}

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** Set when a panel over a list was opened from it: closing it goes back (R-5). */
    fromList?: boolean;
  }
}
