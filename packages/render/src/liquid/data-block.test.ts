import { describe, expect, it } from "vitest";
import { readDataBlock } from "./data-block.ts";

describe("A template's data block", () => {
  it("is optional", () => {
    expect(readDataBlock("<h1>{{ page.title }}</h1>")).toEqual({ value: null, problems: [] });
  });

  it("reads strict JSON first in the file, after whitespace and comments", () => {
    const block = readDataBlock(
      '\n{% # the latest posts %}\n{% comment %}six{% endcomment %}\n{%- data -%}\n{ "posts": { "entries": "posts", "limit": 6 } }\n{%- enddata -%}\n<ul></ul>',
    );
    expect(block).toEqual({ value: { posts: { entries: "posts", limit: 6 } }, problems: [] });
  });

  it.each([
    ["anywhere but first", "<h1>x</h1>\n{% data %}{}{% enddata %}", "goes first", 2],
    ["twice", "{% data %}{}{% enddata %}\n{% data %}{}{% enddata %}", "one data block at most", 2],
    ["not closed", '{% data %}{ "a": {} }', "no {% enddata %}", 1],
    ["not JSON", "{% data %}\n{ posts: 1 }{% enddata %}", "not JSON", 1],
    ["YAML", "{% data %}\nposts:\n  entries: posts\n{% enddata %}", "not JSON", 1],
    ["not an object", '{% data %}["posts"]{% enddata %}', "is a JSON object", 1],
  ])("is an error %s", (_, source, message, line) => {
    const block = readDataBlock(source);
    expect(block.value).toBeNull();
    expect(block.problems[0]).toMatchObject({ line });
    expect(block.problems[0]?.message).toContain(message);
  });
});
