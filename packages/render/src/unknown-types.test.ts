import type { ContentDocument } from "@coreleaf/schema";
import { describe, expect, it } from "vitest";
import { renderToHtml } from "./html.ts";
import { renderRichText } from "./rich-text.ts";
import { createUnknownTypeLog, MAX_UNKNOWN_TYPES } from "./unknown-types.ts";

const page: ContentDocument = {
  type: "doc",
  version: 1,
  content: [
    { type: "contact-forms/form", attrs: { form: "contact" } },
    {
      type: "paragraph",
      content: [{ type: "text", text: "marked", marks: [{ type: "highlight" }, { type: "bold" }] }],
    },
  ],
};

describe("createUnknownTypeLog", () => {
  it("counts each type with its last path, and keeps the text of an unknown mark", () => {
    const log = createUnknownTypeLog();
    const render = (path: string) =>
      renderToHtml(renderRichText(page, { media: () => undefined, onUnknown: log.forPath(path) }));
    expect(render("/contact")).toBe("<p><strong>marked</strong></p>");
    render("/contact");
    render("/about");
    expect(log.entries()).toEqual([
      { kind: "node", type: "contact-forms/form", count: 3, lastPath: "/about" },
      { kind: "mark", type: "highlight", count: 3, lastPath: "/about" },
    ]);
  });

  it("keeps a bounded number of types", () => {
    const log = createUnknownTypeLog();
    const report = log.forPath("/");
    for (let i = 0; i < MAX_UNKNOWN_TYPES + 10; i++) report("node", `plugin/block-${i}`);
    report("node", "plugin/block-0");
    expect(log.entries()).toHaveLength(MAX_UNKNOWN_TYPES);
    expect(log.entries()[0]).toEqual({
      kind: "node",
      type: "plugin/block-0",
      count: 2,
      lastPath: "/",
    });
  });
});
