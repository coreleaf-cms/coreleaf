import AxeBuilder from "@axe-core/playwright";
import { type APIRequestContext, type Browser, expect, type Page, test } from "@playwright/test";
import { WCAG } from "./accessibility.ts";
import { watchPolicy } from "./policy.ts";
import { ADMIN, FOOTER_FORM_SITE } from "./site.ts";

/**
 * A form in content every page shows (ADR 0036, amended): the same form in
 * a page and in the footer, a singleton the layout renders. Each showing
 * has ids of its own; sent from the footer, with or without JavaScript, the
 * answer goes to the footer's form and the visitor stays on the page.
 */
test.describe.configure({ mode: "serial" });
test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 1280, height: 800 } });

const site = `http://localhost:${FOOTER_FORM_SITE.port}`;
const PLUGIN = "/api/plugins/@coreleaf/plugin-forms";
const headers = { origin: site };

let admin: Page;
let api: APIRequestContext;
let form: string;
let path: string;

async function submissions(): Promise<number> {
  const response = await api.get(`${PLUGIN}/forms/${form}/submissions`);
  expect(response.status()).toBe(200);
  return ((await response.json()) as { items: unknown[] }).items.length;
}

async function visitor(browser: Browser, javaScriptEnabled: boolean): Promise<Page> {
  const context = await browser.newContext({
    baseURL: site,
    javaScriptEnabled,
    storageState: { cookies: [], origins: [] },
  });
  return context.newPage();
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

  const created = await api.post(`${PLUGIN}/forms`, {
    headers,
    data: {
      title: "Newsletter",
      enabled: true,
      fields: [{ id: "email", type: "email", label: "Email", required: true, maxLength: 254 }],
      consent: null,
      successMessage: "Thanks: you are on the list.",
      successEntry: null,
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  form = ((await created.json()) as { id: string }).id;
  const block = { type: "forms/form", attrs: { form } };
  const footer = await api.put("/api/singletons/footer", {
    headers,
    data: { values: { note: { type: "doc", version: 1, content: [block] } } },
  });
  expect(footer.status(), await footer.text()).toBe(200);
  const page = await api.post("/api/collections/pages/entries", {
    headers,
    data: {
      values: { title: "Subscribe", body: { type: "doc", version: 1, content: [block] } },
      slug: "subscribe",
      status: "published",
    },
  });
  expect(page.status(), await page.text()).toBe(201);
  path = "/subscribe";
});

test.afterAll(async () => {
  await admin.context().close();
});

test("with JavaScript: the footer's form sends in place, ids unique, no axe violations", async ({
  browser,
}) => {
  const page = await visitor(browser, true);
  const violations = await watchPolicy(page);
  await page.goto(path);
  const forms = page.locator(`form[data-cms-form="${form}"]`);
  await expect(forms).toHaveCount(2);
  const footer = page.locator("footer").locator(`form[data-cms-form="${form}"]`);
  await expect(footer).toHaveAttribute("data-enhanced", "");
  await expect(forms.first()).toHaveAttribute("data-enhanced", "");
  // No id twice: each label names its own field.
  const ids = await page.locator("[id]").evaluateAll((nodes) => nodes.map((node) => node.id));
  expect(new Set(ids).size).toBe(ids.length);
  const { violations: axe } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  expect(axe.map(({ id }) => id)).toEqual([]);

  await footer.getByLabel(/^Email/).fill("ada@example.com");
  await footer.getByRole("button", { name: "Send" }).click();
  const sent = footer.getByRole("status");
  await expect(sent).toHaveText("Thanks: you are on the list.");
  await expect(sent).toBeFocused();
  // The page's own form says nothing.
  await expect(forms.first().getByRole("status")).toHaveCount(0);
  expect(new URL(page.url()).pathname).toBe(path);
  expect(await submissions()).toBe(1);
  expect(await violations()).toEqual([]);
  await page.context().close();
});

test("without JavaScript: sent from the footer, back to the page and the footer's message", async ({
  browser,
}) => {
  const page = await visitor(browser, false);
  await page.goto(path);
  const footer = page.locator("footer").locator(`form[data-cms-form="${form}"]`);
  const sentId = await footer.locator(".cms-form-sent").getAttribute("id");
  expect(sentId).toMatch(new RegExp(`^cms-form-${form}(-[0-9]+)?-sent$`));
  await footer.getByLabel(/^Email/).fill("grace@example.com");
  await footer.getByRole("button", { name: "Send" }).click();
  // Whichever its number, back to the showing it was sent from, never the page's.
  await expect(page).toHaveURL(new RegExp(`${path}#${sentId}$`));
  expect(sentId).not.toBe(await page.locator("main .cms-form-sent").getAttribute("id"));
  await expect(footer.locator(".cms-form-sent")).toBeVisible();
  await expect(footer.locator(".cms-form-sent")).toHaveText("Thanks: you are on the list.");
  await expect(page.locator("main .cms-form-sent")).toBeHidden();
  expect(await submissions()).toBe(2);
  await page.context().close();
});
