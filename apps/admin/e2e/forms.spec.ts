import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { sessionFile } from "./site.ts";

/**
 * Generated forms (phase 2, task 4): a collection and a singleton created at
 * runtime, with every field type, edited with no code written for them.
 */

const zones = { slug: "zones", labels: { singular: "Zone", plural: "Zones" } };

const listings = {
  slug: "listings",
  labels: { singular: "Listing", plural: "Listings" },
  slugSource: "title",
  fields: [
    { name: "title", label: "Title", type: "text", required: true },
    { name: "body", label: "Body", type: "richText" },
    { name: "price", label: "Price", type: "number", decimals: 2, required: true },
    { name: "rooms", label: "Rooms", type: "number", integer: true },
    { name: "furnished", label: "Furnished", type: "boolean" },
    { name: "listed", label: "Listed on", type: "date", mode: "date" },
    { name: "openHouse", label: "Open house", type: "date", mode: "datetime" },
    {
      name: "kind",
      label: "Kind",
      type: "select",
      options: [
        { value: "sale", label: "Sale" },
        { value: "rent", label: "Rent" },
      ],
    },
    { name: "related", label: "Related listing", type: "relation", to: "listings" },
    { name: "cover", label: "Cover", type: "media" },
    { name: "zone", label: "Zone", type: "term", taxonomy: "zones" },
    {
      name: "spaces",
      label: "Space",
      type: "group",
      multiple: true,
      max: 3,
      fields: [{ name: "name", label: "Name", type: "text", required: true }],
    },
  ],
};

const contact = {
  slug: "contact",
  label: "Contact",
  fields: [{ name: "phone", label: "Phone", type: "text", required: true }],
};

const read = (object: unknown, key: string): unknown => (object as Record<string, unknown>)[key];

/** The admin API with the session of the signed-in page. */
function apiOf(page: Page): APIRequestContext {
  return page.request;
}

async function call(page: Page, method: "GET" | "POST", path: string, data?: unknown) {
  const origin = new URL(page.url()).origin;
  const response = await apiOf(page).fetch(path, {
    method,
    headers: { origin },
    ...(data !== undefined && { data }),
  });
  if (!response.ok())
    throw new Error(`${method} ${path}: ${response.status()} ${await response.text()}`);
  return response.json() as Promise<Record<string, unknown>>;
}

/** Creates a definition as the admin does: its dry run, then that plan (phase 2 task 9). */
async function define(page: Page, path: string, definition: unknown) {
  const planned = await call(page, "POST", `${path}?dryRun=true`, definition);
  await call(page, "POST", `${path}?expectedPlanHash=${String(planned["planHash"])}`, definition);
}

const field = (page: Page, label: string) => page.getByLabel(new RegExp(`^${label}`));
const errorUnder = (page: Page, path: string) =>
  page.locator(`[data-field="${path}"] .text-danger`);

test.describe
  .serial("generated forms", () => {
    test.use({ storageState: sessionFile("admin") });

    test.beforeAll(async ({ browser }) => {
      const page = await browser.newPage({ storageState: sessionFile("admin") });
      await page.goto("/admin/");
      await define(page, "/api/schema/taxonomies", zones);
      await call(page, "POST", "/api/taxonomies/zones/terms", { name: "Center" });
      await define(page, "/api/schema/collections", listings);
      await define(page, "/api/schema/singletons", contact);
      await page.close();
    });

    test("creates, saves and publishes an entry of a collection made at runtime", async ({
      page,
    }) => {
      await page.goto("/admin/");
      await page
        .getByRole("navigation", { name: "Main navigation" })
        .getByRole("link", { name: "Listings" })
        .click();
      await page.getByRole("link", { name: "New Listing" }).click();
      await expect(page.getByRole("heading", { name: "New Listing" })).toBeVisible();

      // Publishing checks the required fields first, in the browser.
      await page.getByRole("button", { name: "Publish" }).click();
      await expect(errorUnder(page, "values.title")).toHaveText("This field is required.");
      await expect(errorUnder(page, "values.price")).toHaveText("This field is required.");

      await field(page, "Title").fill("Sea view flat");
      await expect(errorUnder(page, "values.title")).toHaveCount(0);
      await field(page, "Price").fill("1234.5");
      await field(page, "Rooms").fill("3");
      await page.getByLabel("Furnished").check();
      await field(page, "Listed on").fill("2026-12-05");
      await field(page, "Open house").fill("2026-12-12T10:30");
      await field(page, "Kind").selectOption("sale");
      await field(page, "Zone").selectOption({ label: "Center" });
      await page.getByRole("button", { name: "Save draft" }).click();
      await expect(page).toHaveURL(/\/admin\/content\/listings\/[^/]+$/);
      await expect(
        page.getByRole("region", { name: "Status" }).getByText("Draft", { exact: true }),
      ).toBeVisible();

      await page.getByRole("button", { name: "Publish" }).click();
      await expect(
        page.getByRole("region", { name: "Status" }).getByText("Published", { exact: true }),
      ).toBeVisible();

      await page.reload();
      await expect(field(page, "Title")).toHaveValue("Sea view flat");
      await expect(field(page, "Price")).toHaveValue("1234.50");
      await expect(field(page, "Kind")).toHaveValue("sale");
      await expect(page.getByLabel("Furnished")).toBeChecked();
      const id = page.url().split("/").at(-1) ?? "";
      const stored = await call(page, "GET", `/api/collections/listings/entries/${id}`);
      expect(read(stored, "values")).toMatchObject({
        title: "Sea view flat",
        price: "1234.50",
        rooms: 3,
        furnished: true,
        listed: "2026-12-05",
        kind: "sale",
      });
      expect(String(read(read(stored, "values"), "openHouse"))).toMatch(/Z$/);
    });

    test("shows under the slug field what only the server refuses", async ({ page }) => {
      await page.goto("/admin/content/listings/new");
      await field(page, "Title").fill("Another flat");
      // The slug is behind "Edit", under the URL.
      await page.getByRole("button", { name: "Edit the slug" }).click();
      await page.getByLabel("Slug", { exact: true }).fill("sea-view-flat");
      await page.getByRole("button", { name: "Save draft" }).click();
      await expect(errorUnder(page, "slug")).toHaveText("Another entry already uses this slug.");
      await expect(page).toHaveURL(/\/new$/);
    });

    test("keeps errors and focus with their row when rows move", async ({ page }) => {
      await page.goto("/admin/content/listings/new");
      const add = page.getByRole("button", { name: "Add Space" });
      for (let i = 0; i < 3; i += 1) await add.click();
      await expect(add).toBeDisabled();
      const names = page.getByLabel(/^Name/);
      await names.nth(0).fill("Kitchen");
      await names.nth(2).fill("Terrace");
      await page.getByRole("button", { name: "Publish" }).click();

      // The second row has no name: its error moves up with it.
      const rows = page.locator("li[data-row]");
      await expect(rows.nth(1).locator(".text-danger")).toHaveText("This field is required.");
      await page.getByRole("button", { name: "Move up: Space 2" }).click();
      await expect(rows.nth(0).locator(".text-danger")).toHaveText("This field is required.");
      await expect(rows.nth(1).locator(".text-danger")).toHaveCount(0);
      await expect(names.nth(1)).toHaveValue("Kitchen");
      // At the top, the focus moves to the other button of the same row.
      await expect(page.getByRole("button", { name: "Move down: Space 1" })).toBeFocused();

      await page.getByRole("button", { name: "Remove Space 1" }).click();
      await expect(rows).toHaveCount(2);
      await expect(page.locator("li[data-row] .text-danger")).toHaveCount(0);
      await expect(names.nth(0)).toHaveValue("Kitchen");
      await expect(names.nth(1)).toHaveValue("Terrace");
    });

    test("leaves rich text untouched and asks before leaving unsaved changes", async ({ page }) => {
      await page.goto("/admin/");
      const body = {
        type: "doc",
        version: 1,
        content: [{ type: "paragraph", content: [{ type: "text", text: "Bright and quiet." }] }],
      };
      const created = await call(page, "POST", "/api/collections/listings/entries", {
        values: { title: "Garden house", price: "99.00", body },
      });
      await page.goto(`/admin/content/listings/${String(read(created, "id"))}`);
      await expect(page.getByText("Bright and quiet.")).toBeVisible();
      await field(page, "Title").fill("Garden house with pool");

      await page
        .getByRole("navigation", { name: "Main navigation" })
        .getByRole("link", { name: "Dashboard" })
        .click();
      await expect(page.getByRole("dialog", { name: "Leave without saving?" })).toBeVisible();
      await page.getByRole("button", { name: "Stay" }).click();
      await expect(field(page, "Title")).toHaveValue("Garden house with pool");

      await page.getByRole("button", { name: "Save draft" }).click();
      await expect(page.getByRole("status")).toHaveText("Saved.");
      const stored = await call(
        page,
        "GET",
        `/api/collections/listings/entries/${String(read(created, "id"))}`,
      );
      expect(read(read(stored, "values"), "body")).toEqual(body);
    });

    test("checks a singleton like the server does, always in publish mode", async ({ page }) => {
      await page.goto("/admin/singletons/contact");
      await page.getByRole("button", { name: "Save" }).click();
      await expect(errorUnder(page, "values.phone")).toHaveText("This field is required.");
      await field(page, "Phone").fill("+34 600 000 000");
      await page.getByRole("button", { name: "Save" }).click();
      await expect(page.getByRole("status")).toHaveText("Saved.");
    });

    test.describe("in a Spanish browser", () => {
      test.use({ locale: "es-ES" });

      test("shows the publishing errors translated", async ({ page }) => {
        await page.goto("/admin/content/listings/new");
        await field(page, "Price").fill("12,345");
        await page.getByRole("button", { name: "Publicar" }).click();
        await expect(errorUnder(page, "values.title")).toHaveText("Este campo es obligatorio.");
        await expect(errorUnder(page, "values.price")).not.toHaveText("");
        await expect(errorUnder(page, "values.price")).toContainText("2");
      });
    });
  });
