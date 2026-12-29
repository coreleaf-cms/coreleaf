// Loads a content pack into an empty site through the core's services, and
// undoes a load that fails or is cut short (ADR 0063). Every step is recorded
// in the load's log (`cms_content_load`) before it runs.
import { basename, extname } from "node:path";
import {
  acquireLease,
  type ContentLoadStep,
  canonicalJson,
  clearLoadLog,
  countSiteContent,
  type Database,
  deleteLoadStep,
  findLoadElement,
  getMediaByStorageKey,
  getMediaByVariantKey,
  listLoadSteps,
  markLoadStepClash,
  readSetting,
  recordLoadStep,
  releaseLease,
  type Session,
  sessionOf,
  setLoadStepElement,
  setLoadStepWritten,
  uuidv7,
  writeSetting,
} from "@coreleaf/db";
import type { MenuItemInput, Values } from "@coreleaf/schema";
import { z } from "zod";
import { type AccessOptions, SYSTEM_ACTOR } from "./access.ts";
import {
  bindRefs,
  type PackDefinitions,
  type PackPlan,
  type PackRef,
  type PackTarget,
  type PlannedMenuItem,
  resolveContentPack,
} from "./content-pack.ts";
import type { EntriesService } from "./entries.ts";
import { CmsError, ConflictError, NotFoundError, ValidationError } from "./errors.ts";
import { readLocaleSettings } from "./locales.ts";
import type { MediaService } from "./media.ts";
import type { MenusService } from "./menus.ts";
import type { SettingsService } from "./settings.ts";
import type { SingletonsService } from "./singletons.ts";
import type { StorageDriver } from "./storage.ts";
import type { TermsService } from "./terms.ts";

/** Where the load's state is kept; internal, never exported with the configuration. */
export const CONTENT_LOAD_SETTING = "internal.contentPack";
const LEASE = "content-pack";
/** Renewed at every step: a process that died frees it within this time. */
const LEASE_TTL_MS = 5 * 60_000;

export const ContentLoadStateSchema = z.object({
  /**
   * `loading` while it runs (or when its process died), `loaded` once done,
   * `failed` when it was undone, `discarded` once a person gave up on it.
   */
  status: z.enum(["loading", "loaded", "failed", "discarded"]),
  /** The language the entries were written in. */
  locale: z.string(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  /** Why it failed. */
  error: z.string().nullable(),
  /** Where the pack was wrong, when that was why. */
  problems: z
    .array(z.object({ path: z.array(z.union([z.string(), z.number()])), message: z.string() }))
    .default([]),
  /** Why undoing it failed: some of what it made is still there. */
  undoError: z.string().nullable().default(null),
});
export type ContentLoadState = z.infer<typeof ContentLoadStateSchema>;

/** What `status` tells the installer and System. */
export interface ContentLoadStatus {
  state: ContentLoadState | null;
  /** No entries (the trash included), terms nor media but the load's own. */
  empty: boolean;
}

export interface ContentPackLoaderOptions {
  database: Database;
  entries: EntriesService;
  terms: TermsService;
  media: MediaService;
  menus: MenusService;
  singletons: SingletonsService;
  settings: SettingsService;
  storage: StorageDriver;
  /** The site's definitions at the time of the load. */
  definitions: () => PackDefinitions;
  /** The bytes of a media file of the pack, by its path in the pack. */
  readFile: (path: string) => Promise<Uint8Array>;
  /** Who holds the lease; one per process. Default: a new id. */
  owner?: string | undefined;
  now?: (() => Date) | undefined;
}

export interface ContentPackLoader {
  status(): Promise<ContentLoadStatus>;
  /**
   * Starts a load on an empty site, or a retry of one that failed, as
   * `actor` (its author): the lease and the checks are done when it returns,
   * the load runs in `finished`. Refused with a conflict when a load runs,
   * when it already ran, or when the site is not empty; with a validation
   * error, writing nothing but a failed state that says where, when the pack
   * does not fit the site.
   */
  start(input: unknown, options: AccessOptions): Promise<{ finished: Promise<ContentLoadState> }>;
  /** `start`, waiting for the end. */
  load(input: unknown, options: AccessOptions): Promise<ContentLoadState>;
  /**
   * At boot, before the server answers: undoes a load whose process died.
   * Never throws; when undoing fails, the state says why.
   */
  recover(): Promise<void>;
  /** Removes the notice and the log of a failed load, nothing else. */
  discard(): Promise<void>;
}

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".pdf": "application/pdf",
};

const key = (scope: string, slug: string) => `${scope}/${slug}`;
const scopeOf = (natural: string) => natural.slice(0, natural.indexOf("/"));
const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null);
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const isSlugTaken = (error: unknown) =>
  error instanceof ConflictError && error.issues.some((issue) => issue.code === "slug_taken");
const notFound = (error: unknown) => error instanceof NotFoundError;

/** A load that cannot go on; the message is the reason System shows. */
class LoadError extends CmsError {
  constructor(message: string) {
    super("conflict", message);
  }
}

export function createContentPackLoader(options: ContentPackLoaderOptions): ContentPackLoader {
  const { database, entries, terms, media, menus, singletons, settings, storage } = options;
  const owner = options.owner ?? uuidv7();
  const now = options.now ?? (() => new Date());
  const system = { actor: SYSTEM_ACTOR };
  const session = (): Session => sessionOf(database);

  async function readState(): Promise<ContentLoadState | null> {
    const parsed = ContentLoadStateSchema.safeParse(
      await readSetting(session(), CONTENT_LOAD_SETTING),
    );
    return parsed.success ? parsed.data : null;
  }

  async function writeState(state: ContentLoadState): Promise<void> {
    await writeSetting(session(), CONTENT_LOAD_SETTING, state);
  }

  async function isEmpty(): Promise<boolean> {
    const counts = await countSiteContent(session());
    return counts.entries === 0 && counts.terms === 0 && counts.media === 0;
  }

  async function renew(): Promise<void> {
    const holder = await acquireLease(database, LEASE, owner, LEASE_TTL_MS, now());
    if (holder !== null) throw new LoadError("Another process took over the load");
  }

  // Loading -------------------------------------------------------------------

  async function run(plan: PackPlan, locale: string, access: AccessOptions): Promise<void> {
    const mediaIds = new Map<string, string>();
    const termIds = new Map<string, string>();
    const entryIds = new Map<string, { collection: string; id: string }>();
    const paths = new Map<string, string>();

    const resolve = (target: PackTarget): unknown => {
      switch (target.kind) {
        case "media":
          return mediaIds.get(target.file);
        case "term":
          return termIds.get(key(target.taxonomy, target.slug));
        case "entry":
          return entryIds.get(key(target.collection, target.slug))?.id;
        case "link":
          return paths.get(key(target.collection, target.slug));
      }
    };
    const bind = (values: Values, refs: readonly PackRef[], keep: (field: string) => boolean) => {
      const kept: Values = {};
      for (const [field, value] of Object.entries(values)) if (keep(field)) kept[field] = value;
      return bindRefs(
        kept,
        refs.filter((ref) => keep(String(ref.path[0]))),
        resolve,
      );
    };

    // 1. Media: each file's key is recorded before it is written.
    for (const item of plan.media) {
      await renew();
      const extension = extname(item.file).toLowerCase();
      const mime = MIME_TYPES[extension];
      if (mime === undefined) throw new LoadError(`"${item.file}" is not a supported media type`);
      const body = await options.readFile(item.file);
      let original: string | null = null;
      const uploaded = await media.upload(
        {
          filename: basename(item.file),
          mime,
          body,
          ...(item.alt !== null && { alt: item.alt }),
        },
        {
          ...access,
          beforeWrite: async (storageKey) => {
            if (original === null) {
              original = storageKey;
              await recordLoadStep(session(), { kind: "media", key: storageKey });
            }
            await recordLoadStep(session(), { kind: "file", key: storageKey });
          },
        },
      );
      await setLoadStepElement(session(), "media", uploaded.storageKey, uploaded.id);
      mediaIds.set(item.file, uploaded.id);
    }

    // 2. Terms, parents first.
    for (const term of plan.terms) {
      await renew();
      const natural = key(term.taxonomy, term.slug);
      await recordLoadStep(session(), { kind: "term", key: natural });
      const parent = term.parent === null ? null : termIds.get(key(term.taxonomy, term.parent));
      const created = await terms
        .create(
          term.taxonomy,
          {
            name: term.name,
            slug: term.slug,
            description: term.description,
            ...(parent !== undefined && { parent }),
          },
          access,
        )
        .catch(async (error: unknown) => {
          if (isSlugTaken(error)) {
            await markLoadStepClash(session(), "term", natural);
            throw new LoadError(`The term "${natural}" already exists: someone made it`);
          }
          throw error;
        });
      if (created.slug !== term.slug) {
        throw new LoadError(`The term "${natural}" was given another slug: "${created.slug}"`);
      }
      await setLoadStepElement(session(), "term", natural, created.id);
      termIds.set(natural, created.id);
    }

    // 3. Entries, parents first, as drafts, without the fields that point to entries.
    for (const entry of plan.entries) {
      await renew();
      const natural = key(entry.collection, entry.slug);
      await recordLoadStep(session(), { kind: "entry", key: natural });
      const termsOf: Record<string, string[]> = {};
      for (const [taxonomy, slugs] of Object.entries(entry.terms)) {
        termsOf[taxonomy] = slugs.flatMap((slug) => termIds.get(key(taxonomy, slug)) ?? []);
      }
      const parent =
        entry.parent === null ? null : entryIds.get(key(entry.collection, entry.parent))?.id;
      const created = await entries
        .create(
          entry.collection,
          {
            slug: entry.slug,
            status: "draft",
            locale,
            ...(parent !== undefined && parent !== null && { parent }),
            values: bind(entry.values, entry.refs, (field) => !entry.later.includes(field)),
            terms: termsOf,
          },
          access,
        )
        .catch(async (error: unknown) => {
          if (isSlugTaken(error)) {
            await markLoadStepClash(session(), "entry", natural);
            throw new LoadError(`The entry "${natural}" already exists: someone made it`);
          }
          throw error;
        });
      if (created.slug !== entry.slug) {
        throw new LoadError(`The entry "${natural}" was given another slug: "${created.slug}"`);
      }
      await setLoadStepElement(session(), "entry", natural, created.id);
      entryIds.set(natural, { collection: entry.collection, id: created.id });
      const route = await entries.routeOf(created);
      if (route !== null) paths.set(natural, route.path);
    }

    // 4. The fields that point to entries, now that every entry exists.
    for (const entry of plan.entries) {
      if (entry.later.length === 0) continue;
      await renew();
      const id = entryIds.get(key(entry.collection, entry.slug))?.id;
      if (id === undefined) continue;
      await entries.update(
        entry.collection,
        id,
        { values: bind(entry.values, entry.refs, (field) => entry.later.includes(field)) },
        access,
      );
    }

    // 5. Publishing, which checks what a published entry requires.
    for (const entry of plan.entries) {
      if (entry.status === "draft") continue;
      await renew();
      const id = entryIds.get(key(entry.collection, entry.slug))?.id;
      if (id === undefined) continue;
      await entries.update(
        entry.collection,
        id,
        {
          status: entry.status,
          ...(entry.publishedAt !== null && { publishedAt: entry.publishedAt }),
        },
        access,
      );
    }

    // 6. Menus: their ids are recorded inside the transaction that makes them.
    const menuIds = new Map<string, string>();
    for (const [index, menu] of plan.menus.entries()) {
      await renew();
      const created = await menus.create(
        { name: menu.name, items: menuItems(menu.items, resolve) },
        {
          ...access,
          inTransaction: async (tx, made) => {
            await recordLoadStep(tx, { kind: "menu", key: String(index) });
            await setLoadStepElement(tx, "menu", String(index), made.id);
          },
        },
      );
      menuIds.set(menu.location, created.id);
    }

    // 7. Singletons: the values before are kept, to be restored.
    for (const singleton of plan.singletons) {
      await renew();
      const values = bind(singleton.values, singleton.refs, () => true);
      const fields = Object.keys(values);
      const current = await singletons.get(singleton.singleton, { ...system, locale });
      const before: Values = {};
      for (const field of fields) before[field] = current.values[field] ?? null;
      await recordLoadStep(session(), {
        kind: "singleton",
        key: singleton.singleton,
        before,
        written: values,
      });
      const saved = await singletons.update(singleton.singleton, { locale, values }, access);
      const written: Values = {};
      for (const field of fields) written[field] = saved.values[field] ?? null;
      await setLoadStepWritten(session(), "singleton", singleton.singleton, written);
    }

    // 8. Settings, then menu locations.
    if (plan.settings.length > 0) {
      await renew();
      const changes: Record<string, unknown> = {};
      for (const setting of plan.settings) {
        const value = bindRefs({ value: setting.value }, prefixed(setting.refs), resolve)["value"];
        changes[setting.key] = value;
        await recordLoadStep(session(), {
          kind: "setting",
          key: setting.key,
          before: await settings.value(setting.key),
          written: value,
        });
      }
      await settings.update(changes, { ...access, confirm: true });
      for (const setting of plan.settings) {
        await setLoadStepWritten(
          session(),
          "setting",
          setting.key,
          await settings.value(setting.key),
        );
      }
    }
    if (menuIds.size > 0) {
      await renew();
      const current = await menus.locations(system);
      for (const [location, id] of menuIds) {
        await recordLoadStep(session(), {
          kind: "menu_location",
          key: location,
          before: current.find((record) => record.location === location)?.menuId ?? null,
          written: id,
        });
      }
      await menus.setLocations(Object.fromEntries(menuIds), access);
    }
  }

  // Undoing -------------------------------------------------------------------

  /** Undoes what the log records, step by step; a second run finds nothing to do. */
  async function undo(locale: string): Promise<void> {
    const steps = await listLoadSteps(session());
    const of = (...kinds: ContentLoadStep["kind"][]) =>
      steps.filter((step) => kinds.includes(step.kind)).reverse();
    const done = (step: ContentLoadStep) => deleteLoadStep(session(), step.kind, step.key);

    // 1. Settings and menu locations, then singletons, only where the load's value is still there.
    for (const step of of("setting", "menu_location")) {
      if (!step.clash) {
        if (step.kind === "setting") {
          if (same(await settings.value(step.key), step.written)) {
            await settings.update({ [step.key]: step.before }, { ...system, confirm: true });
          }
        } else {
          const current = await menus.locations(system);
          const menuId = current.find((record) => record.location === step.key)?.menuId ?? null;
          if (same(menuId, step.written)) {
            await menus.setLocations({ [step.key]: step.before as string | null }, system);
          }
        }
      }
      await done(step);
    }
    for (const step of of("singleton")) {
      const written = (step.written ?? {}) as Values;
      const before = (step.before ?? {}) as Values;
      const current = await singletons.get(step.key, { ...system, locale });
      const restore: Values = {};
      for (const field of Object.keys(written)) {
        if (same(current.values[field], written[field])) restore[field] = before[field] ?? null;
      }
      if (Object.keys(restore).length > 0) {
        await singletons.update(step.key, { locale, values: restore }, system);
      }
      await done(step);
    }

    // 2. Menus.
    for (const step of of("menu")) {
      if (step.elementId !== null) {
        await menus.delete(step.elementId, { ...system, confirm: true }).catch((error: unknown) => {
          if (!notFound(error)) throw error;
        });
      }
      await done(step);
    }

    // 3. Entries for good, children first; 4. terms, children first; 5. media rows.
    for (const kind of ["entry", "term", "media"] as const) {
      for (const step of of(kind)) {
        if (!step.clash) {
          const id = step.elementId ?? (await findLoadElement(session(), kind, step.key, locale));
          if (id !== null) {
            const removal =
              kind === "entry"
                ? entries.deletePermanently(scopeOf(step.key), id, { ...system, confirm: true })
                : kind === "term"
                  ? terms.delete(scopeOf(step.key), id, { ...system, confirm: true })
                  : media.delete(id, system);
            await Promise.resolve(removal).catch((error: unknown) => {
              if (!notFound(error)) throw error;
            });
          }
        }
        await done(step);
      }
    }

    // 6. Each file written, unless a media row still uses it.
    for (const step of of("file")) {
      const used =
        (await getMediaByStorageKey(session(), step.key)) !== null ||
        (await getMediaByVariantKey(session(), step.key)) !== null;
      if (!used) await storage.delete(step.key);
      await done(step);
    }
  }

  /** Undoes the log and records the failure; never throws. */
  async function fail(
    state: ContentLoadState,
    error: string,
    problems: ContentLoadState["problems"] = [],
  ): Promise<ContentLoadState> {
    let undoError: string | null = null;
    try {
      await undo(state.locale);
    } catch (cause) {
      undoError = messageOf(cause);
    }
    const failed: ContentLoadState = {
      ...state,
      status: "failed",
      finishedAt: now().toISOString(),
      error,
      problems,
      undoError,
    };
    await writeState(failed);
    return failed;
  }

  // The service ----------------------------------------------------------------

  const loader: ContentPackLoader = {
    async status() {
      return { state: await readState(), empty: await isEmpty() };
    },

    async start(input, access) {
      const holder = await acquireLease(database, LEASE, owner, LEASE_TTL_MS, now());
      if (holder !== null) throw new ConflictError("Sample content is already loading");
      let started = false;
      try {
        const previous = await readState();
        if (previous !== null && previous.status !== "failed") {
          throw new ConflictError(
            previous.status === "loading"
              ? "A load was cut short and is not undone yet"
              : "Sample content was already loaded on this site",
          );
        }
        if ((await listLoadSteps(session())).length > 0) {
          throw new ConflictError("Some of a failed load is still there: undo it first");
        }
        if (!(await isEmpty())) {
          throw new ConflictError(
            "The site is not empty: sample content loads only on a site without entries, terms or media",
          );
        }
        const { defaultLocale } = await readLocaleSettings(session());
        const resolution = resolveContentPack(input, options.definitions());
        const state: ContentLoadState = {
          status: "loading",
          locale: defaultLocale,
          startedAt: now().toISOString(),
          finishedAt: null,
          error: null,
          problems: [],
          undoError: null,
        };
        if (!resolution.ok) {
          // Nothing is written but the state, so System says why.
          await writeState({
            ...state,
            status: "failed",
            finishedAt: state.startedAt,
            error: "The content pack does not fit the site",
            problems: resolution.problems.map(({ path, message }) => ({ path, message })),
          });
          throw new ValidationError([...resolution.problems]);
        }
        await clearLoadLog(session());
        await writeState(state);
        started = true;
        const finished = (async () => {
          try {
            await run(resolution.plan, defaultLocale, access);
            const loaded: ContentLoadState = {
              ...state,
              status: "loaded",
              finishedAt: now().toISOString(),
            };
            await writeState(loaded);
            await clearLoadLog(session());
            return loaded;
          } catch (error) {
            const problems = error instanceof ValidationError ? error.issues : [];
            return await fail(state, messageOf(error), problems);
          } finally {
            await releaseLease(database, LEASE, owner);
          }
        })();
        return { finished };
      } finally {
        if (!started) await releaseLease(database, LEASE, owner);
      }
    },

    async load(input, access) {
      const { finished } = await loader.start(input, access);
      return finished;
    },

    async recover() {
      const state = await readState();
      if (state?.status !== "loading") return;
      const holder = await acquireLease(database, LEASE, owner, LEASE_TTL_MS, now()).catch(
        () => null,
      );
      if (holder !== null) return;
      try {
        await fail(state, "The server stopped while loading the sample content");
      } catch {
        // The state could not be written: the next start tries again.
      } finally {
        await releaseLease(database, LEASE, owner).catch(() => undefined);
      }
    },

    async discard() {
      const state = await readState();
      if (state?.status !== "failed") return;
      await clearLoadLog(session());
      await writeState({ ...state, status: "discarded" });
    },
  };
  return loader;
}

/** Puts a setting's references under `value`, as `bindRefs` reads it. */
const prefixed = (refs: readonly PackRef[]): PackRef[] =>
  refs.map((ref) => ({ ...ref, path: ["value", ...ref.path] }));

/** A menu's items as the menus service takes them: a flat list, children naming their parent. */
function menuItems(
  items: readonly PlannedMenuItem[],
  resolve: (target: PackTarget) => unknown,
): MenuItemInput[] {
  const list: MenuItemInput[] = [];
  const add = (item: PlannedMenuItem, itemKey: string, parent: string | null) => {
    const { target } = item;
    list.push({
      key: itemKey,
      parent,
      label: item.label,
      target:
        target.kind === "entry" || target.kind === "link"
          ? { kind: "entry", entryId: String(resolve({ ...target, kind: "entry" })) }
          : target.kind === "term"
            ? { kind: "term", termId: String(resolve(target)) }
            : target.kind === "media"
              ? { kind: "url", url: "/" }
              : target,
    });
    item.children.forEach((child, index) => {
      add(child, `${itemKey}.${index}`, itemKey);
    });
  };
  items.forEach((item, index) => {
    add(item, `i${index}`, null);
  });
  return list;
}
