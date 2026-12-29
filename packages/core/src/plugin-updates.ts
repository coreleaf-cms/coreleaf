import { readSetting, type Session, writeSetting } from "@coreleaf/db";
import { z } from "zod";

/** The last update of each uploaded plugin: what a rollback returns to (ADR 0044). */
export const PLUGIN_UPDATES_SETTING = "internal.pluginUpdates";

const UpdatesSchema = z.record(z.string(), z.strictObject({ from: z.string(), to: z.string() }));

export type PluginUpdates = z.infer<typeof UpdatesSchema>;

export async function readPluginUpdates(session: Session): Promise<PluginUpdates> {
  const parsed = UpdatesSchema.safeParse(await readSetting(session, PLUGIN_UPDATES_SETTING));
  return parsed.success ? parsed.data : {};
}

export async function writePluginUpdates(session: Session, updates: PluginUpdates): Promise<void> {
  await writeSetting(session, PLUGIN_UPDATES_SETTING, updates);
}
