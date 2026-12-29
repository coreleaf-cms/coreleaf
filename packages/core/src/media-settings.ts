// Settings whose value is a media item of the library (ADR 0058, amended):
// the site's logo and a theme's image settings. An image only; the item's
// use counts as a use of the file (ADR 0015); a configuration imported from
// another site may name an item this one does not have: it is stored, the
// theme shows nothing for it, and the import says so.
import { type Database, getMedia, sessionOf } from "@coreleaf/db";
import { ValidationError } from "./errors.ts";
import type { SettingEffect, SettingsRegistry } from "./settings.ts";

/**
 * The effect of a media setting: a value that names a file that is not an
 * image is refused; one that names no file of the library is stored, with a
 * notice. `undefined` for any other setting.
 */
export function mediaSettingEffect(
  database: Database,
  settings: SettingsRegistry,
  key: string,
): SettingEffect | undefined {
  if (settings.get(key)?.media !== true) return undefined;
  const find = (value: unknown) =>
    typeof value === "string" ? getMedia(sessionOf(database), value) : Promise.resolve(null);
  return {
    // Something to say only when the value names no image of the library: an
    // import then runs `apply` (which refuses a file that is not an image) and
    // `committed` (which notes an item this site lacks).
    async preview(value) {
      if (typeof value !== "string") return null;
      const found = await find(value);
      if (found === null) return { destructive: false, details: { media: value, missing: true } };
      return found.mime.startsWith("image/")
        ? null
        : { destructive: false, details: { media: value, notImage: true } };
    },
    async apply(value) {
      const found = await find(value);
      if (found !== null && !found.mime.startsWith("image/")) {
        throw new ValidationError([
          { path: [key], message: "Choose an image", code: "media_not_image" },
        ]);
      }
    },
    async committed(value) {
      if (typeof value !== "string" || (await find(value)) !== null) return [];
      return [
        `${key}: the media item ${value} is not in this site's library; the theme shows nothing for it until another is chosen`,
      ];
    },
  };
}

/** The keys of the media settings whose value is `id`, stored or set in `cms.config.ts`. */
export async function mediaSettingReferences(
  settings: SettingsRegistry,
  value: (key: string) => Promise<unknown>,
  id: string,
): Promise<string[]> {
  const keys: string[] = [];
  for (const definition of settings.list()) {
    if (definition.media === true && (await value(definition.key)) === id) {
      keys.push(definition.key);
    }
  }
  return keys;
}
