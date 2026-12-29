import { Buffer } from "node:buffer";
import { expect, type Page, test } from "@playwright/test";
import { sessionFile } from "./site.ts";

/** The rich text editor (phase 2, task 6). */

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

/** Everything the console says about the Content-Security-Policy. */
function policyErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (/content security policy/i.test(message.text())) errors.push(message.text());
  });
  return errors;
}

const body = (page: Page) => page.getByRole("textbox", { name: "Body" });
const title = (page: Page) => page.getByLabel(/^Title/);

async function newPost(page: Page, name: string) {
  await page.goto("/admin/content/posts/new");
  await title(page).fill(name);
  await expect(body(page)).toBeVisible();
}

/** Uploads the 1×1 image and gives its id. */
async function upload(page: Page, filename: string): Promise<string> {
  await page.goto("/admin/");
  const response = await page.request.post(`/api/media?filename=${filename}`, {
    headers: { origin: new URL(page.url()).origin, "content-type": "image/png" },
    data: PNG,
  });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

/** The editor's toolbar, found by its label. */
const toolbar = (page: Page, label = "Formatting") => page.getByRole("toolbar", { name: label });

/** "Insert ▾" in the toolbar, then one of its items. */
async function insertFromToolbar(
  page: Page,
  item: string,
  labels = { toolbar: "Formatting", insert: "Insert" },
) {
  await toolbar(page, labels.toolbar).getByLabel(labels.insert, { exact: true }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

/** Opens the `/` menu on a new line and takes the first match. */
async function insert(page: Page, query: string) {
  await page.keyboard.press("Enter");
  await page.keyboard.type(`/${query}`);
  await expect(page.getByRole("listbox", { name: "Insert a block" })).toBeVisible();
  await page.keyboard.press("Enter");
}

test.describe
  .serial("editor", () => {
    test.use({ storageState: sessionFile("admin") });

    test.beforeEach(async ({ page }) => {
      // The player is the provider's: not part of what is tested, and offline in CI.
      for (const origin of ["https://www.youtube-nocookie.com", "https://player.vimeo.com"]) {
        await page.route(`${origin}/**`, (route) =>
          route.fulfill({ contentType: "text/html", body: "<p>player</p>" }),
        );
      }
    });

    test("writes blocks, an image and a video, with no policy error", async ({ page }) => {
      const errors = policyErrors(page);
      await upload(page, "dot.png");

      await newPost(page, "Written in the editor");
      await body(page).click();
      await page.keyboard.type("Plain and ");
      const bold = toolbar(page).getByLabel("Bold", { exact: true });
      await expect(bold).toHaveAttribute("aria-pressed", "false");
      await bold.click();
      await expect(bold).toHaveAttribute("aria-pressed", "true");
      await page.keyboard.type("strong");
      // The state follows the cursor: back in plain text, it is off.
      for (let i = 0; i < 8; i += 1) await page.keyboard.press("ArrowLeft");
      await expect(bold).toHaveAttribute("aria-pressed", "false");
      for (let i = 0; i < 8; i += 1) await page.keyboard.press("ArrowRight");
      await expect(bold).toHaveAttribute("aria-pressed", "true");

      // The menu is driven from the editor, which points at the highlighted option.
      await page.keyboard.press("Enter");
      await page.keyboard.type("/head");
      const menu = page.getByRole("listbox", { name: "Insert a block" });
      const option = menu.getByRole("option", { name: "Heading 3" });
      await page.keyboard.press("ArrowDown");
      await expect(option).toHaveAttribute("aria-selected", "true");
      await expect(body(page)).toHaveAttribute(
        "aria-activedescendant",
        (await option.getAttribute("id")) ?? "",
      );
      await page.keyboard.press("Enter");
      await expect(menu).toHaveCount(0);
      await page.keyboard.type("A heading");
      await expect(body(page).locator("h3")).toHaveText("A heading");

      await insert(page, "image");
      const picker = page.getByRole("dialog", { name: "Choose an image" });
      await picker.getByRole("button", { name: "dot.png" }).first().click();
      // Then described; left empty, it is still to describe (allowed in a draft).
      const describe = page.getByRole("dialog", { name: "Describe the image" });
      await describe.getByRole("button", { name: "Insert" }).click();
      await expect(body(page).locator("img")).toBeVisible();
      await expect(body(page).getByRole("button", { name: "No alternative text" })).toBeVisible();

      // Publishing asks for it: the error takes to the image and opens its dialog.
      await page.getByRole("button", { name: "Publish" }).click();
      await expect(page.getByText("Describe every image, or mark it as decorative.")).toBeVisible();
      await expect(describe).toBeVisible();
      await describe.getByLabel("Decorative image").check();
      await describe.getByRole("button", { name: "Apply" }).click();
      await expect(body(page).getByRole("button", { name: "No alternative text" })).toHaveCount(0);
      await expect(body(page).getByText("Decorative image")).toBeVisible();

      await insertFromToolbar(page, "Video");
      const dialog = page.getByRole("dialog", { name: "Video" });
      await dialog.getByLabel("Address").fill("https://evil.example/video");
      await dialog.getByRole("button", { name: "Insert" }).click();
      await expect(
        dialog.getByText("Only YouTube and Vimeo videos can be embedded."),
      ).toBeVisible();
      await dialog.getByLabel("Address").fill("https://youtu.be/aqz-KE-bpKQ");
      await dialog.getByRole("button", { name: "Insert" }).click();
      await expect(body(page).locator("iframe")).toHaveAttribute(
        "src",
        "https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ",
      );

      await page.getByRole("button", { name: "Publish" }).click();
      await expect(
        page.getByRole("region", { name: "Status" }).getByText("Published", { exact: true }),
      ).toBeVisible();
      await page.reload();
      await expect(body(page).locator("strong")).toHaveText("strong");
      await expect(body(page).locator("h3")).toHaveText("A heading");
      await expect(body(page).locator("iframe")).toHaveCount(1);
      await expect(body(page).getByText("Decorative image")).toBeVisible();

      // Selected, a block shows its actions; "Edit" opens the same dialog.
      await body(page).getByText("Decorative image").click();
      await body(page).getByLabel("Edit image", { exact: true }).click();
      await expect(describe.getByLabel("Decorative image")).toBeChecked();
      await describe.getByRole("button", { name: "Cancel" }).click();
      await body(page).locator("iframe").locator("xpath=..").locator("p").click();
      await body(page).getByLabel("Edit video", { exact: true }).click();
      await expect(page.getByRole("dialog", { name: "Video" }).getByLabel("Address")).toHaveValue(
        "https://www.youtube.com/watch?v=aqz-KE-bpKQ",
      );
      await page.keyboard.press("Escape");
      expect(errors).toEqual([]);
    });

    test("keeps the toolbar in one row, with a block type menu and ⌘K", async ({ page }) => {
      const errors = policyErrors(page);
      await newPost(page, "Toolbar");
      // An empty document has a hint, from an attribute (no inline style).
      const hint = body(page).locator(
        'p.is-empty[data-placeholder="Type, or press / to insert a block"]',
      );
      await expect(hint).toHaveCount(1);
      await body(page).click();
      await page.keyboard.type("Some text");
      await expect(hint).toHaveCount(0);

      const blockType = toolbar(page).getByLabel(/^Block type:/);
      await expect(blockType).toHaveAccessibleName("Block type: Normal text");
      await blockType.click();
      await page.getByRole("menuitemradio", { name: /^Heading 3/ }).click();
      await expect(body(page).locator("h3")).toHaveText("Some text");
      await expect(blockType).toHaveAccessibleName("Block type: Heading 3");
      // The focus is back in the text.
      await expect(body(page)).toBeFocused();
      await page.keyboard.type("!");
      await expect(body(page).locator("h3")).toHaveText("Some text!");

      // One tab stop: the arrows move along the toolbar.
      await blockType.focus();
      await page.keyboard.press("ArrowRight");
      await expect(toolbar(page).getByLabel("Bold", { exact: true })).toBeFocused();

      // Narrow (a rich text field in a narrow column): the quote, then the
      // lists, go to "More"; the rest stays.
      const one = toolbar(page);
      const height = (await one.boundingBox())?.height ?? 0;
      const editorBox = page.locator(".cms-editor");
      const narrow = (width: string) =>
        editorBox.evaluate((element, width) => {
          (element as HTMLElement).style.width = width;
        }, width);
      await narrow("340px");
      await expect(one.getByLabel("More", { exact: true })).toBeVisible();
      await expect(one.getByLabel("Quote", { exact: true })).toHaveCount(0);
      for (const label of ["Bold", "Italic", "Link", "Insert"]) {
        await expect(one.getByLabel(label, { exact: true })).toBeVisible();
      }
      expect((await one.boundingBox())?.height).toBe(height);
      await one.getByLabel("More", { exact: true }).click();
      await page.getByRole("menuitemcheckbox", { name: /^Quote/ }).click();
      await expect(body(page).locator("blockquote h3")).toHaveText("Some text!");
      await narrow("");
      await expect(one.getByLabel("Quote", { exact: true })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await expect(one.getByLabel("More", { exact: true })).toHaveCount(0);

      // ⌘K (Ctrl+K) in the editor opens the link dialog.
      await body(page).click();
      await page.keyboard.press("ControlOrMeta+k");
      await expect(page.getByRole("dialog", { name: "Link" })).toBeVisible();
      expect(errors).toEqual([]);
    });

    test("links only allowed addresses and guards unsaved changes", async ({ page }) => {
      await newPost(page, "Links");
      await body(page).click();
      await toolbar(page).getByLabel("Link", { exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Link" });
      await dialog.getByLabel("Address").fill("javascript:alert(1)");
      await dialog.getByRole("button", { name: "Apply" }).click();
      await expect(dialog.getByText("A link has an address that is not allowed.")).toBeVisible();
      await dialog.getByLabel("Address").fill("  https://example.com/a b ");
      await dialog.getByLabel("Address").press("Enter");
      await expect(body(page).locator("a")).toHaveAttribute("href", "https://example.com/a%20b");

      await page
        .getByRole("navigation", { name: "Main navigation" })
        .getByRole("link", { name: "Dashboard" })
        .click();
      const leave = page.getByRole("dialog", { name: /unsaved|leave/i });
      await expect(leave).toBeVisible();
    });

    test("never opens nor sends a document it does not know", async ({ page }) => {
      await newPost(page, "Imported");
      await page.getByRole("button", { name: "Save draft" }).click();
      await expect(page).toHaveURL(/\/admin\/content\/posts\/(?!new$)[^/]+$/);

      // As an import leaves it: the API would not accept it from the admin.
      await page.route("**/api/collections/posts/entries/*", async (route) => {
        if (route.request().method() !== "GET") return route.continue();
        const response = await route.fetch();
        const entry = (await response.json()) as { values: Record<string, unknown> };
        entry.values["body"] = {
          type: "doc",
          version: 1,
          content: [{ type: "shop/product", attrs: { sku: "1" } }],
        };
        return route.fulfill({ response, json: entry });
      });
      await page.reload();
      await expect(
        page.getByText("This content has parts this editor does not know"),
      ).toBeVisible();
      await expect(body(page)).toHaveCount(0);

      await title(page).fill("Imported, renamed");
      const sent = page.waitForRequest((request) => request.method() === "PATCH");
      await page.getByRole("button", { name: "Save draft" }).click();
      const values = ((await sent).postDataJSON() as { values: Record<string, unknown> }).values;
      expect(values["title"]).toBe("Imported, renamed");
      expect(Object.keys(values)).not.toContain("body");
    });

    test("opens a document with every base block, framing only the allowed players", async ({
      page,
    }) => {
      const errors = policyErrors(page);
      const media = await upload(page, "every.png");
      const text = (value: string, ...marks: object[]) => ({
        type: "text",
        text: value,
        ...(marks.length > 0 && { marks }),
      });
      const item = (value: string) => ({
        type: "listItem",
        content: [{ type: "paragraph", content: [text(value)] }],
      });
      const document = {
        type: "doc",
        version: 1,
        content: [
          { type: "heading", attrs: { level: 1 }, content: [text("Every block")] },
          {
            type: "paragraph",
            content: [
              text("bold", { type: "bold" }),
              text(" italic", { type: "italic" }),
              { type: "hardBreak" },
              text("link", { type: "link", attrs: { href: "/about" } }),
            ],
          },
          { type: "bulletList", content: [item("bullet")] },
          { type: "orderedList", attrs: { start: 3 }, content: [item("third")] },
          { type: "blockquote", content: [{ type: "paragraph", content: [text("quote")] }] },
          { type: "codeBlock", attrs: { language: "ts" }, content: [text("const a = 1;")] },
          { type: "horizontalRule" },
          { type: "image", attrs: { media, alt: "A dot" }, content: [text("Caption")] },
          // As an import may write it: `content: []` is the same as none.
          { type: "image", attrs: { media, alt: "" }, content: [] },
          { type: "embed", attrs: { url: "https://vimeo.com/76979871" } },
          { type: "embed", attrs: { url: "https://youtu.be/aqz-KE-bpKQ" } },
        ],
      };
      const created = await page.request.post("/api/collections/posts/entries", {
        headers: { origin: new URL(page.url()).origin },
        data: { values: { title: "Every block", body: document } },
      });
      expect(created.status()).toBe(201);
      const { id, values: before } = (await created.json()) as {
        id: string;
        values: { body: unknown };
      };

      const response = await page.goto(`/admin/content/posts/${id}`);
      const frames = /frame-src ([^;]*)/.exec(response?.headers()["content-security-policy"] ?? "");
      expect(frames?.[1]?.trim().split(/\s+/).sort()).toEqual([
        "https://player.vimeo.com",
        "https://www.youtube-nocookie.com",
      ]);

      const editor = body(page);
      await expect(editor.locator("h1")).toHaveText("Every block");
      await expect(editor.locator("strong")).toHaveText("bold");
      await expect(editor.locator("em")).toHaveText(" italic");
      await expect(editor.locator("br:not(.ProseMirror-trailingBreak)")).toHaveCount(1);
      await expect(editor.locator('a[href="/about"]')).toHaveText("link");
      await expect(editor.locator("ul li")).toHaveText("bullet");
      await expect(editor.locator('ol[start="3"] li')).toHaveText("third");
      await expect(editor.locator("blockquote")).toHaveText("quote");
      await expect(editor.locator("pre code")).toHaveText("const a = 1;");
      await expect(editor.locator("hr")).toHaveCount(1);
      await expect(editor.locator("img")).toHaveCount(2);
      await expect(editor.locator("[data-node-view-content]").first()).toHaveText("Caption");
      await expect(editor.locator("iframe")).toHaveCount(2);
      await expect(
        editor.locator('iframe[src^="https://player.vimeo.com/video/76979871"]'),
      ).toHaveCount(1);
      await expect(editor.locator("iframe").first()).toHaveAttribute("sandbox", /allow-scripts/);

      // Saved untouched, it is the same document.
      await page.getByRole("button", { name: "Save draft" }).click();
      await expect(page.getByRole("status")).toHaveText("Saved.");
      const stored = await page.request.get(`/api/collections/posts/entries/${id}`);
      const after = ((await stored.json()) as { values: { body: unknown } }).values;
      expect(after.body).toEqual(before.body);
      expect(errors).toEqual([]);
    });

    test.describe("in a Spanish browser", () => {
      test.use({ locale: "es-ES" });

      test("menus, dialogs and errors are translated", async ({ page }) => {
        await upload(page, "punto.png");
        await page.goto("/admin/content/posts/new");
        await page.getByLabel(/^Title/).fill("En español");
        await body(page).click();
        await page.keyboard.type("/tít");
        const menu = page.getByRole("listbox", { name: "Insertar un bloque" });
        await expect(menu.getByRole("option", { name: "Título 2" })).toBeVisible();
        await page.keyboard.press("Enter");
        await page.keyboard.type("Un título");
        await expect(body(page).locator("h2")).toHaveText("Un título");

        await insertFromToolbar(page, "Imagen", { toolbar: "Formato", insert: "Insertar" });
        const picker = page.getByRole("dialog", { name: "Elegir una imagen" });
        await picker.getByRole("button", { name: "punto.png" }).first().click();
        const describe = page.getByRole("dialog", { name: "Describe la imagen" });
        await describe.getByRole("button", { name: "Insertar" }).click();
        await page.getByRole("button", { name: "Publicar" }).click();
        await expect(
          page.getByText("Describe todas las imágenes o márcalas como decorativas."),
        ).toBeVisible();
        await describe.getByRole("button", { name: "Cancelar" }).click();
        // The reminder is a button that opens the dialog.
        await body(page).getByRole("button", { name: "Sin texto alternativo" }).click();
        await describe.getByLabel("Texto alternativo").fill("Un punto");
        await describe.getByRole("button", { name: "Aplicar" }).click();
        await expect(body(page).getByText("Texto alternativo: Un punto")).toBeVisible();
        await page.getByRole("button", { name: "Publicar" }).click();
        await expect(
          page.getByRole("region", { name: "Estado" }).getByText("Publicada", { exact: true }),
        ).toBeVisible();
      });
    });
  });
