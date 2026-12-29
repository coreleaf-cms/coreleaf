// Builds the form block's island for the browser (ADR 0029): one ES module,
// dist/client/form.js, with Preact left to the page's import map. The admin
// code has its own build (vite.config.ts).
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const here = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  build: {
    outDir: join(here, "dist", "client"),
    emptyOutDir: true,
    minify: true,
    sourcemap: false,
    target: "es2022",
    lib: {
      entry: join(here, "src", "client", "form.ts"),
      formats: ["es"],
      fileName: () => "form.js",
    },
    rollupOptions: {
      // The page's import map gives these: one Preact for every island.
      external: ["preact", "preact/hooks", "preact/jsx-runtime"],
      output: { inlineDynamicImports: true },
    },
  },
});
