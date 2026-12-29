import { readSetting, type Session, writeSetting } from "@coreleaf/db";
import { z } from "zod";

/**
 * The version each uploaded theme uses, once it was activated, and the one
 * its last update came from (ADR 0044). A theme never activated follows its
 * newest upload: none of its code ran yet.
 */
export const THEME_VERSIONS_SETTING = "internal.themeVersions";

const VersionsSchema = z.record(
  z.string(),
  z.strictObject({ version: z.string(), from: z.string().nullable() }),
);

export type ThemeVersions = z.infer<typeof VersionsSchema>;

export async function readThemeVersions(session: Session): Promise<ThemeVersions> {
  const parsed = VersionsSchema.safeParse(await readSetting(session, THEME_VERSIONS_SETTING));
  return parsed.success ? parsed.data : {};
}

export async function writeThemeVersions(session: Session, versions: ThemeVersions): Promise<void> {
  await writeSetting(session, THEME_VERSIONS_SETTING, versions);
}
