// Builds the plugin's admin code (ADR 0037): ES modules in dist/admin, one per
// page and one for the block's editor, and one chunk for what they share.
// React and @coreleaf/admin-ui are left to the admin's import map, so the
// admin keeps one copy of each. The names are fixed: plugin.json lists them.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const admin = join(here, "src", "admin");
const entries = {
  forms: join(admin, "forms.tsx"),
  submissions: join(admin, "submissions.tsx"),
  block: join(admin, "block.tsx"),
};
const entryFiles = new Set(Object.values(entries));

export default defineConfig({
  build: {
    outDir: join(here, "dist", "admin"),
    emptyOutDir: true,
    minify: true,
    sourcemap: false,
    target: "es2022",
    lib: {
      entry: entries,
      formats: ["es"],
    },
    rollupOptions: {
      external: ["react", "react/jsx-runtime", "react-dom", "@coreleaf/admin-ui"],
      output: {
        entryFileNames: "[name].js",
        // Everything the entries share is one chunk: plugin.json lists it as `files`.
        chunkFileNames: "shared.js",
        manualChunks: (id) => (entryFiles.has(id) ? undefined : "shared"),
      },
    },
  },
});
