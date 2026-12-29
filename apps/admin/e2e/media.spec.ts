import { expect, test } from "@playwright/test";
import { sessionFile } from "./site.ts";

/**
 * The media library (phase 2, task 7): upload from the screen, filter, change
 * the alternative text, and a deletion refused while a post uses the file,
 * naming the post.
 */

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

test.describe("media library", () => {
  test.use({ storageState: sessionFile("admin") });

  test("upload, filter, describe, and a deletion refused while in use", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const run = Date.now().toString(36);
    const image = `faro-${run}.png`;
    const document = `menu-${run}.pdf`;

    await page.goto("/admin/media");
    await expect(page.getByRole("heading", { name: "Media", level: 1 })).toBeVisible();

    await page.getByLabel("Upload files").setInputFiles([
      { name: image, mimeType: "image/png", buffer: PNG },
      { name: document, mimeType: "application/pdf", buffer: PDF },
    ]);
    const uploads = page.getByRole("list", { name: "Uploads" });
    await expect(uploads.getByRole("listitem", { name: image })).toContainText("Uploaded");
    await expect(uploads.getByRole("listitem", { name: document })).toContainText("Uploaded");
    await expect(page.getByRole("button", { name: `Details of ${image}` })).toBeVisible();
    await expect(page.getByRole("button", { name: `Details of ${document}` })).toBeVisible();

    // The name filter ignores case; the type filter keeps PDFs only.
    await page.getByLabel("Search by name").fill(`FARO-${run}`);
    await expect(page.getByRole("button", { name: /^Details of / })).toHaveCount(1);
    await page.getByLabel("Search by name").fill(run);
    await page.getByLabel("Type").selectOption({ label: "PDF documents" });
    await expect(page.getByRole("button", { name: /^Details of / })).toHaveCount(1);
    await expect(page.getByRole("button", { name: `Details of ${document}` })).toBeVisible();
    await page.getByLabel("Type").selectOption({ label: "All types" });
    await expect(page.getByRole("button", { name: /^Details of / })).toHaveCount(2);

    // The alternative text.
    await page.getByRole("button", { name: `Details of ${image}` }).click();
    const details = page.getByRole("dialog", { name: image });
    await expect(details.getByText("1 × 1 px")).toBeVisible();
    await details.getByLabel("Alternative text").fill("A lighthouse at dusk");
    await details.getByRole("button", { name: "Save text" }).click();
    await expect(details.getByRole("status")).toHaveText("Saved.");

    // A post uses the image: deleting it is refused and names the post.
    const media = await page.request.get(`/api/media?q=${image}`);
    const id = ((await media.json()) as { items: { id: string }[] }).items[0]?.id;
    const origin = new URL(page.url()).origin;
    const post = await page.request.post("/api/collections/posts/entries", {
      headers: { origin },
      data: {
        values: {
          title: `Lighthouse ${run}`,
          body: {
            type: "doc",
            version: 1,
            content: [{ type: "image", attrs: { media: id, alt: "A lighthouse" }, content: [] }],
          },
        },
      },
    });
    expect(post.status()).toBe(201);

    await details.getByRole("button", { name: "Delete" }).click();
    const confirm = page.getByRole("dialog", { name: `Delete ${image}?` });
    await confirm.getByRole("button", { name: "Delete" }).click();
    await expect(confirm.getByText("It cannot be deleted while it is in use:")).toBeVisible();
    await expect(confirm.getByRole("link", { name: `Lighthouse ${run}` })).toBeVisible();
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await details.press("Escape");

    // A file nothing uses is deleted.
    await page.getByRole("button", { name: `Details of ${document}` }).click();
    const pdf = page.getByRole("dialog", { name: document });
    await pdf.getByRole("button", { name: "Delete" }).click();
    await page
      .getByRole("dialog", { name: `Delete ${document}?` })
      .getByRole("button", { name: "Delete" })
      .click();
    await expect(page.getByRole("button", { name: `Details of ${document}` })).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("an image uploaded from the picker of a field can be chosen there", async ({ page }) => {
    const name = `portada-${Date.now().toString(36)}.png`;
    await page.goto("/admin/content/posts/new");
    await page.getByRole("button", { name: "Choose image" }).click();
    const picker = page.getByRole("dialog", { name: "Choose an image" });
    await picker.getByLabel("Upload an image").setInputFiles({
      name,
      mimeType: "image/png",
      buffer: PNG,
    });
    await expect(picker.getByRole("listitem", { name })).toContainText("Uploaded");
    await picker.getByRole("button", { name }).click();
    await expect(picker).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Change image" })).toBeVisible();
  });

  test("the media settings show the storage, fixed in the config file", async ({ page }) => {
    await page.goto("/admin/settings/media");
    const storage = page.getByRole("region", { name: "Storage" });
    await expect(storage).toContainText("Storage: local");
    await expect(storage).toContainText("cannot be changed here");
  });
});
