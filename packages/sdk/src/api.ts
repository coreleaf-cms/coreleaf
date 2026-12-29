import type { RouteContract } from "./route.ts";
import { appearance } from "./routes/appearance.ts";
import { blocksApi } from "./routes/blocks.ts";
import { config } from "./routes/config.ts";
import { schema } from "./routes/definitions.ts";
import { entries } from "./routes/entries.ts";
import { install } from "./routes/install.ts";
import { mailApi } from "./routes/mail.ts";
import { media } from "./routes/media.ts";
import { menuLocations, menus } from "./routes/menus.ts";
import { overviewApi } from "./routes/overview.ts";
import { pluginsApi } from "./routes/plugins.ts";
import { preview } from "./routes/preview.ts";
import { settings } from "./routes/settings.ts";
import { singletons } from "./routes/singletons.ts";
import { statusApi } from "./routes/status.ts";
import {
  clearPageCache,
  discardSampleContent,
  health,
  hookEvents,
  listJobs,
  me,
  retryJob,
  retrySampleContent,
  sampleContentStatus,
  site,
} from "./routes/system.ts";
import { terms } from "./routes/terms.ts";
import { themeUploadsApi } from "./routes/theme-uploads.ts";
import { account, authors, users } from "./routes/users.ts";

/**
 * Every route of the HTTP API, by area. Sign-in and sign-out (`/api/auth/*`,
 * served by Better Auth) and the files under `/media/` are not here.
 */
export const api = {
  health,
  install,
  me,
  account,
  site,
  system: {
    hooks: hookEvents,
    clearCache: clearPageCache,
    jobs: listJobs,
    retryJob,
    sampleContent: {
      status: sampleContentStatus,
      retry: retrySampleContent,
      discard: discardSampleContent,
    },
  },
  users,
  authors,
  entries,
  preview,
  singletons,
  terms,
  media,
  config,
  settings,
  appearance,
  menus,
  menuLocations,
  schema,
};

function isContract(value: object): value is RouteContract {
  return "method" in value && "path" in value && "response" in value;
}

function contractsOf(group: object): RouteContract[] {
  return Object.values(group).flatMap((value: unknown) => {
    if (typeof value !== "object" || value === null) return [];
    return isContract(value) ? [value] : contractsOf(value);
  });
}

/** The contracts of `api` as a list: what the server must implement, once each. */
/**
 * The contracts of `api` and of the areas kept out of it (`pluginsApi`, `blocksApi`,
 * `themeUploadsApi`, `statusApi`, `overviewApi`, `mailApi`), as a
 * list: what the server must implement, once each. Pure, so a bundle that does
 * not read it drops those areas.
 */
export const API_ROUTES: readonly RouteContract[] = /* @__PURE__ */ Object.freeze(
  /* @__PURE__ */ contractsOf([
    api,
    pluginsApi,
    blocksApi,
    themeUploadsApi,
    statusApi,
    overviewApi,
    mailApi,
  ]),
);
