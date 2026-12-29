import { type AdminLocale, type Catalogs, registerMessages } from "@coreleaf/admin-ui";
import type en from "./messages/en.ts";

type CoreCatalog = typeof en;

/**
 * The catalogs, filled by `loadCoreMessages` before the first render: the boot
 * carries none of them, and loads only its own language's (the redesign's R-0).
 */
const catalogs: { -readonly [L in keyof Catalogs<CoreCatalog>]: Catalogs<CoreCatalog>[L] } = {
  en: {} as CoreCatalog,
};

/** Text of the admin itself (namespace `core`, ADR 0020). */
export const coreMessages = registerMessages("core", catalogs);

/** Loads a language's catalog of the admin's own text; once each. */
export async function loadCoreMessages(locale: AdminLocale): Promise<void> {
  if (Object.keys(catalogs[locale] ?? {}).length > 0) return;
  if (locale === "en") catalogs.en = (await import("./messages/en.ts")).default;
  else catalogs.es = (await import("./messages/es.ts")).default;
}
