// Builds both editions as an author would ship them (phase 4 task 6):
// dist/<edition>/index.js, the server module, with the kit, Preact and Zod
// left to the server; dist/<edition>/client/counter.js, the island, with
// Preact left to the page's import map. The edition is a constant of the
// build; the manifest of each is static, in manifests/<edition>/.
import { rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const EDITIONS = ["1.0.0", "1.1.0"];

// `node build.ts [folder]`: dist/ by default; another folder for a test that builds twice.
const target = process.argv[2] === undefined ? join(here, "dist") : resolve(process.argv[2]);
rmSync(target, { recursive: true, force: true });
for (const edition of EDITIONS) {
  const out = join(target, edition);
  for (const [entry, folder, file, external] of [
    [
      "src/index.ts",
      out,
      "index.js",
      ["@coreleaf/plugin-kit", "preact", "preact/hooks", "preact/jsx-runtime", "zod"],
    ],
    ["src/client/counter.ts", join(out, "client"), "counter.js", ["preact", "preact/hooks"]],
  ] as const) {
    // #region vite
    await build({
      configFile: false,
      logLevel: "warn",
      define: { __GUESTBOOK_EDITION__: JSON.stringify(edition) },
      build: {
        outDir: folder,
        emptyOutDir: false,
        minify: false,
        sourcemap: false,
        target: "es2022",
        lib: { entry: join(here, entry), formats: ["es"], fileName: () => file },
        rollupOptions: { external: [...external] },
      },
    });
    // #endregion vite
  }
}
