import { type Browser, expect, type Page, test } from "@playwright/test";
import { sessionFile } from "./site.ts";

/** Entries (phase 2, task 5): review, publishing, conflicts and the trash. */

const field = (page: Page, label: string) => page.getByLabel(new RegExp(`^${label}`));
const open = async (browser: Browser, who: "admin" | "contributor", path: string) => {
  const page = await (await browser.newContext({ storageState: sessionFile(who) })).newPage();
  await page.goto(path);
  return page;
};

async function newPost(page: Page, title: string): Promise<string> {
  await page.goto("/admin/content/posts/new");
  await field(page, "Title").fill(title);
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page).toHaveURL(/\/admin\/content\/posts\/(?!new$)[^/]+$/);
  return page.url();
}

test.describe
  .serial("entries", () => {
    test("a contributor submits for review; a publisher publishes, unpublishes", async ({
      browser,
    }) => {
      const carla = await open(browser, "contributor", "/admin/content/posts/new");
      await expect(carla.getByRole("button", { name: "Publish" })).toHaveCount(0);
      await field(carla, "Title").fill("Spring menu");
      await carla.getByRole("button", { name: "Submit for review" }).click();
      await expect(carla).toHaveURL(/\/admin\/content\/posts\/(?!new$)[^/]+$/);
      await expect(
        carla.getByRole("region", { name: "Status" }).getByText("In review", { exact: true }),
      ).toBeVisible();
      await expect(carla.getByRole("button", { name: "Return to draft" })).toBeVisible();

      const admin = await open(browser, "admin", carla.url());
      await expect(
        admin.getByRole("region", { name: "Status" }).getByText("In review", { exact: true }),
      ).toBeVisible();
      await admin.getByRole("button", { name: "Publish" }).click();
      await expect(
        admin.getByRole("region", { name: "Status" }).getByText("Published", { exact: true }),
      ).toBeVisible();
      await admin.getByRole("button", { name: "Unpublish" }).click();
      await expect(
        admin.getByRole("region", { name: "Status" }).getByText("Draft", { exact: true }),
      ).toBeVisible();

      // A contributor sees someone else's published entry, but cannot change it.
      const mine = await newPost(admin, "Editor's post");
      await admin.getByRole("button", { name: "Publish" }).click();
      await expect(
        admin.getByRole("region", { name: "Status" }).getByText("Published", { exact: true }),
      ).toBeVisible();
      await carla.goto(mine);
      await expect(carla.getByText("You can see this entry, but not change it.")).toBeVisible();
    });

    test("merges edits of different fields, and never overwrites the same field", async ({
      browser,
    }) => {
      const first = await open(browser, "admin", "/admin/");
      const url = await newPost(first, "Opening hours");
      const second = await open(browser, "admin", url);
      // The second has the entry as it was before the first saves: otherwise nothing conflicts.
      await expect(field(second, "Title")).toHaveValue("Opening hours");
      await expect(field(second, "Excerpt")).toBeEditable();

      // Different fields: the second save merges.
      await field(first, "Title").fill("New opening hours");
      await first.getByRole("button", { name: "Save draft" }).click();
      await expect(first.getByRole("status")).toHaveText("Saved.");
      await field(second, "Excerpt").fill("From 9 to 5");
      await second.getByRole("button", { name: "Save draft" }).click();
      const dialog = second.getByRole("dialog", { name: "Someone else changed this entry" });
      await expect(dialog).toContainText("saved it on");
      await expect(dialog).toContainText("They changed: Title and Slug.");
      await dialog.getByRole("button", { name: "Merge and save" }).click();
      await expect(second.getByRole("status")).toHaveText("Saved.");
      await expect(field(second, "Title")).toHaveValue("New opening hours");
      await expect(field(second, "Excerpt")).toHaveValue("From 9 to 5");
      // Their slug, made from their title, stays: only my changes go on top.
      const id = new URL(url).pathname.split("/").at(-1) ?? "";
      const merged = await second.request.get(`/api/collections/posts/entries/${id}`);
      expect(((await merged.json()) as { slug: string }).slug).toBe("new-opening-hours");

      // The same field: only load the latest version, or cancel and keep mine on screen.
      await first.reload();
      await field(first, "Title").fill("Theirs");
      await first.getByRole("button", { name: "Save draft" }).click();
      await expect(first.getByRole("status")).toHaveText("Saved.");
      await field(second, "Title").fill("Mine");
      await second.getByRole("button", { name: "Save draft" }).click();
      await expect(dialog).toContainText("You both changed: Title.");
      await expect(dialog.getByRole("button", { name: "Merge and save" })).toHaveCount(0);
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(second.getByRole("alert")).toContainText("You cannot save it");
      await expect(field(second, "Title")).toHaveValue("Mine");
      await expect(second.getByRole("button", { name: "Save draft" })).toBeDisabled();
      await second.getByRole("button", { name: "Review the changes" }).click();
      await dialog.getByRole("button", { name: "Load the latest version" }).click();
      await expect(field(second, "Title")).toHaveValue("Theirs");
      await expect(second.getByRole("button", { name: "Save draft" })).toBeEnabled();
    });

    test("restores a revision, after a confirmation", async ({ browser }) => {
      const page = await open(browser, "admin", "/admin/");
      await newPost(page, "Recipe, first try");
      await field(page, "Title").fill("Recipe, second try");
      await page.getByRole("button", { name: "Save draft" }).click();
      await expect(page.getByRole("status")).toHaveText("Saved.");

      const revisions = page.getByRole("region", { name: "Revisions" });
      await expect(revisions.getByRole("listitem")).toHaveCount(2);
      await expect(revisions.getByRole("listitem").first()).toContainText("Current");
      await revisions.getByRole("button", { name: /^Restore the revision of/ }).click();
      const dialog = page.getByRole("dialog", { name: "Restore this revision?" });
      await expect(dialog).toContainText("The status does not change.");
      await dialog.getByRole("button", { name: "Restore" }).click();
      await expect(field(page, "Title")).toHaveValue("Recipe, first try");
      await expect(revisions.getByRole("listitem")).toHaveCount(3);
      await page.reload();
      await expect(field(page, "Title")).toHaveValue("Recipe, first try");
    });

    test("moves an entry to the trash, restores it and deletes it for good", async ({
      browser,
    }) => {
      const page = await open(browser, "admin", "/admin/");
      const url = await newPost(page, "Old news");
      await page.getByRole("button", { name: "Move to trash" }).click();
      await expect(page.getByText("This entry is in the trash.")).toBeVisible();
      await expect(page.getByRole("button", { name: "Save draft" })).toHaveCount(0);
      await page.getByRole("button", { name: "Restore" }).click();
      await expect(
        page.getByRole("region", { name: "Status" }).getByText("Draft", { exact: true }),
      ).toBeVisible();
      await page.getByRole("button", { name: "Move to trash" }).click();
      await page.getByRole("button", { name: "Delete permanently" }).click();
      await page
        .getByRole("dialog", { name: "Delete this entry for good?" })
        .getByRole("button", { name: "Delete permanently" })
        .click();
      await expect(page).toHaveURL(/\/admin\/content\/posts\?trashed=only$/);
      await expect(page.getByRole("link", { name: "Old news" })).toHaveCount(0);
      expect(
        (
          await page.request.get(
            url
              .replace("/admin/content/", "/api/collections/")
              .replace(/posts\//, "posts/entries/"),
          )
        ).status(),
      ).toBe(404);
    });
  });
