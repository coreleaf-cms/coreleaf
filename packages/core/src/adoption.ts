import {
  adoptDefinitions,
  approvePluginPermissions,
  type Database,
  getPlugin,
  installPlugin,
  listDefinitions,
  sessionOf,
  setPluginStatus,
  transaction,
} from "@coreleaf/db";
import type { DiscoveredPlugin } from "./plugin-discovery.ts";

/**
 * A bundled plugin takes over the content types the core used to define
 * (ADR 0045): a stored definition of the `code` origin with the slug of one
 * it declares becomes its own, with its tables, entries and routes as they
 * are. Only bundled plugins adopt, and only from the `code` origin: what the
 * admin created, or another plugin declares, is never taken. A bundled
 * plugin the site has not recorded yet is installed with its permissions
 * approved, active unless `cms.config.ts` turns it off, as at its first boot.
 *
 * Runs before the schema registry is built, at every boot: one that stopped
 * halfway is finished at the next. The change from the stored definition to
 * the declared one is planned when the plugin starts, as for any activation:
 * a step that removes data waits for confirmation.
 */
export async function adoptBundledDefinitions(options: {
  database: Database;
  discovered: readonly DiscoveredPlugin[];
  /** Plugins `cms.config.ts` turns off: installed inactive. */
  disabled?: ReadonlySet<string> | undefined;
  log?: ((message: string) => void) | undefined;
}): Promise<{ plugin: string; kind: string; slug: string }[]> {
  const { database } = options;
  const session = sessionOf(database);
  const stored = {
    collection: await listDefinitions(session, "collection"),
    singleton: await listDefinitions(session, "singleton"),
    taxonomy: await listDefinitions(session, "taxonomy"),
  };
  const adopted: { plugin: string; kind: string; slug: string }[] = [];
  for (const plugin of options.discovered) {
    const { name, manifest } = plugin;
    if (!plugin.bundled || name === null || manifest === null || plugin.problem !== null) continue;
    const declared = {
      collection: manifest.collections.map((item) => item.slug),
      singleton: manifest.singletons.map((item) => item.slug),
      taxonomy: manifest.taxonomies.map((item) => item.slug),
    };
    const fromCode = (["collection", "singleton", "taxonomy"] as const).some((kind) =>
      stored[kind].some((row) => row.source === "code" && declared[kind].includes(row.slug)),
    );
    if (!fromCode) continue;
    const record = await getPlugin(database, name);
    // Uninstalled by an admin: what it left is not taken back on its own.
    if (record?.status === "uninstalled") continue;
    if (record === null) {
      await installPlugin(database, { name, version: manifest.version });
      await approvePluginPermissions(database, name, manifest.permissions);
      if (options.disabled?.has(name) !== true) await setPluginStatus(database, name, "active");
    }
    const changed = await transaction(database, (session) =>
      adoptDefinitions(session, name, declared),
    );
    for (const item of changed) adopted.push({ plugin: name, ...item });
    if (changed.length > 0) {
      options.log?.(
        `The bundled plugin "${name}" adopted ${changed.map((item) => `the ${item.kind} "${item.slug}"`).join(", ")}`,
      );
    }
  }
  return adopted;
}
