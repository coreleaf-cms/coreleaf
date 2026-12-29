// A guestbook: a third party's plugin, uploaded as a zip (phase 4 task 6).
// A block shows the latest signatures with a form to sign, a public form
// stores them in the plugin's table, and its settings choose the greeting and
// how many show. It uses only the public API: what an upload may import.
//
// One source for both editions; each has its own static plugin.json
// (manifests/<edition>/). Edition 1.1.0 adds a column (where the visitor
// writes from), a field for it, and a job, with the permission it needs.
import {
  type BlockLoadContext,
  defineIsland,
  definePlugin,
  HoneypotField,
  type PluginContext,
  pluginForm,
} from "@coreleaf/plugin-kit";
import { type ComponentChild, h } from "preact";
import { z } from "zod";
import { COUNTER_ISLAND, type CounterProps, CounterView, MESSAGE_MAX } from "./counter.ts";
import { type GuestbookStrings, stringsFor } from "./strings.ts";
import { uuidv7 } from "./uuid.ts";

export const EDITIONS = ["1.0.0", "1.1.0"] as const;
export type Edition = (typeof EDITIONS)[number];

export const PACKAGE = "@coreleaf/fixture-guestbook";
// #region names
/** Where its form is sent (ADR 0040). */
export const SIGN_PATH = `/api/forms/${PACKAGE}/sign`;
/** The fragment a plain form comes back to: the block shows its thanks with `:target`. */
export const SIGNED = "guestbook-signed";
/** The cache tag of every page that shows signatures (ADR 0028). */
export const SIGNATURES_TAG = "signatures";
/**
 * Signatures a visitor may send from one address in a minute: a public form's
 * real value (ADR 0040), which a plugin copied from this one may keep. The
 * exit test signs from one address a few times, retries included, within it.
 */
export const RATE_LIMIT = { max: 10, windowMs: 60_000 } as const;
// #endregion names

export interface Signature {
  readonly id: string;
  readonly name: string;
  readonly message: string;
  readonly from: string | null;
}

interface BookData {
  readonly heading: string;
  readonly greeting: string;
  readonly signatures: readonly Signature[];
  readonly locale: string;
}

// #region island
const Counter = defineIsland({
  name: COUNTER_ISLAND,
  props: z.object({
    id: z.string().max(100),
    label: z.string().max(200),
    left: z.string().max(200),
  }) satisfies z.ZodType<CounterProps>,
  component: CounterView,
});
// #endregion island

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : null;

/** A stored row as a signature; `null` when it does not read as one. */
export function signatureOf(row: Readonly<Record<string, unknown>>): Signature | null {
  const { id, name, message, from_place: from } = row;
  if (typeof id !== "string" || typeof name !== "string" || typeof message !== "string") {
    return null;
  }
  return { id, name, message, from: typeof from === "string" ? from : null };
}

// #region fields
export function fieldsOf(edition: Edition) {
  return z.strictObject({
    name: z.string().trim().min(1).max(80),
    message: z.string().trim().min(1).max(MESSAGE_MAX),
    ...(edition === "1.1.0" && { from: z.string().trim().max(80).optional() }),
  });
}
// #endregion fields

function BookView({ data, edition }: { data: BookData; edition: Edition }): ComponentChild {
  const strings: GuestbookStrings = stringsFor(data.locale);
  return h(
    "section",
    { class: "guestbook", "data-edition": edition },
    h("h2", null, data.heading),
    h("p", { class: "guestbook-greeting" }, data.greeting),
    data.signatures.length === 0
      ? h("p", { class: "guestbook-empty" }, strings.empty)
      : h(
          "ol",
          { class: "guestbook-signatures" },
          ...data.signatures.map((signature) =>
            h(
              "li",
              { key: signature.id },
              h("strong", null, signature.name),
              signature.from === null ? null : ` (${signature.from})`,
              ": ",
              signature.message,
            ),
          ),
        ),
    h(
      "form",
      { class: "guestbook-form", method: "post", action: SIGN_PATH },
      h(
        "p",
        { id: SIGNED, class: "guestbook-signed", role: "status", tabIndex: -1 },
        strings.signed,
      ),
      h(
        "div",
        { class: "guestbook-field" },
        h("label", { for: "guestbook-name" }, strings.name),
        h("input", {
          id: "guestbook-name",
          name: "name",
          type: "text",
          required: true,
          maxLength: 80,
          autocomplete: "name",
        }),
      ),
      edition === "1.1.0"
        ? h(
            "div",
            { class: "guestbook-field" },
            h("label", { for: "guestbook-from" }, strings.from),
            h("input", { id: "guestbook-from", name: "from", type: "text", maxLength: 80 }),
          )
        : null,
      Counter({ id: "guestbook-message", label: strings.message, left: strings.left }),
      HoneypotField(),
      h("button", { type: "submit" }, strings.sign),
    ),
    h("p", { class: "guestbook-edition" }, strings.edition.replace("{edition}", edition)),
  );
}

const isBookData = (data: unknown): data is BookData =>
  typeof data === "object" && data !== null && "signatures" in data && "heading" in data;

/** The plugin's module for one edition: what `dist/<edition>/index.js` exports. */
export function guestbook(edition: Edition) {
  return definePlugin({
    // #region block
    blocks: {
      book: {
        async load(attrs, ctx: BlockLoadContext): Promise<BookData> {
          const { settings, tables } = ctx.context;
          ctx.tag(SIGNATURES_TAG);
          const shown = settings.get("shown");
          const rows = await tables.select(
            "signatures",
            {},
            {
              order: { columns: ["id"], direction: "desc" },
              limit: typeof shown === "number" ? shown : 10,
            },
          );
          return {
            heading: text(attrs["heading"]) ?? "Guestbook",
            greeting: text(settings.get("greeting")) ?? "",
            signatures: rows.flatMap((row) => signatureOf(row) ?? []),
            locale: ctx.site.locale,
          };
        },
        render: ({ data }): ComponentChild =>
          isBookData(data) ? BookView({ data, edition }) : null,
        fallback: () => null,
      },
    },
    // #endregion block

    // #region form
    forms: [
      pluginForm({
        name: "sign",
        summary: "A signature of the guestbook",
        fields: fieldsOf(edition),
        labels: { name: "Name", message: "Message", from: "From" },
        rateLimit: RATE_LIMIT,
        async handler({ fields }, context: PluginContext) {
          const values = fields as { name: string; message: string; from?: string };
          await context.tables.insert("signatures", {
            id: uuidv7(),
            name: values.name,
            message: values.message,
            at: new Date().toISOString(),
            ...(edition === "1.1.0" && { from_place: text(values.from) }),
          });
          // The pages that show signatures leave the cache: the next visit sees this one.
          context.pages.invalidate(SIGNATURES_TAG);
          return { body: { signed: true }, fragment: SIGNED };
        },
      }),
    ],
    // #endregion form

    // Edition 1.1.0 asks for a new permission, `jobs`, for a job that does nothing:
    // the update waits for its approval (ADR 0044).
    // #region jobs
    ...(edition === "1.1.0" && {
      jobs: {
        tidy: {
          run() {},
        },
      },
    }),
    // #endregion jobs
  });
}
