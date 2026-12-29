import { type Database, readSetting, sessionOf, writeSetting } from "@coreleaf/db";
import { pluginOfSettingKey } from "@coreleaf/schema";
import { z } from "zod";
import { SYSTEM_ACTOR } from "./access.ts";
import type { Plugins } from "./plugins.ts";
import type { SettingsService } from "./settings.ts";
import type { SiteNotice } from "./site-notices.ts";

/**
 * The secrets a restore without the key left out (ADR 0060), by setting key:
 * names only, never values. Not a setting: never exported nor imported.
 */
export const LOST_SECRETS_SETTING = "internal.lostSecrets";

const ListSchema = z.array(z.string());

async function readList(database: Database): Promise<string[]> {
  const parsed = ListSchema.safeParse(await readSetting(sessionOf(database), LOST_SECRETS_SETTING));
  return parsed.success ? parsed.data : [];
}

export interface LostSecretsDeps {
  database: Database;
  settings: SettingsService;
  plugins: Plugins;
}

/**
 * System's notices of the secrets a restore left out (ADR 0060), computed
 * when read. A secret a person writes is asked for until it has a value
 * again, then dropped from the list. A secret its plugin makes (`generated`)
 * is said to be new, since whatever used the old one no longer matches, until
 * a person dismisses it. Secrets of plugins no longer installed are dropped.
 */
export async function lostSecretNotices(deps: LostSecretsDeps): Promise<SiteNotice[]> {
  const list = await readList(deps.database);
  if (list.length === 0) return [];
  const access = { actor: SYSTEM_ACTOR };
  const views = new Map((await deps.settings.list(access)).map((view) => [view.key, view]));
  const plugins = new Map((await deps.plugins.list(access)).map((plugin) => [plugin.name, plugin]));
  const keep: string[] = [];
  const notices: SiteNotice[] = [];
  for (const key of list) {
    const owner = pluginOfSettingKey(key);
    const plugin = owner === null ? null : (plugins.get(owner.plugin) ?? null);
    if (owner !== null && (plugin === null || plugin.status === "uninstalled")) continue;
    const declared =
      owner === null
        ? undefined
        : plugin?.manifest?.secrets.find((secret) => secret.name === owner.name);
    const subject = `setting:${key}`;
    if (declared?.generated === true && plugin !== null) {
      keep.push(key);
      notices.push({
        code: "secret_regenerated",
        subject,
        message: plugin.running
          ? `${plugin.name} made a new ${declared.label} after the restore: copy it into the services that used the old one.`
          : `${plugin.name} makes a new ${declared.label} when it is activated: then copy it into the services that used the old one.`,
      });
      continue;
    }
    if (views.get(key)?.secret?.available === true) continue;
    keep.push(key);
    notices.push({
      code: "secret_lost",
      subject,
      message: `The restore left out ${declared === undefined ? key : `${declared.label} of ${owner?.plugin}`}, encrypted with the backup's key: write it again.`,
    });
  }
  if (keep.length !== list.length) {
    await writeSetting(sessionOf(deps.database), LOST_SECRETS_SETTING, keep);
  }
  return notices;
}

/** A person dismisses the notice of a secret its plugin made again; `false` when not listed. */
export async function dismissLostSecret(database: Database, key: string): Promise<boolean> {
  const list = await readList(database);
  if (!list.includes(key)) return false;
  await writeSetting(
    sessionOf(database),
    LOST_SECRETS_SETTING,
    list.filter((item) => item !== key),
  );
  return true;
}
