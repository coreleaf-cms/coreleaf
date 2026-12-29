// Run by shared-imports.test.ts in a Node process of its own: Vitest's module
// runner does not go through Node's module hooks.

import { renderToHtml } from "@coreleaf/render";
import { createElement } from "preact";
import { registerSharedImports } from "../shared-imports.ts";

const [pluginsFolder, entry, outside] = process.argv.slice(2);
if (pluginsFolder === undefined || entry === undefined || outside === undefined) {
  throw new Error("usage: <plugins folder> <entry> <module outside>");
}
registerSharedImports([pluginsFolder]);
const preact = await import("preact");
const loaded = (await import(entry)) as {
  Counter: () => unknown;
  preact: unknown;
  hooks: unknown;
  z: unknown;
  kit: unknown;
};
const result: Record<string, unknown> = {
  samePreact: loaded.preact === preact,
  sameHooks: loaded.hooks === (await import("preact/hooks")),
  sameZod: loaded.z === (await import("zod")),
  sameKit: loaded.kit === (await import("@coreleaf/plugin-kit")),
  html: renderToHtml(createElement(loaded.Counter as () => null, {})),
};
for (const name of ["left-pad", "coreleaf", "./missing.js"]) {
  try {
    await import(new URL(`../bad-${name.replace(/\W/g, "")}.js`, entry).href);
  } catch (error) {
    result[name] = error instanceof Error ? error.message : String(error);
  }
}
// A module outside the folders resolves as before.
result["outside"] = ((await import(outside)) as { value: unknown }).value;
process.stdout.write(JSON.stringify(result));
