// Islands (ADR 0029): components rendered on the server and hydrated in the
// browser. The core validates their props here, while rendering, and writes
// them in an attribute of the island's container; the browser's loader only
// parses them. What a page uses (its islands, the node types of its rich
// text) is recorded while its body renders, to link only the files it needs.
import { type ComponentChild, h } from "preact";

/** The most an island's props may weigh, as JSON before escaping: a page is not a data dump. */
export const ISLAND_PROPS_MAX_BYTES = 32 * 1024;

/** The container's attributes: the island's name and its props as JSON. */
export const ISLAND_ATTRIBUTE = "data-cms-island";
export const ISLAND_PROPS_ATTRIBUTE = "data-cms-props";
/** Set to `visible` on an island the loader hydrates when it comes near the screen. */
export const ISLAND_LOAD_ATTRIBUTE = "data-cms-load";
/**
 * On a Liquid theme's island (ADR 0058): the loader imports its script and
 * calls its default export with the element and the props. A plugin's
 * island, without it, is a Preact component the loader hydrates.
 */
export const ISLAND_MOUNT_ATTRIBUTE = "data-cms-mount";

/** When an island loads: as the page loads, or when it comes near the screen. */
export type IslandLoad = "now" | "visible";

/** The schema of an island's props, as Zod gives it: the render needs only `safeParse`. */
export interface IslandPropsSchema<P> {
  safeParse(
    value: unknown,
  ): { success: true; data: P } | { success: false; error: { readonly message: string } };
}

export interface IslandDefinition<P> {
  /** As listed in `theme.json` under an asset's `uses.islands`. */
  readonly name: string;
  readonly props: IslandPropsSchema<P>;
  /** The file served to the browser exports it as default; it imports only Preact. */
  readonly component: (props: P) => ComponentChild;
  /** `"now"` by default. */
  readonly load?: IslandLoad | undefined;
}

export type IslandProblemCode = "island_props_invalid" | "island_props_too_large";

/** An island rendered without hydration: its HTML stays, and System says why. */
export interface IslandProblem {
  readonly code: IslandProblemCode;
  readonly island: string;
  /** A Liquid theme's island: the prop that failed, one problem each (ADR 0058). */
  readonly prop?: string | undefined;
  /** Why, never the value: it may be personal, or HTML a contributor typed. */
  readonly message: string;
}

/** What a page's body used, recorded while it rendered. */
export interface PageUse {
  /** Islands that will hydrate. */
  readonly islands: ReadonlySet<string>;
  /**
   * Those of them whose every container waits to be near the screen: their
   * scripts are not preloaded (ADR 0029).
   */
  readonly deferred: ReadonlySet<string>;
  /** Those of them a Liquid theme's script mounts: they need no Preact. */
  readonly mounted: ReadonlySet<string>;
  /** Node types of the rich text rendered. */
  readonly blocks: ReadonlySet<string>;
  readonly problems: readonly IslandProblem[];
}

interface Recorder {
  islands: Set<string>;
  /** Islands with a container that loads now. */
  eager: Set<string>;
  mounted: Set<string>;
  blocks: Set<string>;
  problems: IslandProblem[];
}

// On `globalThis`, by a registered symbol: a theme may bring its own copy of
// this package, and the render it uses must still record into the core's page.
const CURRENT = Symbol.for("cms.render.page");
type Holder = { [CURRENT]?: Recorder | undefined };

function current(): Recorder | undefined {
  return (globalThis as Holder)[CURRENT];
}

/**
 * Runs a synchronous render and returns what it used. Renders are
 * synchronous (ADR 0005), so one page records at a time.
 */
export function recordPageUse<T>(render: () => T): { value: T; used: PageUse } {
  const holder = globalThis as Holder;
  const outer = holder[CURRENT];
  const recorder: Recorder = {
    islands: new Set(),
    eager: new Set(),
    mounted: new Set(),
    blocks: new Set(),
    problems: [],
  };
  holder[CURRENT] = recorder;
  try {
    const value = render();
    const deferred = new Set([...recorder.islands].filter((name) => !recorder.eager.has(name)));
    return {
      value,
      used: {
        islands: recorder.islands,
        deferred,
        mounted: recorder.mounted,
        blocks: recorder.blocks,
        problems: recorder.problems,
      },
    };
  } finally {
    holder[CURRENT] = outer;
  }
}

/** Notes an island the page renders with its container: it will load. */
export function recordIsland(name: string, load: IslandLoad, options: { mounted: boolean }): void {
  const recorder = current();
  if (recorder === undefined) return;
  recorder.islands.add(name);
  if (load !== "visible") recorder.eager.add(name);
  if (options.mounted) recorder.mounted.add(name);
}

/** Notes an island rendered without its container, and why: System shows it. */
export function recordIslandProblem(problem: IslandProblem): void {
  current()?.problems.push(problem);
}

/** Notes a node type of rich text the page renders. */
export function recordBlock(type: string): void {
  current()?.blocks.add(type);
}

const encoder = new TextEncoder();

/**
 * The island as a component a template renders. Its props are checked
 * against its schema and must survive JSON, as the browser receives them:
 * the server renders with the props read back from that JSON, so both sides
 * render the same thing. Props that fail, or weigh more than 32 KB, render
 * the component's HTML without a container: it does not hydrate.
 */
export function islandComponent<P>(island: IslandDefinition<P>): (props: P) => ComponentChild {
  const Island = (props: P): ComponentChild => {
    const recorder = current();
    const refuse = (code: IslandProblemCode, message: string) => {
      recorder?.problems.push({ code, island: island.name, message });
      return h(island.component as (props: object) => ComponentChild, props as object);
    };
    const checked = island.props.safeParse(props);
    if (!checked.success) return refuse("island_props_invalid", checked.error.message);
    const json = JSON.stringify(checked.data);
    const bytes = encoder.encode(json).length;
    if (bytes > ISLAND_PROPS_MAX_BYTES) {
      return refuse(
        "island_props_too_large",
        `Its props weigh ${bytes} bytes as JSON; the most is ${ISLAND_PROPS_MAX_BYTES}`,
      );
    }
    const sent = island.props.safeParse(JSON.parse(json));
    if (!sent.success) {
      return refuse(
        "island_props_invalid",
        `Its props do not survive JSON, as the browser gets them: ${sent.error.message}`,
      );
    }
    const visible = island.load === "visible";
    recorder?.islands.add(island.name);
    if (!visible) recorder?.eager.add(island.name);
    // Preact escapes the attribute and the browser decodes it: the JSON arrives intact.
    return h(
      "div",
      {
        [ISLAND_ATTRIBUTE]: island.name,
        [ISLAND_PROPS_ATTRIBUTE]: json,
        ...(visible && { [ISLAND_LOAD_ATTRIBUTE]: "visible" }),
      },
      h(island.component as (props: object) => ComponentChild, sent.data as object),
    );
  };
  Island.displayName = `Island(${island.name})`;
  return Island;
}
