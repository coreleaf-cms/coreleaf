import { describe, expect, it } from "vitest";
import { DefinitionError } from "./define.ts";
import { definePlugin } from "./plugin.ts";

describe("definePlugin", () => {
  it("returns the definition as written", () => {
    const activate = () => {};
    const definition = definePlugin({ activate });
    expect(definition.activate).toBe(activate);
    expect(definePlugin({})).toEqual({});
    const render = () => null;
    expect(definePlugin({ blocks: { hero: { render } } }).blocks?.["hero"]?.render).toBe(render);
    // A load phase and a neutral fallback (ADR 0036).
    const load = async () => ({ text: "x" });
    const fallback = () => null;
    const loaded = definePlugin({ blocks: { note: { render, load, fallback } } }).blocks?.["note"];
    expect(loaded?.load).toBe(load);
    expect(loaded?.fallback).toBe(fallback);
  });

  it.each<[string, unknown]>([
    ["a misspelt hook", { activte: () => {} }],
    ["a hook that is not a function", { activate: "start" }],
    ["not an object", "plugin"],
    ["a block without a render", { blocks: { hero: {} } }],
    ["a block name that is not camelCase", { blocks: { "my-hero": { render: () => null } } }],
    ["a misspelt block key", { blocks: { hero: { rendr: () => null } } }],
    ["a load that is not a function", { blocks: { hero: { render: () => null, load: "query" } } }],
    [
      "a fallback that is not a function",
      { blocks: { hero: { render: () => null, fallback: "-" } } },
    ],
  ])("refuses %s", (_label, definition) => {
    expect(() => definePlugin(definition as never)).toThrow(DefinitionError);
  });
});
