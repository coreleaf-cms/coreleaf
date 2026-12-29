// The dashboard (the admin's redesign, R-4): its figures and its recent
// activity come from two reads across collections (ADR 0051), and each role
// sees only what it may read.
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { WCAG } from "./accessibility.ts";
import { watchPolicy } from "./policy.ts";
import { sessionFile } from "./site.ts";

async function draft(page: Page, title: string): Promise<string> {
  return page.evaluate(async (value) => {
    const response = await fetch("/api/collections/posts/entries", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ values: { title: value } }),
    });
    return ((await response.json()) as { id: string }).id;
  }, title);
}

test("each role sees its own figures and recent entries, never another's drafts", async ({
  browser,
}) => {
  const run = String(Date.now());
  const admin = await (await browser.newContext({ storageState: sessionFile("admin") })).newPage();
  const violations = await watchPolicy(admin);
  await admin.goto("/admin/");
  await draft(admin, `Admin's draft ${run}`);
  await admin.reload();

  const recent = admin.getByRole("region", { name: "Recent activity" });
  await expect(recent.getByRole("link", { name: `Admin's draft ${run}` })).toBeVisible();
  const row = recent.getByRole("listitem").filter({ hasText: `Admin's draft ${run}` });
  await expect(row).toContainText("Draft");
  await expect(row).toContainText("Posts");
  await expect(row.locator("time")).toHaveText(/now|second|minute/);
  // The figures: drafts, media files, users for whoever manages them.
  const overview = admin.getByRole("region", { name: "Overview" });
  await expect(overview.getByRole("term")).toHaveText(["Drafts", "Media files", "Users"]);
  await expect(overview.getByRole("definition").first()).toHaveText(/^\d[\d,]*$/);
  // A row per collection, with its published entries and drafts.
  const posts = admin
    .getByRole("region", { name: "Content" })
    .getByRole("listitem", { name: /^Posts: \d+ published, \d+ drafts$/ });
  await expect(posts).toBeVisible();
  // The quick actions: the front page's and the index's collections, and media.
  await expect(admin.getByRole("link", { name: "New Page" })).toBeVisible();
  await expect(admin.getByRole("link", { name: "New Post" })).toBeVisible();
  await expect(admin.getByRole("link", { name: "Upload media" })).toHaveAttribute(
    "href",
    "/admin/media",
  );

  const contributor = await (
    await browser.newContext({ storageState: sessionFile("contributor") })
  ).newPage();
  await contributor.goto("/admin/");
  await draft(contributor, `Contributor's draft ${run}`);
  await contributor.reload();
  const theirs = contributor.getByRole("region", { name: "Recent activity" });
  await expect(theirs.getByRole("link", { name: `Contributor's draft ${run}` })).toBeVisible();
  await expect(theirs.getByText(`Admin's draft ${run}`)).toHaveCount(0);
  // No users nor media figure, no upload: not the contributor's.
  await expect(contributor.getByRole("region", { name: "Overview" }).getByRole("term")).toHaveText([
    "Drafts",
  ]);
  await expect(contributor.getByRole("link", { name: "Upload media" })).toHaveCount(0);

  // The admin sees the contributor's draft too.
  await admin.reload();
  await expect(recent.getByRole("link", { name: `Contributor's draft ${run}` })).toBeVisible();

  for (const scheme of ["light", "dark"] as const) {
    await admin.emulateMedia({ colorScheme: scheme });
    await admin.reload();
    await expect(recent).toBeVisible();
    const { violations: found } = await new AxeBuilder({ page: admin }).withTags(WCAG).analyze();
    expect(
      found
        .filter(({ impact }) => impact === "serious" || impact === "critical")
        .map(({ id, nodes }) => `${id}: ${nodes.map((n) => n.target.join(" ")).join(", ")}`),
      scheme,
    ).toEqual([]);
  }
  expect(await violations()).toEqual([]);
});

test.describe("in a Spanish browser", () => {
  test.use({ locale: "es-ES", storageState: sessionFile("admin") });

  test("shows the dashboard in Spanish", async ({ page }) => {
    await page.goto("/admin/");
    await expect(page.getByRole("region", { name: "Resumen" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Contenido" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Actividad reciente" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Subir medios" })).toBeVisible();
  });
});
