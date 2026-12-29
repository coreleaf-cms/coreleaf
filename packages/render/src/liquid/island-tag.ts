// The core's `island` block (ADR 0058, ADR 0029): a Liquid theme's island.
//
//   {% island "menu_toggle", label: menu.name, items: menu.items %}
//     <details>…</details>
//   {% endisland %}
//
// Its body is the server's HTML, which works without JavaScript; the
// island's script only improves it. The props are checked against the
// island's declaration in `theme.json` and written as JSON in an attribute;
// the loader imports the script and calls its default export with the
// element and the props.
import { checkIslandProps, islandPropsSchema, type ThemeIsland } from "@coreleaf/schema/manifests";
import {
  type Context,
  type Emitter,
  Hash,
  type Liquid,
  type Parser,
  Tag,
  type TagToken,
  type Template,
  type TopLevelToken,
  TypeGuards,
} from "liquidjs";
import {
  ISLAND_ATTRIBUTE,
  ISLAND_LOAD_ATTRIBUTE,
  ISLAND_MOUNT_ATTRIBUTE,
  ISLAND_PROPS_ATTRIBUTE,
  ISLAND_PROPS_MAX_BYTES,
  type IslandProblemCode,
  recordIsland,
  recordIslandProblem,
} from "../islands.ts";
import { themeContextOf } from "./filters.ts";
import { escapeHtml } from "./safe-html.ts";

const encoder = new TextEncoder();

const ATTRIBUTE_ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escapeAttribute(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ATTRIBUTE_ESCAPES[character] ?? character);
}

/** The `island` tag of a theme whose `theme.json` declares these islands. */
export function islandTag(
  islands: Readonly<Record<string, ThemeIsland>>,
): Parameters<Liquid["registerTag"]>[1] {
  const schemas = new Map(
    Object.entries(islands).map(([name, island]) => [name, islandPropsSchema(island.props)]),
  );

  return class IslandTag extends Tag {
    private readonly island: string;
    private readonly load: ThemeIsland["load"];
    private readonly args: Hash;
    private readonly templates: Template[] = [];

    constructor(token: TagToken, remainTokens: TopLevelToken[], liquid: Liquid, parser: Parser) {
      super(token, remainTokens, liquid);
      const { tokenizer } = this;
      tokenizer.skipBlank();
      const name = tokenizer.readValue();
      if (!TypeGuards.isQuotedToken(name)) {
        throw new Error(`The island's name comes first, in quotes: {% island "name" %}`);
      }
      const declared = islands[name.content];
      if (declared === undefined || !Object.hasOwn(islands, name.content)) {
        throw new Error(`Unknown island "${name.content}": declare it in theme.json islands`);
      }
      this.island = name.content;
      this.load = declared.load;
      this.args = new Hash(tokenizer);
      tokenizer.skipBlank();
      if (!tokenizer.end()) {
        throw new Error(
          `Unexpected "${tokenizer.remaining()}": an island takes its props as name: value`,
        );
      }
      for (const prop of Object.keys(this.args.hash)) {
        if (!Object.hasOwn(declared.props, prop)) {
          throw new Error(
            `The island "${this.island}" has no prop "${prop}": declare it in theme.json islands.${this.island}.props`,
          );
        }
      }
      let closed = false;
      const stream = parser
        .parseStream(remainTokens)
        .on("template", (template: Template) => this.templates.push(template))
        .on("tag:endisland", () => {
          closed = true;
          stream.stop();
        })
        .on("end", () => {
          if (!closed) throw new Error(`tag ${token.getText()} not closed`);
        });
      stream.start();
    }

    *render(ctx: Context, emitter: Emitter): Generator<unknown, void, unknown> {
      const props = (yield this.args.render(ctx)) as Record<string, unknown>;
      const body = (yield this.liquid.renderer.renderTemplates(this.templates, ctx)) as string;
      // What the site's data gets wrong degrades the island, never the page (ADR 0058, amended):
      // the body stays, System counts it, and only the admin's preview shows it.
      const refuse = (
        code: IslandProblemCode,
        problems: readonly { prop?: string; reason: string }[],
      ) => {
        for (const { prop, reason } of problems) {
          recordIslandProblem({ code, island: this.island, prop, message: reason });
        }
        const preview = themeContextOf(ctx).preview;
        if (preview !== undefined) {
          const reasons = problems
            .map(({ prop, reason }) => (prop === undefined ? reason : `${prop}: ${reason}`))
            .join("; ");
          emitter.write(
            `<p class="cms-preview-island" role="note">${escapeHtml(`${preview.islandOff(this.island)}: ${reasons}`)}</p>`,
          );
        }
        emitter.write(body);
      };
      const schema = schemas.get(this.island);
      if (schema === undefined) {
        refuse("island_props_invalid", [{ reason: "the island is not declared" }]);
        return;
      }
      const checked = checkIslandProps(schema, props);
      if (!checked.ok) {
        refuse("island_props_invalid", checked.problems);
        return;
      }
      const json = JSON.stringify(checked.props);
      const bytes = encoder.encode(json).length;
      if (bytes > ISLAND_PROPS_MAX_BYTES) {
        refuse("island_props_too_large", [
          {
            reason: `its props weigh ${bytes} bytes as JSON; the most is ${ISLAND_PROPS_MAX_BYTES}`,
          },
        ]);
        return;
      }
      recordIsland(this.island, this.load, { mounted: true });
      const load = this.load === "visible" ? ` ${ISLAND_LOAD_ATTRIBUTE}="visible"` : "";
      emitter.write(
        `<div ${ISLAND_ATTRIBUTE}="${escapeAttribute(this.island)}" ${ISLAND_MOUNT_ATTRIBUTE} ${ISLAND_PROPS_ATTRIBUTE}="${escapeAttribute(json)}"${load}>${body}</div>`,
      );
    }

    // biome-ignore lint/correctness/useYield: LiquidJS's Template interface asks for a generator that only returns.
    *children(): Generator<unknown, Template[]> {
      return this.templates;
    }

    // For `cms check`'s static analysis: the variables the props read.
    *arguments(): Generator<NonNullable<Hash["hash"][string]>> {
      for (const value of Object.values(this.args.hash)) {
        if (value !== undefined) yield value;
      }
    }
  };
}
