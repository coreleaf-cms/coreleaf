import { describe, expect, it } from "vitest";
import { z } from "zod";
import { DefinitionError } from "./define.ts";
import { definePlugin, download, EMPTY, json, pluginRoute } from "./index.ts";

const note = pluginRoute({
  method: "POST",
  path: "/notes/:id",
  summary: "Adds to a note",
  access: { capability: "content:edit" },
  params: z.object({ id: z.uuid() }),
  body: z.object({ text: z.string() }),
  response: json(z.object({ id: z.string(), length: z.number() })),
  // The handler gets its schemas' types.
  handler: ({ params, body }) => ({ id: params.id, length: body.text.length }),
});

describe("a plugin's routes (ADR 0038)", () => {
  it("takes routes whose handlers keep their schemas' types", () => {
    const plugin = definePlugin({
      routes: [
        note,
        pluginRoute({
          method: "GET",
          path: "/health",
          summary: "Says it runs",
          access: "public",
          response: EMPTY,
          handler: () => undefined,
        }),
      ],
    });
    expect(plugin.routes).toHaveLength(2);
    expect(Object.isFrozen(note)).toBe(true);
  });

  it.each([
    ["a path without a leading slash", { path: "notes" }],
    ["a trailing slash", { path: "/notes/" }],
    ["the webhooks prefix", { path: "/webhooks/stripe" }],
    ["an uppercase segment", { path: "/Notes" }],
    ["a body on GET", { method: "GET", path: "/notes/:id" }],
    ["a param without a params schema", { params: undefined }],
    ["a param named twice", { path: "/notes/:id/:id" }],
    ["an unknown access", { access: "admin" }],
    ["a capability that is not one", { access: { capability: "Edit" } }],
    ["a response that is not a schema", { response: { kind: "json", status: 200, schema: {} } }],
    ["an unknown option", { cache: true }],
  ])("refuses %s", (_name, change) => {
    expect(() => definePlugin({ routes: [{ ...note, ...change } as never] })).toThrow(
      DefinitionError,
    );
  });

  it("refuses a method and path defined twice, whatever their params are called", () => {
    const twin = { ...note, path: "/notes/:slug", params: z.object({ slug: z.string() }) };
    expect(() => definePlugin({ routes: [note, twin as never] })).toThrow(/defined twice/);
  });

  it("answers a file to download with GET, of a type it lists, its handler giving a name and text", () => {
    const rows = pluginRoute({
      method: "GET",
      path: "/submissions/export",
      summary: "The submissions, as CSV",
      access: { capability: "content:edit" },
      response: download("text/csv", "The submissions, as CSV"),
      // The handler gives a name and the text in batches.
      handler: () => ({
        name: "Contact",
        body: (async function* () {
          yield "id\r\n";
        })(),
      }),
    });
    expect(definePlugin({ routes: [rows] }).routes).toHaveLength(1);
    expect(() => definePlugin({ routes: [{ ...rows, method: "POST" } as never] })).toThrow(
      /A file is downloaded with GET/,
    );
    expect(() =>
      definePlugin({
        routes: [
          { ...rows, response: { kind: "download", type: "text/html", description: "x" } } as never,
        ],
      }),
    ).toThrow(DefinitionError);
  });
});
