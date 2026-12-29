// The starter's sample content (ADR 0063): the content pack in the site's
// `content/` folder, loaded once after the installer, through the core's
// loader. The load does not block the installer's answer.
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import type { AccessOptions, ContentPackLoader } from "@coreleaf/core";
import type { SampleContentResponse } from "@coreleaf/sdk";

/** The site's content pack, by language. */
export const SAMPLE_CONTENT_FOLDER = "content";

export interface SampleContent {
  /** The site's folder has a content pack. */
  available(): boolean;
  status(): Promise<SampleContentResponse>;
  /**
   * Starts the load as `access`'s actor, once the lease and the checks
   * passed; the load goes on after it returns. Throws as the loader does.
   */
  start(access: AccessOptions): Promise<void>;
  /** `start`, logging instead of throwing: what the installer calls. */
  begin(access: AccessOptions): Promise<void>;
  discard(): Promise<SampleContentResponse>;
  /** At boot, before the server answers: undoes a load cut short. */
  recover(): Promise<void>;
}

export interface SampleContentOptions {
  /** The site's folder (`CMS_SITE_DIR`). */
  siteDir: string;
  /** The loader, given how to read the pack's media files. */
  loader: (readFile: (path: string) => Promise<Uint8Array>) => ContentPackLoader;
  /** The site's default language, once the installer set it. */
  locale: () => Promise<string>;
  log: { info(message: string): void; warn(message: string): void };
}

/** `content.<locale>.json`, else `content.en.json`; `null` without either. */
export function packFile(folder: string, locale: string): string | null {
  for (const name of [`content.${locale}.json`, "content.en.json"]) {
    const path = join(folder, name);
    if (existsSync(path)) return path;
  }
  return null;
}

export function createSampleContent(options: SampleContentOptions): SampleContent {
  const folder = resolve(options.siteDir, SAMPLE_CONTENT_FOLDER);
  const loader = options.loader(async (path) => {
    const file = resolve(folder, path);
    const inside = relative(folder, file);
    if (inside.startsWith("..") || isAbsolute(inside)) {
      throw new Error(`"${path}" is outside the content pack's folder`);
    }
    return readFile(file);
  });
  const available = () => packFile(folder, "en") !== null;

  async function status(): Promise<SampleContentResponse> {
    const { state, empty } = await loader.status();
    return {
      available: available(),
      status: state?.status ?? "none",
      error: state?.error ?? null,
      problems: state?.problems ?? [],
      undoError: state?.undoError ?? null,
      empty,
    };
  }

  async function start(access: AccessOptions): Promise<void> {
    const file = packFile(folder, await options.locale());
    if (file === null) throw new Error("The site has no content pack");
    const pack: unknown = JSON.parse(await readFile(file, "utf8"));
    const { finished } = await loader.start(pack, access);
    options.log.info(`Loading the sample content from ${relative(options.siteDir, file)}`);
    void finished.then(
      (state) => {
        if (state.status === "loaded") options.log.info("The sample content is loaded");
        else options.log.warn(`The sample content did not load: ${state.error ?? "unknown"}`);
      },
      (error: unknown) => {
        options.log.warn(`The sample content did not load: ${String(error)}`);
      },
    );
  }

  return {
    available,
    status,

    start,

    async begin(access) {
      await start(access).catch((error: unknown) => {
        options.log.warn(
          `The sample content did not start: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
    },

    async discard() {
      await loader.discard();
      return status();
    },

    async recover() {
      await loader.recover();
      const { state } = await loader.status();
      if (state?.status === "failed" && state.undoError !== null) {
        options.log.warn(
          `The sample content's failed load is not fully undone: ${state.undoError}`,
        );
      }
    },
  };
}
