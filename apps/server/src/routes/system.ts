import {
  DEFAULT_LOCALE_SETTING,
  type Hooks,
  NotFoundError,
  type SettingsService,
} from "@coreleaf/core";
import { api, statusApi } from "@coreleaf/sdk";
import type { SystemState } from "../app.ts";
import type { RouteRegistry } from "../http/registry.ts";

export interface SystemRoutesContext {
  hooks: Hooks;
  settings: SettingsService;
  /** The site's own URL. */
  baseUrl: string;
  system: SystemState;
}

/** The site, for any signed-in user; the state of the system, for administrators. */
export function systemRoutes(
  routes: RouteRegistry,
  { hooks, settings, baseUrl, system }: SystemRoutesContext,
): void {
  routes.implement(api.site, {
    access: "session",
    async handler() {
      const name = await settings.value("siteName");
      return {
        name: typeof name === "string" ? name : null,
        url: baseUrl.replace(/\/+$/, ""),
        locale: String(await settings.value(DEFAULT_LOCALE_SETTING)),
      };
    },
  });

  routes.implement(api.system.hooks, {
    access: { capability: "settings:manage" },
    handler: () => ({ disabledOwners: hooks.disabledOwners(), events: hooks.events() }),
  });

  routes.implement(statusApi.dismissLostSecret, {
    access: { capability: "settings:manage" },
    async handler({ body }) {
      if (system.dismissLostSecret === undefined || !(await system.dismissLostSecret(body.key))) {
        throw new NotFoundError(`No notice of the secret ${body.key}`);
      }
      return { dismissed: true as const };
    },
  });

  routes.implement(statusApi.backups, {
    access: { capability: "settings:manage" },
    async handler() {
      const scheduled = system.backups?.scheduled() ?? null;
      if (scheduled === null) {
        return { configured: false as const, problem: system.backups?.problem ?? null };
      }
      const { state, ...view } = await scheduled.view();
      return {
        configured: true as const,
        everyHours: view.everyHours,
        keep: view.keep,
        includeBucketMedia: view.includeBucketMedia,
        storage: view.storage,
        running: view.running,
        nextAt: view.nextAt,
        lastAttemptAt: state.lastAttemptAt,
        lastSuccessAt: state.lastSuccessAt,
        lastError: state.lastError,
        lastBytes: state.lastBytes,
      };
    },
  });

  routes.implement(statusApi.runBackup, {
    access: { capability: "settings:manage" },
    async handler() {
      const scheduled = system.backups?.scheduled() ?? null;
      if (scheduled === null) throw new NotFoundError("The site has no scheduled backups");
      await scheduled.run({ wait: false });
      return { started: true as const };
    },
  });

  routes.implement(statusApi.system, {
    access: { capability: "settings:manage" },
    async handler() {
      const { themes } = system;
      const active = themes.active();
      return {
        since: system.since.toISOString(),
        safeMode: system.safeMode === true,
        notices: [...(await system.notices())],
        theme: {
          requested: themes.requested(),
          active:
            active === null
              ? null
              : { name: active.name, version: active.version, base: active.base },
          restartRequired: themes.restartRequired(),
          available: themes.available().map((theme) => ({
            source: theme.source,
            name: theme.name,
            version: theme.version,
            base: theme.base,
            problem: theme.problem,
          })),
        },
        unknownTypes: system.unknownTypes.entries(),
        pageNotices: system.pageNotices.entries(),
        pageCache:
          system.pageCache === undefined
            ? null
            : { enabled: system.pageCache.enabled, ...system.pageCache.stats() },
        renderErrors: system.renderErrors.entries(),
        formDrops: system.formDrops?.entries() ?? [],
        migrationCopy: (await system.migrationCopy?.()) ?? null,
      };
    },
  });

  routes.implement(api.system.clearCache, {
    access: { capability: "settings:manage" },
    handler({ actor }) {
      const { pageCache } = system;
      if (pageCache === undefined) return { cleared: 0 };
      const { entries } = pageCache.stats();
      pageCache.clear();
      const who = actor.type === "user" ? `user ${actor.id}` : actor.type;
      system.log?.(
        `The page cache was emptied by ${who}: ${entries === 1 ? "1 page" : `${entries} pages`} dropped`,
      );
      return { cleared: entries };
    },
  });

  routes.implement(api.system.jobs, {
    access: { capability: "settings:manage" },
    async handler() {
      return { items: [...((await system.jobs?.list()) ?? [])] };
    },
  });

  routes.implement(api.system.retryJob, {
    access: { capability: "settings:manage" },
    async handler({ params, actor }) {
      const job = (await system.jobs?.retry(params.id)) ?? null;
      if (job === null) throw new NotFoundError(`No dead job "${params.id}"`);
      const who = actor.type === "user" ? `user ${actor.id}` : actor.type;
      system.log?.(`The job "${job.name}" of "${job.plugin}" was retried by ${who}`);
      return job;
    },
  });
}
