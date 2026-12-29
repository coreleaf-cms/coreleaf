import { type Browser, expect, type Page, test } from "@playwright/test";
import { seriousViolations } from "./accessibility.ts";
import { watchPolicy } from "./policy.ts";
import { sessionFile } from "./site.ts";

/** The entries list (phase 2, task 5): search, filters, trash and the review count. */

const open = async (
  browser: Browser,
  who: "admin" | "contributor",
  path: string,
  locale = "en-US",
) => {
  const page = await (
    await browser.newContext({ storageState: sessionFile(who), locale })
  ).newPage();
  await page.goto(path);
  return page;
};

async function create(page: Page, values: Record<string, unknown>, status?: string) {
  const response = await page.request.post("/api/collections/posts/entries", {
    headers: { origin: new URL(page.url()).origin },
    data: { values, ...(status !== undefined && { status }) },
  });
  expect(response.status()).toBe(201);
  return (await response.json()) as { id: string };
}

const rows = (page: Page) => page.getByRole("table").getByRole("row");

test.describe
  .serial("entries list", () => {
    test("searches, filters by status and author, and shows the trash", async ({ browser }) => {
      const carla = await open(browser, "contributor", "/admin/");
      await create(carla, { title: "Zucchini soup" }, "review");
      const admin = await open(browser, "admin", "/admin/");
      const old = await create(admin, { title: "Zucchini bread" });
      await create(admin, { title: "Tomato salad" });

      await admin.goto("/admin/content/posts");
      await admin.getByLabel("Search Posts").fill("ZUCCHINI");
      await admin.getByRole("button", { name: "Search", exact: true }).click();
      await expect(admin).toHaveURL(/q=ZUCCHINI/);
      await expect(rows(admin)).toHaveCount(3); // the header and two entries
      await expect(admin.getByRole("link", { name: "Tomato salad" })).toHaveCount(0);

      await admin.getByRole("combobox", { name: "Status" }).selectOption("review");
      await expect(admin).toHaveURL(/status=review/);
      await expect(rows(admin)).toHaveCount(2);
      await expect(admin.getByRole("link", { name: "Zucchini soup" })).toBeVisible();
      await expect(admin.getByRole("cell", { name: "Carla" })).toBeVisible();

      // A reload keeps the filters: they live in the URL.
      await admin.reload();
      await expect(admin.getByRole("link", { name: "Zucchini soup" })).toBeVisible();
      await admin.getByRole("combobox", { name: "Status" }).selectOption("");
      await admin.getByRole("button", { name: "Mine" }).click();
      await expect(admin.getByRole("link", { name: "Zucchini bread" })).toBeVisible();
      await expect(admin.getByRole("link", { name: "Zucchini soup" })).toHaveCount(0);

      // Only who can see others' entries filters by any author.
      await expect(admin.getByRole("combobox", { name: "Author" })).toBeVisible();
      await carla.goto("/admin/content/posts");
      await expect(carla.getByRole("button", { name: "Mine" })).toBeVisible();
      await expect(carla.getByRole("combobox", { name: "Author" })).toHaveCount(0);

      // The trash is the same list, with its own entries.
      const origin = new URL(admin.url()).origin;
      await admin.request.post(`/api/collections/posts/entries/${old.id}/trash`, {
        headers: { origin },
      });
      await admin.goto("/admin/content/posts?q=zucchini");
      await expect(admin.getByRole("link", { name: "Zucchini bread" })).toHaveCount(0);
      await admin.getByRole("button", { name: "Trash" }).click();
      await expect(admin.getByRole("heading", { name: "Trash: Posts" })).toBeVisible();
      await expect(admin.getByRole("link", { name: "Zucchini bread" })).toBeVisible();
    });

    test("counts the entries in review on a publisher's dashboard", async ({ browser }) => {
      const carla = await open(browser, "contributor", "/admin/");
      await create(carla, { title: "Pumpkin pie" }, "review");
      await expect(carla.getByRole("link", { name: /^In review/ })).toHaveCount(0);

      const admin = await open(browser, "admin", "/admin/");
      // The Content card's row of Posts links its entries in review.
      await admin
        .getByRole("region", { name: "Content" })
        .getByRole("listitem", { name: /^Posts:/ })
        .getByRole("link", { name: /^In review \d+$/ })
        .click();
      await expect(admin).toHaveURL(/\/admin\/content\/posts\?status=review$/);
      await expect(admin.getByRole("link", { name: "Pumpkin pie" })).toBeVisible();
    });

    test("a row's menu views, trashes, restores and deletes for good, each asked first; the footer pages", async ({
      browser,
    }) => {
      const admin = await open(browser, "admin", "/admin/");
      const run = Date.now().toString(36);
      const title = `Leek tart ${run}`;
      const entry = await create(admin, { title }, "published");
      const violations = await watchPolicy(admin);
      await admin.goto(`/admin/content/posts?q=${run}`);
      const row = rows(admin).filter({ hasText: title });
      await expect(row.getByText("Published")).toBeVisible();
      await expect(admin.getByRole("navigation", { name: "Entries" })).toContainText(
        "Showing 1–1 of 1",
      );
      const menu = row.getByRole("button", { name: `Actions for “${title}”` });

      // View opens the live page in a new tab.
      await menu.click();
      const [view] = await Promise.all([
        admin.waitForEvent("popup"),
        admin.getByRole("menuitem", { name: "View" }).click(),
      ]);
      await expect(view).toHaveURL(/\/leek-tart-/);
      await view.close();

      // To the trash, asked first; Cancel keeps it.
      await menu.click();
      await admin.getByRole("menuitem", { name: "Move to trash" }).click();
      const trash = admin.getByRole("alertdialog", { name: `Move “${title}” to the trash?` });
      await trash.getByRole("button", { name: "Cancel" }).click();
      await expect(menu).toBeFocused();
      await expect(row).toBeVisible();
      await menu.click();
      await admin.getByRole("menuitem", { name: "Move to trash" }).click();
      await trash.getByRole("button", { name: "Move to trash" }).click();
      await expect(row).toHaveCount(0);

      // In the trash: Restore brings it back; Delete permanently asks, then removes it.
      await admin.goto(`/admin/content/posts?q=${run}&trashed=only`);
      await rows(admin)
        .filter({ hasText: title })
        .getByRole("button", { name: `Actions for “${title}”` })
        .click();
      await expect(admin.getByRole("menuitem", { name: "View" })).toHaveCount(0);
      await admin.getByRole("menuitem", { name: "Restore" }).click();
      await expect(rows(admin).filter({ hasText: title })).toHaveCount(0);
      await admin.request.post(`/api/collections/posts/entries/${entry.id}/trash`, {
        headers: { origin: new URL(admin.url()).origin },
      });
      await admin.reload();
      await rows(admin)
        .filter({ hasText: title })
        .getByRole("button", { name: `Actions for “${title}”` })
        .click();
      await admin.getByRole("menuitem", { name: "Delete permanently" }).click();
      await admin
        .getByRole("alertdialog", { name: "Delete this entry for good?" })
        .getByRole("button", { name: "Delete permanently" })
        .click();
      await expect(rows(admin).filter({ hasText: title })).toHaveCount(0);
      const gone = await admin.request.get(`/api/collections/posts/entries/${entry.id}`);
      expect(gone.status()).toBe(404);

      // The page size lives in the URL; the footer says what shows.
      await admin.goto("/admin/content/posts");
      await admin.getByLabel("Per page").selectOption("50");
      await expect(admin).toHaveURL(/perPage=50/);
      await expect(admin.getByRole("navigation", { name: "Entries" })).toContainText(
        /Showing 1–\d+ of \d+/,
      );

      // Accessible in both themes, and within the CSP.
      for (const scheme of ["light", "dark"] as const) {
        await admin.emulateMedia({ colorScheme: scheme });
        await admin.goto("/admin/content/posts");
        await expect(admin.getByRole("table", { name: "Posts" })).toBeVisible();
        expect(await seriousViolations(admin), scheme).toEqual([]);
      }
      expect(await violations()).toEqual([]);
    });

    test("lists in Spanish", async ({ browser }) => {
      const page = await open(browser, "admin", "/admin/content/posts", "es-ES");
      await page.getByLabel("Buscar en Posts").fill("nada-coincide-con-esto");
      await page.getByRole("button", { name: "Buscar", exact: true }).click();
      await expect(page.getByText("Ninguna entrada coincide.")).toBeVisible();
      await page.getByRole("button", { name: "Papelera" }).click();
      await expect(page.getByRole("heading", { name: "Papelera: Posts" })).toBeVisible();
    });
  });
