import { readdirSync, readFileSync } from "node:fs";
import type { BlockLoadContext, PluginContext, PluginRow } from "@coreleaf/plugin-kit";
import { renderToString } from "preact-render-to-string";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MESSAGE_MAX } from "./counter.ts";
import {
  type Edition,
  fieldsOf,
  guestbook,
  RATE_LIMIT,
  SIGN_PATH,
  SIGNATURES_TAG,
  SIGNED,
} from "./plugin.ts";
import { ALL_STRINGS } from "./strings.ts";

/** The parts of a plugin context the guestbook uses: its table, its settings, the page cache. */
function fake(settings: Record<string, unknown> = {}) {
  const rows: PluginRow[] = [];
  const invalidated: string[] = [];
  const context = {
    settings: { get: (name: string) => settings[name] ?? null },
    pages: { invalidate: (...tags: string[]) => void invalidated.push(...tags) },
    tables: {
      async insert(_table: string, row: PluginRow) {
        rows.push({ ...row });
      },
      async select(
        _table: string,
        _where: PluginRow,
        options: { order?: { direction?: string }; limit?: number } = {},
      ) {
        const sorted = [...rows].sort((a, b) => String(a["id"]).localeCompare(String(b["id"])));
        if (options.order?.direction === "desc") sorted.reverse();
        return sorted.slice(0, options.limit ?? 100);
      },
    },
  } as unknown as PluginContext;
  return { context, rows, invalidated };
}

function loadContext(context: PluginContext, locale = "en") {
  const tags: string[] = [];
  const ctx = {
    context,
    site: { locale },
    tag: (...more: string[]) => void tags.push(...more),
  } as unknown as BlockLoadContext;
  return { ctx, tags };
}

async function rendered(edition: Edition, context: PluginContext, locale = "en") {
  const plugin = guestbook(edition);
  const book = plugin.blocks?.["book"];
  const { ctx, tags } = loadContext(context, locale);
  const data = await book?.load?.({ heading: "Sign here" }, ctx);
  const html = renderToString(book?.render({ node: {}, data } as never) as never);
  return { html, tags };
}

async function sign(edition: Edition, context: PluginContext, fields: Record<string, string>) {
  const form = guestbook(edition).forms?.[0];
  const parsed = fieldsOf(edition).parse(fields);
  return form?.handler({ fields: parsed } as never, context);
}

afterEach(() => {
  vi.useRealTimers();
});

describe("the guestbook's block", () => {
  it("shows the greeting, the latest signatures first, and its edition, tagged for the cache", async () => {
    const { context } = fake({ greeting: "Hello, visitor.", shown: 2 });
    // A millisecond apart: ids made in the same one have no order between them.
    vi.useFakeTimers({ toFake: ["Date"] });
    for (const [index, name] of ["Ana", "Bo", "Cy"].entries()) {
      vi.setSystemTime(Date.UTC(2026, 11, 20, 12, 0, 0, index));
      await sign("1.0.0", context, { name, message: "Hi" });
    }
    const { html, tags } = await rendered("1.0.0", context);
    expect(tags).toEqual([SIGNATURES_TAG]);
    expect(html).toContain("<h2>Sign here</h2>");
    expect(html).toContain("Hello, visitor.");
    // Two shown, newest first.
    expect(html.match(/<li>/g)).toHaveLength(2);
    expect(html.indexOf("Cy")).toBeLessThan(html.indexOf("Bo"));
    expect(html).not.toContain("Ana");
    expect(html).toContain('data-edition="1.0.0"');
    expect(html).toContain("Guestbook 1.0.0");
  });

  it("shows what visitors wrote as text, never as markup", async () => {
    const { context } = fake();
    await sign("1.0.0", context, {
      name: "<img src=x onerror=alert(1)>",
      message: "<script>alert(1)</script>",
    });
    const { html } = await rendered("1.0.0", context);
    expect(html).toContain("&lt;img src=x onerror=alert(1)>");
    expect(html).toContain("&lt;script>alert(1)&lt;/script>");
    expect(html).not.toMatch(/<script>|<img /);
  });

  it("draws its form plain, with the core's honeypot and the counter's island", async () => {
    const { html } = await rendered("1.0.0", fake().context);
    expect(html).toContain(`action="${SIGN_PATH}"`);
    expect(html).toContain(`id="${SIGNED}"`);
    expect(html).toContain('name="cms_website"');
    expect(html).toContain(`maxlength="${MESSAGE_MAX}"`);
    expect(html).toContain("500 characters left");
    expect(html).toContain("guestbook-counter");
    expect(html).not.toContain('name="from"');
    expect(html).not.toMatch(/ style=/);
  });

  it("asks where the visitor writes from in 1.1.0, and shows it", async () => {
    const { context } = fake();
    await sign("1.1.0", context, { name: "Ana", message: "Hi", from: "Lima" });
    const { html } = await rendered("1.1.0", context, "es-PE");
    expect(html).toContain('name="from"');
    expect(html).toContain("<strong>Ana</strong> (Lima): Hi");
    expect(html).toContain("Libro de visitas 1.1.0");
    expect(html).toContain("Quedan 500 caracteres");
  });
});

describe("the guestbook's form", () => {
  it("stores a signature, drops the pages that show signatures, and answers with its fragment", async () => {
    const { context, rows, invalidated } = fake();
    const answer = await sign("1.0.0", context, { name: " Ana ", message: "Hi" });
    expect(answer).toEqual({ body: { signed: true }, fragment: SIGNED });
    expect(rows).toEqual([
      { id: expect.any(String), name: "Ana", message: "Hi", at: expect.any(String) },
    ]);
    expect(invalidated).toEqual([SIGNATURES_TAG]);
  });

  it("checks the fields of its edition, and allows more than the core's default rate", () => {
    expect(fieldsOf("1.0.0").safeParse({ name: "", message: "Hi" }).success).toBe(false);
    expect(fieldsOf("1.0.0").safeParse({ name: "A", message: "x".repeat(501) }).success).toBe(
      false,
    );
    expect(fieldsOf("1.0.0").safeParse({ name: "A", message: "Hi", from: "Lima" }).success).toBe(
      false,
    );
    expect(fieldsOf("1.1.0").safeParse({ name: "A", message: "Hi", from: "Lima" }).success).toBe(
      true,
    );
    expect(guestbook("1.0.0").forms?.[0]?.rateLimit).toEqual(RATE_LIMIT);
    expect(RATE_LIMIT.max).toBeGreaterThan(5);
  });

  it("has a job only in 1.1.0, the edition that asks for jobs", () => {
    expect(guestbook("1.0.0").jobs).toBeUndefined();
    expect(Object.keys(guestbook("1.1.0").jobs ?? {})).toEqual(["tidy"]);
  });
});

describe("the guestbook's source", () => {
  it("has the same words in every language", () => {
    const keys = Object.keys(ALL_STRINGS["en"] ?? {}).sort();
    for (const [language, strings] of Object.entries(ALL_STRINGS)) {
      expect(Object.keys(strings).sort(), language).toEqual(keys);
    }
  });

  it("never writes raw HTML", () => {
    const folder = new URL("./", import.meta.url);
    const files = readdirSync(folder, { recursive: true, encoding: "utf8" }).filter(
      (file) => file.endsWith(".ts") && !file.endsWith(".test.ts"),
    );
    expect(files.length).toBeGreaterThan(4);
    for (const file of files) {
      expect(readFileSync(new URL(file, folder), "utf8"), file).not.toMatch(
        /dangerouslySetInnerHTML|innerHTML/,
      );
    }
  });
});
