// Builds the map block's island for the browser (ADR 0029, ADR 0036): one ES
// module, dist/client/map.js, with Leaflet inside and Preact left to the
// page's import map. Leaflet's stylesheet is copied beside it.
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const out = join(here, "dist", "client");
// Leaflet's BSD-2-Clause licence travels with the code it covers.
const licence = readFileSync(require.resolve("leaflet/LICENSE"), "utf8").trim();
const banner = `/*! Bundles Leaflet 1.9.4 (https://leafletjs.com), under this licence:\n${licence.replaceAll("*/", "* /")}\n*/`;

export default defineConfig({
  build: {
    outDir: out,
    emptyOutDir: true,
    minify: true,
    sourcemap: false,
    target: "es2022",
    lib: {
      entry: join(here, "src", "client", "map.ts"),
      formats: ["es"],
      fileName: () => "map.js",
    },
    rollupOptions: {
      // The page's import map gives these (ADR 0029): one Preact for every island.
      external: ["preact", "preact/hooks", "preact/jsx-runtime"],
      output: { inlineDynamicImports: true, banner },
    },
  },
  plugins: [
    {
      name: "copy-leaflet-css",
      writeBundle() {
        mkdirSync(out, { recursive: true });
        copyFileSync(require.resolve("leaflet/dist/leaflet.css"), join(out, "leaflet.css"));
      },
    },
  ],
});
