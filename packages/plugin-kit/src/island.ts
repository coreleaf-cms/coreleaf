import { type IslandDefinition, type IslandLoad, islandComponent } from "@coreleaf/render";
import { ThemeNameSchema } from "@coreleaf/schema";
import type { ComponentChild } from "preact";
import type { z } from "zod";
import { DefinitionError } from "./define.ts";

/**
 * An island as a plugin's block renders it: a component, rendered on the
 * server and hydrated in the browser (ADR 0029), with what the core needs to
 * know.
 */
export type Island<P> = ((props: P) => ComponentChild) & {
  readonly island: { readonly name: string };
};

export interface IslandInput<P> {
  /** Kebab-case, as listed under an asset's `uses.islands` in `plugin.json`. */
  readonly name: string;
  /** Checked by the server before it renders the island; props must be plain JSON. */
  readonly props: z.ZodType<P>;
  /**
   * The component, from the file the browser loads: that file imports only
   * `preact`, `preact/hooks`, `preact/jsx-runtime` and files of the plugin's
   * assets, never Zod, this package or the plugin's server code.
   */
  readonly component: (props: P) => ComponentChild;
  /**
   * When the browser loads and hydrates it: `"now"` (the default) as the page
   * loads, or `"visible"` when it comes near the screen, for a heavy island
   * far down the page (ADR 0029). Until then the server's HTML shows.
   */
  readonly load?: IslandLoad;
}

/**
 * Declares an island in a plugin's server module. Its props are checked
 * while the page renders: props that fail, or weigh more than 32 KB as JSON,
 * leave the server's HTML without hydrating, with a notice in System.
 */
export function defineIsland<P>(input: IslandInput<P>): Island<P> {
  const name = ThemeNameSchema.safeParse(input.name);
  if (!name.success) throw new DefinitionError("island", name.error);
  const definition: IslandDefinition<P> = {
    name: name.data,
    props: input.props,
    component: input.component,
    ...(input.load !== undefined && { load: input.load }),
  };
  return Object.assign(islandComponent(definition), { island: { name: name.data } });
}
