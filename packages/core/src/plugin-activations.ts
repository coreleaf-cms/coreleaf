import { readSetting, type Session, writeSetting } from "@coreleaf/db";
import { z } from "zod";

/**
 * When an admin last activated each plugin (ADR 0048): when two running
 * plugins write the same keys in the head, the most recently activated wins.
 * A plugin activated at boot only, as a bundled one the first time, has none
 * and comes last. Not a setting: never exported nor imported.
 */
export const PLUGIN_ACTIVATIONS_SETTING = "internal.pluginActivations";

const ActivationsSchema = z.record(z.string(), z.iso.datetime());

export async function readPluginActivations(session: Session): Promise<Map<string, number>> {
  const parsed = ActivationsSchema.safeParse(
    await readSetting(session, PLUGIN_ACTIVATIONS_SETTING),
  );
  return new Map(
    Object.entries(parsed.success ? parsed.data : {}).map(([name, at]) => [name, Date.parse(at)]),
  );
}

export async function writePluginActivations(
  session: Session,
  activations: ReadonlyMap<string, number>,
): Promise<void> {
  await writeSetting(
    session,
    PLUGIN_ACTIVATIONS_SETTING,
    Object.fromEntries([...activations].map(([name, at]) => [name, new Date(at).toISOString()])),
  );
}
