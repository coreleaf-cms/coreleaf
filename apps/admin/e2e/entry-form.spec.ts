import { expect, type Page, test } from "@playwright/test";
import { sessionFile } from "./site.ts";

/**
 * The entry form (phase 2, task 6b): the fields in a main column with the
 * title first, and a side column with the status and actions, the URL, the
 * author, the parent, the terms and the fields marked for the side.
 */

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

test.use({ storageState: sessionFile("admin") });

async function call<T>(page: Page, method: string, path: string, data?: unknown): Promise<T> {
  const origin = new URL(page.url()).origin;
  const response = await page.request.fetch(path, {
    method,
    headers: { origin },
    ...(data !== undefined && { data }),
  });
  if (!response.ok())
    throw new Error(`${method} ${path}: ${response.status()} ${await response.text()}`);
  return (await response.json()) as T;
}

const side = (page: Page) => page.getByRole("complementary", { name: "Publishing" });

test("a post: the title first, and the side column with its URL, image and terms", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const run = Date.now().toString(36);
  await page.goto("/admin/");
  const origin = new URL(page.url()).origin;
  const tag = await call<{ id: string }>(page, "POST", "/api/taxonomies/tags/terms", {
    name: `Panadería ${run}`,
  });
  const image = await page.request.post(`/api/media?filename=cover-${run}.png`, {
    headers: { origin, "content-type": "image/png" },
    data: PNG,
  });
  expect(image.status()).toBe(201);
  const media = ((await image.json()) as { id: string }).id;

  await page.goto("/admin/content/posts/new");
  // The main column starts with the title; the excerpt is a text area.
  await expect(page.locator("form [data-field]").first()).toHaveAttribute(
    "data-field",
    "values.title",
  );
  await expect(page.getByLabel(/^Excerpt/)).toHaveJSProperty("tagName", "TEXTAREA");
  const title = page.getByLabel(/^Title/);
  // Two columns on a wide screen: the side column is to the right of the title.
  const titleBox = await title.boundingBox();
  const sideBox = await side(page).boundingBox();
  expect(sideBox?.x).toBeGreaterThan((titleBox?.x ?? 0) + (titleBox?.width ?? 0) - 1);

  // The URL follows the title until the entry is saved.
  await title.fill(`Pan de elote ${run}`);
  await expect(side(page)).toContainText(`Will be published at ${origin}/pan-de-elote-${run}`);
  await expect(side(page).getByRole("region", { name: "Author" })).toContainText(/\w/);

  // The featured image is a thumbnail, chosen in a dialog.
  await side(page).getByRole("button", { name: "Choose image" }).click();
  const dialog = page.getByRole("dialog", { name: "Choose an image" });
  await dialog.getByRole("button", { name: `cover-${run}.png` }).click();
  await expect(dialog).toHaveCount(0);
  await expect(side(page).getByRole("img")).toBeVisible();
  await expect(side(page).getByRole("button", { name: "Change image" })).toBeVisible();

  // Existing terms only.
  await side(page)
    .getByLabel("Tags: Add")
    .selectOption({ label: `Panadería ${run}` });
  await expect(side(page).getByText(`Panadería ${run}`)).toBeVisible();

  // "Edit" opens the slug.
  await side(page).getByRole("button", { name: "Edit the slug" }).click();
  await side(page).getByLabel("Slug", { exact: true }).fill(`elote-${run}`);
  await expect(side(page)).toContainText(`Will be published at ${origin}/elote-${run}`);

  await page.getByRole("main").getByRole("button", { name: "Publish", exact: true }).click();
  // Created: the form moves to the entry's own address.
  // The entry's own address, not /new: it was saved.
  await expect(page).toHaveURL(/\/admin\/content\/posts\/(?!new$)[^/]+$/);
  await expect(side(page).getByRole("region", { name: "Status" })).toContainText("Published");
  // Published: the address is a link.
  await expect(side(page).getByRole("link", { name: `${origin}/elote-${run}` })).toBeVisible();
  const id = new URL(page.url()).pathname.split("/").at(-1) ?? "";
  const stored = await call<{
    terms: Record<string, string[]>;
    values: Record<string, unknown>;
    route: { path: string; live: boolean };
  }>(page, "GET", `/api/collections/posts/entries/${id}`);
  expect(stored.terms["tags"]).toEqual([tag.id]);
  expect(stored.values["featuredImage"]).toBe(media);
  expect(stored.route).toEqual({ path: `/elote-${run}`, live: true });

  // A narrow screen: one column, the side one after the fields.
  await page.setViewportSize({ width: 820, height: 900 });
  const narrowTitle = await page.getByLabel(/^Title/).boundingBox();
  const narrowSide = await side(page).boundingBox();
  expect(narrowSide?.y).toBeGreaterThan(narrowTitle?.y ?? 0);
  expect(Math.abs((narrowSide?.x ?? 0) - (narrowTitle?.x ?? 0))).toBeLessThan(2);
  expect(errors).toEqual([]);
});

test("a page: SEO closed while empty, and its parent in the side column", async ({ page }) => {
  const run = Date.now().toString(36);
  await page.goto("/admin/");
  const origin = new URL(page.url()).origin;
  const parent = await call<{ id: string; slug: string }>(
    page,
    "POST",
    "/api/collections/pages/entries",
    { values: { title: `Nosotros ${run}` }, status: "published" },
  );

  await page.goto("/admin/content/pages/new");
  const seo = page.locator("details", { has: page.locator("summary", { hasText: "SEO" }) });
  await expect(seo).not.toHaveAttribute("open");
  await expect(page.getByLabel(/^Description/)).toBeHidden();

  await page
    .getByLabel(/^Title/)
    .first()
    .fill("Equipo");
  await side(page)
    .getByRole("combobox", { name: "Parent" })
    .selectOption({ label: `Nosotros ${run}` });
  await expect(side(page)).toContainText(`Will be published at ${origin}/${parent.slug}/equipo`);

  await seo.locator("summary").click();
  await page.getByLabel(/^Description/).fill("Quiénes somos.");
  await page.getByRole("main").getByRole("button", { name: "Save draft", exact: true }).click();
  // The entry's own address, not /new: it was saved.
  await expect(page).toHaveURL(/\/admin\/content\/pages\/(?!new$)[^/]+$/);
  // The server's planned route, under the parent.
  await expect(side(page)).toContainText(
    new RegExp(`Will be published at ${origin}/${parent.slug}/equipo`),
  );
  await page.reload();
  // With values, the section starts open.
  await expect(seo).toHaveAttribute("open");
  await expect(side(page).getByRole("combobox", { name: "Parent" })).toHaveValue(parent.id);
});
