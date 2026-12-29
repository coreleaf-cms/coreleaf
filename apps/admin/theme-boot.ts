// Puts src/theme-boot.js at the top of index.html's <head>, as a classic script
// (the redesign's R-1): it runs before the first paint. The build emits it as a
// hashed asset, since the admin's policy refuses inline scripts (ADR 0018);
// development serves the source file.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";

const SOURCE = join(import.meta.dirname, "src", "theme-boot.js");

export function themeBoot(): Plugin {
  let build = false;
  let base = "/";
  let fileName = "";
  return {
    name: "cms-theme-boot",
    configResolved(config) {
      build = config.command === "build";
      base = config.base;
    },
    buildStart() {
      if (!build) return;
      const source = readFileSync(SOURCE, "utf8");
      const hash = createHash("sha256").update(source).digest("hex").slice(0, 8);
      fileName = `assets/theme-boot-${hash}.js`;
      this.emitFile({ type: "asset", fileName, source });
    },
    // Right after the charset, which must come first; before any stylesheet or script.
    transformIndexHtml: (html) =>
      html.replace(
        /(<meta charset="[^"]*"\s*\/?>)/i,
        `$1\n    <script src="${base}${build ? fileName : "src/theme-boot.js"}"></script>`,
      ),
  };
}
