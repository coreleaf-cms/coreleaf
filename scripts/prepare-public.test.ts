import { describe, expect, it } from "vitest";
import { isPublic, KNOWN_TERM_TEXTS, linkFindings, textFindings } from "./prepare-public.ts";

// Samples of what the checks find, made at run time: written out, this file
// would be refused by the very checks it tests.
const at = (user: string, domain: string) => [user, domain].join("@");
const path = (...parts: string[]) => parts.join("/");
const PUBLIC_IP = ["51", "15", "0", "9"].join(".");

describe("prepare-public", () => {
  it("makes public only what the list allows", () => {
    expect(isPublic("packages/core/src/index.ts")).toBe(true);
    expect(isPublic("docs/adr/0001-monorepo.md")).toBe(true);
    expect(isPublic("README.md")).toBe(true);
    expect(isPublic("AGENTS.md")).toBe(true);
    expect(isPublic(".github/FUNDING.yml")).toBe(true);
    expect(isPublic("docs/progress.md")).toBe(false);
    expect(isPublic("docs/roadmap.md")).toBe(false);
    expect(isPublic("docs/phases/alpha.md")).toBe(false);
    expect(isPublic("docs/_source/technical-documentation.md")).toBe(false);
    expect(isPublic("CLAUDE.md")).toBe(false);
    expect(isPublic(".github/workflows/windows-probe.yml")).toBe(false);
    expect(isPublic(".github/workflows/from-npm.yml")).toBe(true);
    expect(isPublic(".github/workflows/docs.yml")).toBe(true);
    expect(isPublic("sites/dev/.env")).toBe(false);
    expect(isPublic(".public-terms")).toBe(false);
  });

  it("finds a forbidden term, whatever its case", () => {
    expect(textFindings("a.ts", "one\nA Client Name here", ["client name"])).toEqual([
      { file: "a.ts", line: 2, kind: "term", text: "client name" },
    ]);
  });

  it("finds a term with or without spaces, hyphens or underscores", () => {
    const text = ["ExampleCorp", "example corp", "Example-Corp", "example_corp", "examples"].join(
      "\n",
    );
    expect(textFindings("a.md", text, ["ExampleCorp"]).map((f) => f.line)).toEqual([1, 2, 3, 4]);
    expect(textFindings("a.md", "an example corp", ["example corp"])).toHaveLength(1);
  });

  it("never makes the forbidden terms public", () => {
    expect(isPublic(".public-terms")).toBe(false);
    expect(isPublic("scripts/.public-terms")).toBe(false);
  });

  it("finds emails outside the example domains", () => {
    const real = at("owner", "realmail.io");
    const text = `ana@example.com hi@site.test ${real} x@sub.example.org`;
    expect(textFindings("a.md", text, []).map((f) => f.text)).toEqual([real]);
  });

  it("finds local paths, except the fake ones of the samples", () => {
    const text = [
      path("", "Users", "someone", "project"),
      path("", "Volumes", "Disk", "x"),
      path("", "home", "dev", "site"),
      "C:\\Users\\dev\\site",
      "file:///C:/Users/Ana/AppData/clip.png",
    ].join("\n");
    expect(textFindings("a.md", text, []).map((f) => f.line)).toEqual([1, 2, 3, 4]);
  });

  it("finds public IPs, not those reserved for documentation or private networks", () => {
    const text = `203.0.113.7 10.0.0.1 192.168.1.1 127.0.0.1 8.8.8.8 ${PUBLIC_IP} version 1.2.3.4.5`;
    expect(textFindings("a.ts", text, []).map((f) => f.text)).toEqual([PUBLIC_IP]);
  });

  it("finds relative links to a file that is not public", () => {
    const tree = new Set(["README.md", "docs/adr/0001-monorepo.md", "docs/adr/README.md"]);
    const text =
      "[a](docs/adr/0001-monorepo.md) [b](docs/progress.md) [c](docs/adr/) [d](https://x.test/y) [e](#top)";
    expect(linkFindings("README.md", text, tree).map((f) => f.text)).toEqual(["docs/progress.md"]);
  });
});

describe("a forbidden term in a text made public on purpose", () => {
  // Built at run time, so this file does not hold the term itself.
  const [page = "", funding = ""] = KNOWN_TERM_TEXTS;
  const term = page.split("/").at(-1) ?? "";

  it("is allowed exactly as written", () => {
    expect(term).not.toBe("");
    expect(textFindings("README.md", `[buy me a coffee](${page}).`, [term])).toEqual([]);
    expect(textFindings(".github/FUNDING.yml", funding, [term])).toEqual([]);
  });

  it("is still found anywhere else, the same line included", () => {
    const elsewhere = [
      `https://example.com/${term}`,
      `${page} and ${term}`,
      `https://buymeacoffee.com/${term.toUpperCase()}-private`,
      `buy_me_a_coffee: ${term}2`,
    ];
    for (const text of elsewhere)
      expect(textFindings("a.md", text, [term]).map((f) => f.kind)).toEqual(["term"]);
  });
});
