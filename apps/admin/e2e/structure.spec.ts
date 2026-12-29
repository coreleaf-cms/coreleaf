import { expect, type Page, test } from "@playwright/test";
import { sessionFile } from "./site.ts";

/**
 * The Structure section (phase 2 task 9): a collection created, given fields,
 * a field renamed while it has content, an option in use removed with its
 * entries moved, a definition from code shown read-only, and a deletion
 * refused while another definition depends on it, then confirmed.
 */

async function call(page: Page, method: "POST" | "DELETE", path: string, data?: unknown) {
  const origin = new URL(page.url()).origin;
  const response = await page.request.fetch(path, {
    method,
    headers: { origin },
    ...(data !== undefined && { data }),
  });
  if (!response.ok()) {
    throw new Error(`${method} ${path}: ${response.status()} ${await response.text()}`);
  }
  return (await response.json()) as Record<string, unknown>;
}

const card = (page: Page, label: string) =>
  page.getByRole("group", { name: `Field ${label}`, exact: true });
const plan = (page: Page) => page.getByRole("region", { name: "What applying does" });

test.describe("structure", () => {
  test.use({ storageState: sessionFile("admin") });

  test("create, change with content, and delete a collection", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const run = Date.now().toString(36);
    const slug = `events-${run}`;

    await page.goto("/admin/structure");
    await expect(page.getByRole("heading", { name: "Structure", level: 1 })).toBeVisible();
    await expect(page.getByText("Content types, fields and taxonomies")).toBeVisible();

    // A plugin's definition is read-only: posts are the bundled plugin's (ADR 0045).
    await page.getByRole("main").getByRole("link", { name: "Posts", exact: true }).click();
    await expect(
      page.getByText(/^This content type belongs to the plugin @coreleaf\/plugin-posts/),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Review changes" })).toHaveCount(0);
    await page.getByRole("link", { name: "← Structure" }).click();

    // A new collection: its slug follows the plural name.
    await page.getByRole("link", { name: "New collection" }).click();
    await page.getByLabel("Singular name").fill("Event");
    await page.getByLabel("Plural name").fill(`Events ${run}`);
    await expect(page.getByLabel("Identifier", { exact: true })).toHaveValue(slug);
    await page.getByRole("button", { name: "Add field" }).click();
    await card(page, "(no label)").getByLabel("Label", { exact: true }).fill("Venue");
    await page.getByLabel("Type of the new field").selectOption({ label: "Choice" });
    await page.getByRole("button", { name: "Add field" }).click();
    const size = card(page, "(no label)");
    await size.getByLabel("Label", { exact: true }).fill("Size");
    await card(page, "Size").getByLabel("Option label 1").fill("Small");
    await card(page, "Size").getByRole("button", { name: "Add option" }).click();
    await card(page, "Size").getByLabel("Option label 2").fill("Large");

    await page.getByRole("button", { name: "Review changes" }).click();
    await expect(plan(page)).toContainText("Creates its tables");
    await plan(page).getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(new RegExp(`/admin/structure/collections/${slug}$`));
    await expect(page.getByRole("button", { name: "No changes" })).toBeDisabled();

    // Content in it.
    for (const venue of ["Hall", "Garden"]) {
      await call(page, "POST", `/api/collections/${slug}/entries`, {
        values: { venue, size: "small" },
      });
    }

    // Renaming a field keeps its values: the review says how many.
    const venue = card(page, "Venue");
    await venue.getByText("Advanced").click();
    await venue.getByLabel("Identifier").fill("place");
    await expect(venue.getByText("will stop finding it")).toBeVisible();
    await page.getByRole("button", { name: "Review changes" }).click();
    await expect(plan(page)).toContainText("Renames venue to place; 2 entries keep their values");
    // Every change to stored values is confirmed, as the server asks.
    await expect(plan(page).getByRole("button", { name: "Apply" })).toBeDisabled();
    await plan(page).getByLabel("I understand that stored data is lost or changed.").check();
    await plan(page).getByRole("button", { name: "Apply" }).click();
    await expect(page.getByRole("status")).toHaveText("Changes applied.");

    // Removing an option in use asks where its entries go.
    await card(page, "Size").getByRole("button", { name: "Remove option Small" }).click();
    await page.getByRole("button", { name: "Review changes" }).click();
    await expect(plan(page)).toContainText(
      "2 entries use the removed option small of size: choose where they go",
    );
    await expect(plan(page).getByRole("button", { name: "Apply" })).toBeDisabled();
    await plan(page).getByLabel("Entries with small in size").selectOption({ label: "Large" });
    await page.getByRole("button", { name: "Review changes" }).click();
    await expect(plan(page)).toContainText("Moves small to large in size for 2 entries");
    await plan(page).getByLabel("I understand that stored data is lost or changed.").check();
    await plan(page).getByRole("button", { name: "Apply" }).click();
    await expect(page.getByRole("status")).toHaveText("Changes applied.");

    // Another collection refers to it: deleting it is refused, naming that one.
    const dependent = `tickets-${run}`;
    const tickets = {
      slug: dependent,
      labels: { singular: "Ticket", plural: "Tickets" },
      fields: [{ name: "event", label: "Event", type: "relation", to: slug }],
    };
    const planned = await call(page, "POST", "/api/schema/collections?dryRun=true", tickets);
    await call(
      page,
      "POST",
      `/api/schema/collections?expectedPlanHash=${String(planned["planHash"])}`,
      tickets,
    );
    await page.getByRole("button", { name: "Delete" }).click();
    const refused = page.getByRole("dialog", { name: `Delete Events ${run}?` });
    await expect(
      refused.getByText("It cannot be deleted while other definitions use it:"),
    ).toBeVisible();
    await expect(refused.getByRole("link", { name: `${dependent}, field event` })).toBeVisible();
    await refused.getByRole("button", { name: "Cancel" }).click();
    const removal = await call(page, "DELETE", `/api/schema/collections/${dependent}?dryRun=true`);
    await call(
      page,
      "DELETE",
      `/api/schema/collections/${dependent}?confirm=true&expectedPlanHash=${String(removal["planHash"])}`,
    );

    // Deleting needs its slug typed, and says how to restore the snapshot.
    await page.getByRole("button", { name: "Delete" }).click();
    const confirm = page.getByRole("dialog", { name: `Delete Events ${run}?` });
    await expect(confirm).toContainText("Deletes its content: 2 rows");
    await expect(confirm).toContainText("There is no restore command yet");
    const remove = confirm.getByRole("button", { name: "Delete" });
    await expect(remove).toBeDisabled();
    await confirm.getByLabel(`Type ${slug} to confirm`).fill(slug);
    await remove.click();
    await expect(page).toHaveURL(/\/admin\/structure$/);
    await expect(page.getByRole("main").getByRole("link", { name: `Events ${run}` })).toHaveCount(
      0,
    );
    expect(errors).toEqual([]);
  });

  test("create a taxonomy and a singleton whose field hints are kept", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const run = Date.now().toString(36);

    await page.goto("/admin/structure/taxonomies/new");
    await page.getByLabel("Singular name").fill("Region");
    await page.getByLabel("Plural name").fill(`Regions ${run}`);
    await page.getByLabel("Terms can have a parent").check();
    await page.getByRole("button", { name: "Review changes" }).click();
    await plan(page).getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(new RegExp(`/admin/structure/taxonomies/regions-${run}$`));
    await expect(page.getByLabel("Terms can have a parent")).toBeChecked();

    await page.goto("/admin/structure/singletons/new");
    await page.getByLabel("Name", { exact: true }).fill(`Footer ${run}`);
    await page.getByRole("button", { name: "Add field" }).click();
    const address = card(page, "(no label)");
    await address.getByLabel("Label", { exact: true }).fill("Address");
    await card(page, "Address").getByLabel("Several lines").check();
    await card(page, "Address")
      .getByLabel("Position in the form")
      .selectOption({ label: "Side column" });
    // Internal (ADR 0043): editors see it, the site does not.
    await card(page, "Address")
      .getByLabel(/^Internal:/)
      .check();
    await page.getByRole("button", { name: "Review changes" }).click();
    await plan(page).getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(new RegExp(`/admin/structure/singletons/footer-${run}$`));

    await page.reload();
    await expect(card(page, "Address").getByLabel("Several lines")).toBeChecked();
    await expect(card(page, "Address").getByLabel("Position in the form")).toHaveValue("sidebar");
    await expect(card(page, "Address").getByLabel(/^Internal:/)).toBeChecked();
    await expect(page.getByRole("button", { name: "No changes" })).toBeDisabled();
    await page.goto(`/admin/singletons/footer-${run}`);
    await expect(
      page.getByRole("textbox", { name: "Address(internal, not shown on the site)" }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });
});
