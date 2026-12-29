import { h } from "preact";
import { describe, expect, it } from "vitest";
import { renderCorePage, renderDocument } from "./document.ts";
import {
  createRenderErrorLog,
  MAX_RENDER_ERROR_LENGTH,
  MAX_RENDER_ERRORS,
} from "./render-errors.ts";

describe("renderDocument", () => {
  it("puts the charset first, a viewport, the language and the stylesheets", () => {
    const html = renderDocument({
      lang: "es-MX",
      title: "Café <Bar>",
      stylesheets: ["/assets/site/tokens.abc.css", "/assets/theme/base/1/style.css"],
      body: h("p", null, "Hola"),
    });
    expect(html).toBe(
      '<!DOCTYPE html><html lang="es-MX"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/><title>Café &lt;Bar></title><link rel="stylesheet" href="/assets/site/tokens.abc.css"/><link rel="stylesheet" href="/assets/theme/base/1/style.css"/></head><body><p>Hola</p></body></html>',
    );
    expect(html).not.toMatch(/<script|<style|style=/);
  });

  it("says noindex when search engines are discouraged", () => {
    const html = renderDocument({ lang: "en", title: "T", noindex: true, body: null });
    expect(html).toContain('<meta name="robots" content="noindex"/>');
  });

  it("renders the core's pages as text", () => {
    const html = renderCorePage({ lang: "en", title: "Error", message: "<b>x</b>" });
    expect(html).toContain("<p>&lt;b>x&lt;/b></p>");
  });
});

describe("createRenderErrorLog", () => {
  it("keeps the last errors, newest first, as one trimmed line without the stack", () => {
    const log = createRenderErrorLog();
    const at = new Date("2026-12-07T10:00:00.000Z");
    log.record({
      path: "/a",
      template: "single",
      error: new Error(`${"x".repeat(400)}\nline 2`),
      at,
    });
    const [first] = log.entries();
    expect(first?.message).toHaveLength(MAX_RENDER_ERROR_LENGTH);
    expect(first?.message.endsWith("…")).toBe(true);
    expect(first?.message).not.toContain("line 2");
    for (let i = 0; i < MAX_RENDER_ERRORS + 5; i++) {
      log.record({ path: `/p${i}`, template: "index", error: "boom", at });
    }
    expect(log.entries()).toHaveLength(MAX_RENDER_ERRORS);
    expect(log.entries()[0]?.path).toBe(`/p${MAX_RENDER_ERRORS + 4}`);
  });
});
