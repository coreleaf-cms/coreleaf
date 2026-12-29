import { readFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { type APIRequestContext, type BrowserContext, expect, test } from "@playwright/test";
import { hydrated, WCAG, watchPage } from "./accessibility.ts";
import { watchPolicy } from "./policy.ts";
import { ADMIN, STARTER_SITES } from "./site.ts";

/**
 * The starters (the alpha, task 3): a site made from `starters/blank`, empty
 * and then with content, passes axe with the WCAG 2.0, 2.1 and 2.2 A and AA
 * rules on a desktop and a phone, under the public pages' CSP. Its theme has
 * no island: no page loads a script. A site made from `starters/blog`,
 * installed with its sample content, passes the same checks; its header menu
 * is its only script, an island.
 */
const site = `http://localhost:${STARTER_SITES.blank.port}`;
const headers = { origin: site };

test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "serial" });

const VIEWPORTS = [
  { width: 1280, height: 800 },
  { width: 375, height: 740 },
] as const;

/** Each path on each viewport, in a page of its own: the CSP's watch is set once per page. */
async function check(
  context: BrowserContext,
  path: string,
  status: number,
  island = false,
): Promise<void> {
  for (const viewport of VIEWPORTS) {
    const page = await context.newPage();
    await page.setViewportSize(viewport);
    const { errors, scripts } = watchPage(page);
    const violations = await watchPolicy(page);
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(status);
    if (island) await hydrated(page);
    const { violations: found } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
    const where = `${path} at ${viewport.width} px`;
    expect(
      found
        .filter(({ impact }) => impact === "serious" || impact === "critical")
        .map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(" ")).join(", ")}`),
      where,
    ).toEqual([]);
    if (island) {
      expect(
        scripts.some((script) => script.endsWith("/menu-toggle.js")),
        where,
      ).toBe(true);
    } else {
      expect(scripts, where).toEqual([]);
    }
    expect(errors, where).toEqual([]);
    expect(await violations(), where).toEqual([]);
    await page.close();
  }
}

test("the empty site says on its front page what to edit, and passes axe", async ({
  context,
  page,
}) => {
  await check(context, "/", 200);
  await page.goto("/");
  await expect(page.getByText("themes/starter/templates/home.liquid")).toBeVisible();
  await expect(page.getByRole("link", { name: "Open the admin" })).toHaveAttribute(
    "href",
    `${site}/admin`,
  );
  await check(context, "/no-such-page", 404);
});

test("with content, its post, page, term and 404 pass axe", async ({ browser, context, page }) => {
  const admin = await (await browser.newContext({ baseURL: site })).newPage();
  await admin.goto("/admin/sign-in");
  await admin.locator('input[type="email"]').fill(ADMIN.email);
  await admin.locator('input[type="password"]').fill(ADMIN.password);
  await admin.locator('button[type="submit"]').click();
  await expect(admin).toHaveURL(/\/admin\/$/);
  const api: APIRequestContext = admin.request;

  const term = await api.post("/api/taxonomies/categories/terms", {
    headers,
    data: { name: "Notes" },
  });
  expect(term.status()).toBe(201);
  const { id: notes } = (await term.json()) as { id: string };
  const body = (text: string) => ({
    type: "doc",
    version: 1,
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  });
  for (const [collection, values, extra] of [
    ["posts", { title: "First note", body: body("Hello") }, { terms: { categories: [notes] } }],
    ["pages", { title: "About", body: body("Who writes") }, {}],
  ] as const) {
    const created = await api.post(`/api/collections/${collection}/entries`, {
      headers,
      data: { values, status: "published", ...extra },
    });
    expect(created.status(), collection).toBe(201);
  }

  await check(context, "/", 200);
  await page.goto("/");
  await expect(page.getByRole("link", { name: "First note" })).toBeVisible();
  await expect(page.getByText("themes/starter/templates/home.liquid")).toHaveCount(0);
  await check(context, "/first-note", 200);
  await check(context, "/about", 200);
  await check(context, "/categories/notes", 200);
  await check(context, "/no-such-page", 404);
});

test("the blog starter installs with its sample content, and its pages pass axe", async ({
  context,
  page,
  request,
}) => {
  const blog = `http://localhost:${STARTER_SITES.blog.port}`;
  const dir = process.env[STARTER_SITES.blog.dirVariable] ?? "";
  const token = /\/admin\/install#token=([\w-]+)/.exec(
    readFileSync(join(dir, "server.log"), "utf8"),
  )?.[1];
  expect(token, "the installer's link in the blog site's log").toBeDefined();
  const installed = await request.post(`${blog}/api/install`, {
    headers: { origin: blog },
    data: {
      token,
      siteName: "Field Notes",
      locale: "en",
      admin: { name: "Ana", email: ADMIN.email, password: ADMIN.password },
      sampleContent: true,
    },
  });
  expect(installed.status()).toBe(201);
  await expect
    .poll(
      async () =>
        (
          (await (await request.get(`${blog}/api/system/sample-content`)).json()) as {
            status: string;
          }
        ).status,
      { timeout: 30_000 },
    )
    .toBe("loaded");

  await check(context, `${blog}/`, 200, true);
  await page.goto(`${blog}/`);
  await expect(
    page.getByRole("link", { name: "Welcome to your new site", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Notes from a new CoreLeaf site").first()).toBeVisible();
  await check(context, `${blog}/edit-this-post`, 200, true);
  await check(context, `${blog}/categories/getting-started`, 200, true);
  await check(context, `${blog}/about`, 200, true);
  await check(context, `${blog}/no-such-page`, 404, true);
});
