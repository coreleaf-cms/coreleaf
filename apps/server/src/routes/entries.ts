import {
  type CapabilityRegistry,
  type EntriesService,
  type Entry,
  NotFoundError,
  readReadingSettings,
  type SchemaRegistry,
  type SettingsService,
  showsText,
  type Themes,
  templateReads,
  type UsersService,
} from "@coreleaf/core";
import { selectTemplate, type TemplateTarget } from "@coreleaf/render";
import {
  CreateEntryInputSchema,
  collectionToEntrySchema,
  effectivePostsPage,
  isPublicField,
  UpdateEntryInputSchema,
} from "@coreleaf/schema";
import {
  api,
  EntryListQuerySchema,
  type EntryResponse,
  EntryResponseSchema,
  overviewApi,
  pageSchema,
} from "@coreleaf/sdk";
import { pageOf } from "../http/pagination.ts";
import type { RouteRegistry, RouteVariant } from "../http/registry.ts";
import { profileResolver } from "./profiles.ts";

/** The concrete schemas of an entry route for each collection (OpenAPI, phase 6). */
function entryVariants(
  schemas: SchemaRegistry,
  path: string,
  shape: { body?: "create" | "update"; response?: "entry" | "page" },
): RouteVariant[] {
  return schemas.collections.list().map(({ collection }) => {
    const values = collectionToEntrySchema(collection, { mode: "draft" });
    const entry = EntryResponseSchema.extend({ values });
    const variant: RouteVariant = { path: path.replace(":collection", collection.slug) };
    if (shape.body === "create") {
      variant.body = CreateEntryInputSchema.extend({ values: values.optional() });
    }
    if (shape.body === "update") {
      variant.body = UpdateEntryInputSchema.extend({ values: values.partial().optional() });
    }
    if (shape.response === "entry") variant.response = entry;
    if (shape.response === "page") variant.response = pageSchema(entry);
    return variant;
  });
}

export interface EntryRoutesContext {
  entries: EntriesService;
  users: UsersService;
}

/** What the named templates route needs besides the entries. */
export interface TemplateRoutesContext {
  registry: SchemaRegistry;
  system: { themes: Themes };
  capabilities: CapabilityRegistry;
  settings: SettingsService;
}

/**
 * An entry as the API answers it: the author as a public profile, and its
 * route. The public site gives templates the same shape (ADR 0027).
 */
export function entryResponder({ entries, users }: EntryRoutesContext) {
  return async (entry: Entry, author = profileResolver(users)): Promise<EntryResponse> => ({
    ...entry,
    author: await author(entry.author),
    route: await entries.routeOf(entry),
  });
}

/** Entry routes of every collection (ADR 0017). */
export function entryRoutes(
  routes: RouteRegistry,
  {
    entries,
    users,
    registry,
    system,
    capabilities,
    settings,
  }: EntryRoutesContext & TemplateRoutesContext,
): void {
  const respond = entryResponder({ entries, users });
  const contracts = api.entries;

  // For the editor: what else its page shows, from the template the site would choose.
  routes.implement(contracts.templateReads, {
    access: "session",
    async handler({ params, actor }) {
      const entry = await entries.get(params.collection, params.id, { actor });
      const own = actor.type === "user" && entry.author === actor.id;
      capabilities.require(actor, own ? "content:edit" : "content:edit_others", "edit this entry");
      const { collection } = registry.collections.require(params.collection);
      const text = collection.fields.find(
        (field) => field.type === "richText" && isPublicField(field),
      );
      const theme = system.themes.active();
      const nothing = { template: null, singletons: [], collections: [], showsText: null };
      if (theme === null || entry.deletedAt !== null) return nothing;

      // The same choice as the public site's: the front page, the posts page or the entry's own.
      const reading = await readReadingSettings((key) => settings.value(key));
      const special = registry.canBeFrontPage(collection.slug);
      const templates = registry.templatesOf(collection.slug);
      const postsPage = special && effectivePostsPage(reading) === entry.id;
      const shown = {
        collection: collection.slug,
        slug: entry.slug,
        template: entry.template,
        templates,
      };
      const target: TemplateTarget = postsPage
        ? { kind: "index-page" }
        : special && reading["reading.frontPage"] === entry.id
          ? { kind: "front-page", shows: "page", ...shown }
          : { kind: "entry", ...shown };
      const selected = selectTemplate(target, theme.liquid.templates);
      if (selected === null) return nothing;
      const name =
        selected.template.kind === "named"
          ? `${selected.template.collection}/${selected.template.name}`
          : selected.template.name;
      const path = `templates/${name}`;
      const reads = templateReads(theme.liquid.queries(path));
      const singletons = capabilities.can(actor, "singletons:edit")
        ? reads.singletons.flatMap((slug) => {
            const found = registry.singletons.get(slug)?.singleton;
            return found === undefined ? [] : [{ slug, label: found.label }];
          })
        : [];
      // Its own collection is where the editor already is.
      const collections = capabilities.can(actor, "content:edit")
        ? reads.collections.flatMap((slug) => {
            if (slug === collection.slug) return [];
            const found = registry.collections.get(slug)?.collection;
            return found === undefined ? [] : [{ slug, label: found.labels.plural }];
          })
        : [];
      // The posts page shows the index: never its entry. Otherwise the template, its parts and the layout.
      const engine = theme.liquid.engine;
      const shows =
        text === undefined
          ? null
          : !postsPage &&
            [path, "layout"].some(
              (file) => engine.has(file) && showsText(engine.paths(file), text.name),
            );
      return { template: `${path}.liquid`, singletons, collections, showsText: shows };
    },
  });

  // Not secret: `theme.json` lists them. The entry form offers them.
  routes.implement(contracts.templates, {
    access: "session",
    handler: ({ params }) => {
      if (registry.collections.get(params.collection) === undefined) {
        throw new NotFoundError(`Collection not found: "${params.collection}"`);
      }
      return { items: [...system.themes.namedTemplates(params.collection)] };
    },
  });

  routes.implement(contracts.list, {
    access: "public",
    variants: (schemas) => entryVariants(schemas, contracts.list.path, { response: "page" }),
    async handler({ params, query, actor, c }) {
      const { parent, ...queryValues } = query;
      // The contract accepts dynamic filter keys, but internal repository
      // options and unrelated parameters must never reach the service.
      const rest = Object.fromEntries(
        Object.entries(queryValues).filter(([name]) =>
          Object.hasOwn(EntryListQuerySchema.shape, name),
        ),
      );
      const search = new URL(c.req.url).searchParams;
      const filters = Object.fromEntries(
        [...new Set(search.keys())]
          .filter((name) => name.startsWith("filter."))
          .map((name) => [name, search.getAll(name)]),
      );
      const result = await entries.list(
        params.collection,
        {
          ...rest,
          filters,
          ...(parent !== undefined && { parent: parent === "none" ? null : parent }),
        },
        { actor },
      );
      const author = profileResolver(users);
      const items = await Promise.all(result.items.map((entry) => respond(entry, author)));
      return pageOf({ items, total: result.total }, query);
    },
  });

  // Across collections, for the admin's dashboard (ADR 0051): what the user may see, never the trash.
  routes.implement(overviewApi.counts, {
    access: "session",
    handler: async ({ actor }) => ({ items: await entries.counts({ actor }) }),
  });

  routes.implement(overviewApi.recent, {
    access: "session",
    async handler({ query, actor }) {
      const author = profileResolver(users);
      const found = await entries.recent({ limit: query.limit }, { actor });
      return {
        items: await Promise.all(
          found.map(async ({ collection, entry }) => ({
            collection,
            entry: await respond(entry, author),
          })),
        ),
      };
    },
  });

  routes.implement(contracts.create, {
    access: "session",
    variants: (schemas) =>
      entryVariants(schemas, contracts.create.path, { body: "create", response: "entry" }),
    handler: async ({ params, body, actor }) =>
      respond(await entries.create(params.collection, body, { actor })),
  });

  routes.implement(contracts.get, {
    access: "public",
    variants: (schemas) => entryVariants(schemas, contracts.get.path, { response: "entry" }),
    handler: async ({ params, actor }) =>
      respond(await entries.get(params.collection, params.id, { actor })),
  });

  routes.implement(contracts.update, {
    access: "session",
    variants: (schemas) =>
      entryVariants(schemas, contracts.update.path, { body: "update", response: "entry" }),
    handler: async ({ params, body, actor }) =>
      respond(await entries.update(params.collection, params.id, body, { actor })),
  });

  routes.implement(contracts.delete, {
    access: "session",
    async handler({ params, query, actor }) {
      await entries.deletePermanently(params.collection, params.id, {
        actor,
        confirm: query.confirm,
      });
      return undefined;
    },
  });

  routes.implement(contracts.changeStatus, {
    access: "session",
    variants: (schemas) =>
      entryVariants(schemas, contracts.changeStatus.path, { response: "entry" }),
    handler: async ({ params, body, actor }) =>
      respond(await entries.update(params.collection, params.id, body, { actor })),
  });

  routes.implement(contracts.move, {
    access: "session",
    variants: (schemas) => entryVariants(schemas, contracts.move.path, { response: "entry" }),
    handler: async ({ params, query, body, actor }) =>
      respond(
        await entries.move(params.collection, params.id, body, { actor, confirm: query.confirm }),
      ),
  });

  routes.implement(contracts.trash, {
    access: "session",
    handler: async ({ params, actor }) =>
      respond(await entries.trash(params.collection, params.id, { actor })),
  });

  routes.implement(contracts.restore, {
    access: "session",
    handler: async ({ params, actor }) =>
      respond(await entries.restore(params.collection, params.id, { actor })),
  });

  routes.implement(contracts.revisions, {
    access: "session",
    async handler({ params, query, actor }) {
      const all = await entries.revisions(params.collection, params.id, { actor });
      const author = profileResolver(users);
      const items = await Promise.all(
        all
          .slice(query.offset, query.offset + query.limit)
          .map(async (revision) => ({ ...revision, author: await author(revision.author) })),
      );
      return pageOf({ items, total: all.length }, query);
    },
  });

  routes.implement(contracts.restoreRevision, {
    access: "session",
    handler: async ({ params, actor }) =>
      respond(
        await entries.restoreRevision(params.collection, params.id, params.revisionId, { actor }),
      ),
  });
}
