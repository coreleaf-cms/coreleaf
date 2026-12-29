import {
  type ConfigService,
  ImportFailedError,
  type MediaService,
  MigrationError,
} from "@coreleaf/core";
import { api, statusApi } from "@coreleaf/sdk";
import { readConfigFolder, writeConfigFolder } from "../config-folder.ts";
import type { RouteRegistry } from "../http/registry.ts";

export interface ConfigRoutesContext {
  config: ConfigService;
  media: MediaService;
  configDir: string;
  logger: { error(message: string, error: unknown): void };
}

/** Export, import and drift of the config files (ADR 0010). */
export function configRoutes(routes: RouteRegistry, context: ConfigRoutesContext): void {
  const { config, media, configDir } = context;
  const access = { capability: "config:manage" } as const;

  routes.implement(statusApi.config, {
    access,
    handler: async ({ actor }) => ({
      ...(await config.status({ actor })),
      media: await media.status(),
    }),
  });

  routes.implement(api.config.export, {
    access,
    async handler({ actor }) {
      let report = { written: [] as string[], removed: [] as string[], kept: [] as string[] };
      const snapshot = await config.export(
        async (files) => {
          report = await writeConfigFolder(configDir, files);
        },
        { actor },
      );
      return { hash: snapshot.hash, ...report, notices: snapshot.notices };
    },
  });

  routes.implement(api.config.import, {
    access,
    async handler({ actor, query }) {
      const { files, ignored } = await readConfigFolder(configDir);
      let result: Awaited<ReturnType<ConfigService["import"]>>;
      try {
        result = await config.import(files, { actor, ...query });
      } catch (error) {
        if (error instanceof ImportFailedError) context.logger.error(error.message, error.cause);
        throw error;
      }
      // Errors carry the plan in `details`, with the same fields as the answer.
      const plan = { ...result, ignored };
      if (result.status === "planChanged") {
        throw new MigrationError(
          "The import plan changed since it was reviewed; check the new plan in details",
          "plan_changed",
          plan,
        );
      }
      if (result.status === "needsConfirmation") {
        throw new MigrationError(
          "The import removes or rewrites data; check the plan in details and send ?confirm=true to apply it",
          "migration_needs_confirmation",
          plan,
        );
      }
      if (result.status === "notApplicable") {
        const problems = result.items.flatMap((item) =>
          item.problems.map((problem) => `${item.kind} "${item.slug}": ${problem}`),
        );
        throw new MigrationError(
          `The import cannot be applied: ${problems.join("; ")}`,
          "migration_not_applicable",
          plan,
        );
      }
      return { ...result, status: result.status, ignored };
    },
  });
}
