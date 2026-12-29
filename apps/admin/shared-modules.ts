// The libraries the admin shares with plugins' admin code (ADR 0037): one copy
// each, reached by an import map. Each gets a facade module that re-exports
// the admin's own copy; the build emits it as a chunk of its own (never
// preloaded), and index.html gets the import map to those chunks. In
// development the map points at the facades Vite serves, which import the
// same optimized dependencies (with their `?v=` hash) as the admin.
import { createRequire } from "node:module";
import type { Plugin } from "vite";

/** The shared names; Tiptap joins with an ADR when an extension point needs it. */
export const SHARED_MODULES = [
  "react",
  "react/jsx-runtime",
  "react-dom",
  "@coreleaf/admin-ui",
] as const;
export type SharedModule = (typeof SHARED_MODULES)[number];

/** Written into `dist`: each shared name's file and the names its chunk exports. */
export const SHARED_MANIFEST = "shared-modules.json";

/** The ES modules among them: re-exported as they are. */
const ESM: readonly SharedModule[] = ["@coreleaf/admin-ui"];

const PREFIX = "virtual:cms-shared/";
const RESOLVED = `\0${PREFIX}`;
const require = createRequire(import.meta.url);

/** The names a CommonJS library exports, as Node loads it. */
export function commonJsExports(name: string): string[] {
  return Object.keys(require(name) as object).sort();
}

function facade(name: SharedModule): string {
  const from = JSON.stringify(name);
  if (ESM.includes(name)) return `export * from ${from};\n`;
  const names = commonJsExports(name);
  return [
    `import * as library from ${from};`,
    "const shared = library.default ?? library;",
    "export default shared;",
    ...names.map((key) => `export const ${key} = shared[${JSON.stringify(key)}];`),
    "",
  ].join("\n");
}

const chunkName = (name: string) =>
  `shared-${name.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "")}`;

export function sharedModules(): Plugin {
  const emitted = new Map<SharedModule, string>();
  let base = "/";
  let manifest: Record<string, { file: string; exports: string[] }> = {};
  return {
    name: "cms-shared-modules",
    configResolved(config) {
      base = config.base;
    },
    resolveId(id) {
      return id.startsWith(PREFIX) ? `\0${id}` : undefined;
    },
    load(id) {
      if (!id.startsWith(RESOLVED)) return undefined;
      const name = id.slice(RESOLVED.length) as SharedModule;
      if (!SHARED_MODULES.includes(name)) return undefined;
      return facade(name);
    },
    buildStart() {
      if (this.environment?.mode !== "build") return;
      for (const name of SHARED_MODULES) {
        const ref = this.emitFile({
          type: "chunk",
          id: `${PREFIX}${name}`,
          name: chunkName(name),
          preserveSignature: "strict",
        });
        emitted.set(name, ref);
      }
    },
    generateBundle(_options, bundle) {
      manifest = {};
      for (const [name, ref] of emitted) {
        const file = this.getFileName(ref);
        const chunk = bundle[file];
        manifest[name] = {
          file,
          exports: chunk !== undefined && chunk.type === "chunk" ? [...chunk.exports].sort() : [],
        };
      }
      this.emitFile({
        type: "asset",
        fileName: SHARED_MANIFEST,
        source: `${JSON.stringify(manifest, null, 2)}\n`,
      });
    },
    transformIndexHtml: {
      order: "post",
      handler(_html, ctx) {
        const imports: Record<string, string> = {};
        for (const name of SHARED_MODULES) {
          if (ctx.bundle !== undefined) {
            const ref = emitted.get(name);
            const file = Object.values(ctx.bundle).find(
              (output) =>
                output.type === "chunk" &&
                output.isEntry &&
                output.facadeModuleId === `${RESOLVED}${name}`,
            )?.fileName;
            if (ref === undefined || file === undefined) {
              throw new Error(`The shared module "${name}" was not built`);
            }
            imports[name] = `${base}${file}`;
          } else {
            imports[name] = `${base}@id/__x00__${PREFIX}${name}`;
          }
        }
        return [
          {
            tag: "script",
            attrs: { type: "importmap" },
            children: JSON.stringify({ imports }),
            injectTo: "head-prepend",
          },
        ];
      },
    },
  };
}
