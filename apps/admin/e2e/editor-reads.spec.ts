import AxeBuilder from "@axe-core/playwright";
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { WCAG } from "./accessibility.ts";
import { ADMIN, FOOTER_FORM_SITE } from "./site.ts";

/**
 * "This page also shows…" (0.6.1): the editor links what its page's
 * template reads besides the entry, and says so when the template never
 * shows its text. On the footer site: its layout reads the footer, which is
 * never listed; its "Plain" pages read the footer and the latest posts.
 */
test.describe.configure({ mode: "serial" });
test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 1280, height: 800 } });

const site = `http://localhost:${FOOTER_FORM_SITE.port}`;
const headers = { origin: site };

let admin: Page;
let api: APIRequestContext;

async function page(title: string, template: string | null): Promise<string> {
  const created = await api.post("/api/collections/pages/entries", {
    headers,
    data: { values: { title }, ...(template === null ? {} : { template }) },
  });
  expect(created.status(), await created.text()).toBe(201);
  return ((await created.json()) as { id: string }).id;
}

test.beforeAll(async ({ browser }) => {
  admin = await (
    await browser.newContext({ baseURL: site, storageState: { cookies: [], origins: [] } })
  ).newPage();
  await admin.goto("/admin/sign-in");
  await admin.locator('input[type="email"]').fill(ADMIN.email);
  await admin.locator('input[type="password"]').fill(ADMIN.password);
  await admin.locator('button[type="submit"]').click();
  await expect(admin).toHaveURL(/\/admin\/$/);
  api = admin.request;
});

test.afterAll(async () => {
  await admin.context().close();
});

test("a plain page links the footer and the posts, and says its text is not shown", async () => {
  const id = await page("Opening hours", "plain");
  await admin.goto(`/admin/content/pages/${id}`);
  const reads = admin.getByRole("navigation", { name: "This page also shows" });
  await expect(reads).toBeVisible();
  await expect(reads.getByRole("link")).toHaveText(["Footer", "Posts"]);
  await expect(admin.getByRole("note")).toHaveText(/This template does not show this text/);
  // Between the title and the body.
  const title = await admin.getByRole("textbox", { name: /^Title/ }).boundingBox();
  const links = await reads.boundingBox();
  const body = await admin.getByRole("group", { name: "Body" }).boundingBox();
  expect(title?.y).toBeLessThan(links?.y ?? 0);
  expect(links?.y).toBeLessThan(body?.y ?? 0);
  expect((await new AxeBuilder({ page: admin }).withTags(WCAG).analyze()).violations).toEqual([]);

  await reads.getByRole("link", { name: "Footer" }).click();
  await expect(admin).toHaveURL(/\/admin\/singletons\/footer$/);
});

test("a page of the default template: only the layout reads the footer, so nothing shows", async () => {
  const id = await page("About", null);
  // Its answer first: nothing shown before it would prove nothing.
  const answer = admin.waitForResponse(/\/template-reads$/);
  await admin.goto(`/admin/content/pages/${id}`);
  expect((await answer).status()).toBe(200);
  await expect(admin.getByRole("textbox", { name: /^Title/ })).toBeVisible();
  await expect(admin.getByRole("navigation", { name: "This page also shows" })).toHaveCount(0);
  await expect(admin.getByRole("note")).toHaveCount(0);
});

test("choosing the plain template and saving asks again", async () => {
  const id = await page("Contact", null);
  // Its answer first: nothing shown before it would prove nothing.
  const answer = admin.waitForResponse(/\/template-reads$/);
  await admin.goto(`/admin/content/pages/${id}`);
  expect((await answer).status()).toBe(200);
  await expect(admin.getByRole("textbox", { name: /^Title/ })).toBeVisible();
  await expect(admin.getByRole("navigation", { name: "This page also shows" })).toHaveCount(0);
  const saved = await api.patch(`/api/collections/pages/entries/${id}`, {
    headers,
    data: { template: "plain", expectedVersion: 1 },
  });
  expect(saved.status(), await saved.text()).toBe(200);
  await admin.goto("/admin/content/pages");
  await admin.getByRole("link", { name: "Contact" }).click();
  await expect(admin.getByRole("navigation", { name: "This page also shows" })).toBeVisible();
});
