import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { sessionFile } from "./site.ts";

/**
 * Pasting (phase 2, task 6): the clipboard HTML of Google Docs, Word and a web
 * page becomes a document of the base registry, which the server accepts.
 *
 * `*.captured.html` are real captures (Chrome); `*.sample-not-captured.html`
 * are written by hand, for what no capture holds yet (see clipboard/README.md).
 */

interface Node {
  type: string;
  attrs?: Record<string, unknown>;
  content?: Node[];
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  text?: string;
}

const clipboard = (name: string) =>
  readFileSync(join(import.meta.dirname, "clipboard", name), "utf8");

const body = (page: Page) => page.getByRole("textbox", { name: "Body" });

/** Pastes into the body, saves the draft and reads back the stored document. */
async function pasteAndSave(page: Page, html: string, images = 1): Promise<Node[]> {
  const policy: string[] = [];
  page.on("console", (message) => {
    if (/content security policy/i.test(message.text())) policy.push(message.text());
  });
  await page.goto("/admin/content/posts/new");
  await page.getByLabel(/^Title/).fill("Pasted");
  await body(page).click();
  await body(page).evaluate((target, html) => {
    const data = new DataTransfer();
    data.setData("text/html", html);
    data.setData("text/plain", "");
    target.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, html);
  if (images > 0) {
    await expect(
      page.getByText(
        images === 1
          ? "1 image was not pasted; upload it to the media library."
          : `${images} images were not pasted; upload them to the media library.`,
      ),
    ).toBeVisible();
  }
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page).toHaveURL(/\/admin\/content\/posts\/(?!new$)[^/]+$/);
  const id = page.url().split("/").at(-1) ?? "";
  const response = await page.request.get(`/api/collections/posts/entries/${id}`);
  expect(response.ok()).toBe(true);
  const entry = (await response.json()) as { values: { body: { content: Node[] } } };
  expect(policy).toEqual([]);
  return entry.values.body.content;
}

const textOf = (node: Node): string =>
  (node.text ?? "") + (node.content ?? []).map(textOf).join("");
const all = (nodes: readonly Node[]): Node[] =>
  nodes.flatMap((node) => [node, ...all(node.content ?? [])]);
/** The texts with a mark of that type, in order. */
const marked = (nodes: readonly Node[], type: string) =>
  all(nodes)
    .filter((node) => node.marks?.some((mark) => mark.type === type) === true)
    .map((node) => node.text);
const items = (list: Node | undefined) => (list?.content ?? []).map(textOf);

test.describe("paste", () => {
  test.use({ storageState: sessionFile("admin") });

  test("from Google Docs (captured): styles become marks, without empty lines in items", async ({
    page,
  }) => {
    const content = await pasteAndSave(page, clipboard("google-docs.captured.html"));
    expect(content.map((node) => node.type)).toEqual([
      "paragraph",
      "paragraph",
      "paragraph",
      "paragraph",
      "heading",
      "paragraph",
      "paragraph",
      "paragraph",
      "paragraph",
      "bulletList",
      "paragraph",
    ]);
    // The wrapper `<b style="font-weight:normal">` is not bold; `font-weight:700` is.
    expect(marked(content, "bold")).toEqual(["Panadería de Ana", "Ingredientes", "● ", "●", "●"]);
    expect(content[4]).toMatchObject({ attrs: { level: 2 } });
    expect(textOf(content[4] as Node)).toBe("Pan de muerto");
    expect(all(content).find((node) => node.text === "ana@example.com")?.marks).toEqual([
      { type: "link", attrs: { href: "mailto:ana@example.com" } },
    ]);
    // A break between blocks is an empty line: an empty paragraph, not a break in one.
    expect(content[5]).toEqual({ type: "paragraph" });
    expect(content[8]).toEqual({ type: "paragraph" });
    // Google Docs ends each item with two breaks: they are not kept.
    expect(items(content[9])).toEqual([
      "500 g de harina de trigo y 10 g de levadura seca.",
      "100 g de azúcar y una pizca de sal.",
      "3 huevos y 100 g de mantequilla a temperatura ambiente.",
      "Ralladura de naranja y una cucharada de agua de azahar.",
    ]);
    expect(all([content[9] as Node]).some((node) => node.type === "hardBreak")).toBe(false);
    expect(JSON.stringify(content)).not.toMatch(/font|color|docs-internal|data:image/);
  });

  test("from Word (sample, not captured): real lists, no Office markup", async ({ page }) => {
    const content = await pasteAndSave(page, clipboard("word.sample-not-captured.html"));
    expect(content.map((node) => node.type)).toEqual([
      "heading",
      "paragraph",
      "bulletList",
      "paragraph",
      "orderedList",
    ]);
    expect(content[0]).toMatchObject({ attrs: { level: 1 } });
    expect(textOf(content[0] as Node)).toBe("Spring menu");
    expect(marked(content, "bold")).toEqual(["new"]);
    expect(marked(content, "italic")).toEqual(["made today"]);
    expect(marked(content, "link")).toEqual(["our site"]);
    // The second level joins its list (nested levels are future work).
    expect(items(content[2])).toEqual(["Soup", "Salad", "Green salad", "Bread"]);
    expect(items(content[4])).toEqual(["Choose", "Pay"]);
    const text = content.map(textOf).join("|");
    expect(text).not.toMatch(/·|\b1\.|o:p|mso|Normal/);
  });

  test("from a web page (captured): nested marks kept, a video left out without a trace", async ({
    page,
  }) => {
    const content = await pasteAndSave(page, clipboard("web-page.captured.html"), 0);
    expect(content.map((node) => node.type)).toEqual([
      "paragraph",
      "paragraph",
      "paragraph",
      "paragraph",
      "paragraph",
      "paragraph",
    ]);
    // Italic inside bold keeps both marks.
    expect(all(content).find((node) => node.text === "El Bancal")?.marks).toEqual([
      { type: "bold" },
      { type: "italic" },
    ]);
    expect(all(content).find((node) => node.text === "Huerta Común")?.marks).toEqual([
      { type: "bold" },
      { type: "link", attrs: { href: "https://magazine.example.org/?s=Huerta+Comun" } },
    ]);
    expect(marked([content[2] as Node], "italic")).toHaveLength(1);
    // The paragraph that held only the YouTube player is gone, not left empty.
    expect(content.every((node) => (node.content ?? []).length > 0)).toBe(true);
    expect(textOf(content[4] as Node)).toBe("El banco ofrecerá estas variedades:");
    // A list typed as lines stays lines: nothing guesses it is a list.
    expect(content[5]?.content?.filter((node) => node.type === "hardBreak")).toHaveLength(9);
    expect(textOf(content[5] as Node)).toMatch(/^1\. ‘Variedad uno’2\. /);
    expect(JSON.stringify(content)).not.toMatch(/iframe|youtube|style/);
  });

  test("from a web page (written by hand): no scripts, no unsafe links", async ({ page }) => {
    const content = await pasteAndSave(page, clipboard("web-page.hand-written.html"));
    expect(content.map((node) => node.type)).toEqual([
      "heading",
      "paragraph",
      "paragraph",
      "blockquote",
      "paragraph",
      "codeBlock",
      "paragraph",
      "orderedList",
    ]);
    expect(all(content).find((node) => node.text === "main square")?.marks).toEqual([
      { type: "link", attrs: { href: "/plaza" } },
    ]);
    expect(marked(content, "bold")).toEqual(["north"]);
    expect(marked(content, "italic")).toEqual(["ten minutes"]);
    // `javascript:` links keep their text, never the link.
    expect(textOf(content[2] as Node)).toBe("Do not click this link, nor this one.");
    expect(marked([content[2] as Node], "link")).toEqual([]);
    expect(textOf(content[4] as Node)).toBe("The map");
    expect(content[5]).toEqual({
      type: "codeBlock",
      attrs: { language: "js" },
      content: [{ type: "text", text: 'const route = "north";' }],
    });
    // Inline code is not in the registry: its text stays, plain.
    expect(content[6]?.content?.map((node) => node.type)).toEqual(["text", "hardBreak", "text"]);
    expect(textOf(content[6] as Node)).toBe("Use npm start to run it.Second line.");
    expect(content[7]).toMatchObject({ type: "orderedList", attrs: { start: 3 } });
    expect(items(content[7])).toEqual(["Third", "Fourth"]);
    expect(JSON.stringify(content)).not.toMatch(/alert|Share|color|class/);
  });
});
