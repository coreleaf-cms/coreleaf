import { readFileSync } from "node:fs";

/**
 * The CMS's version, `@coreleaf/core`'s: what `engines.cms` of themes and
 * plugins is checked against. Read from the package, so `src` and `dist`
 * give the same.
 */
export const CMS_VERSION: string = (
  JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
    version: string;
  }
).version;
