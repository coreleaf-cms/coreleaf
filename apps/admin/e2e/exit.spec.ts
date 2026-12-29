import { expect, type Page, request, test } from "@playwright/test";
import { watchPolicy } from "./policy.ts";
import { ADMIN } from "./site.ts";

/**
 * The phase 2 exit criterion (spec task 11): an editor signs in, creates a
 * post with rich text and an image, assigns a category, saves a draft and
 * publishes it; the public API returns the published entry, and not the
 * draft. Project `exit`, on a site of its own: SQLite in the CI `admin` job,
 * Postgres in the CI `postgres` job (`CMS_E2E_DATABASE_URL`).
 */

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

/** A request from the page's session, with its origin, as the admin sends it. */
async function call<T>(
  page: Page,
  method: "GET" | "POST" | "PUT" | "PATCH",
  path: string,
  data?: unknown,
) {
  const origin = new URL(page.url()).origin;
  const response = await page.request.fetch(path, {
    method,
    headers: { origin },
    ...(data !== undefined && { data }),
  });
  if (!response.ok()) {
    throw new Error(`${method} ${path}: ${response.status()} ${await response.text()}`);
  }
  return (await response.json()) as T;
}

interface PublicEntry {
  id: string;
  status: string;
  values: Record<string, unknown>;
  terms: Record<string, string[]>;
  author: Record<string, unknown> | null;
  route: { path: string; live: boolean } | null;
}

const side = (page: Page) => page.getByRole("complementary", { name: "Publishing" });

test("an editor writes a post, saves a draft and publishes it; the public API returns it", async ({
  browser,
}) => {
  const run = Date.now().toString(36);
  const temporary = "chosen by the admin";
  const password = "the editor's own password";
  const email = `elena-${run}@example.com`;

  // The admin prepares a category and the editor's account.
  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  await admin.goto("/admin/sign-in");
  await admin.getByLabel("Email").fill(ADMIN.email);
  await admin.getByLabel("Password").fill(ADMIN.password);
  await admin.getByRole("button", { name: "Sign in" }).click();
  await expect(admin.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  const origin = new URL(admin.url()).origin;
  const category = await call<{ id: string }>(admin, "POST", "/api/taxonomies/categories/terms", {
    name: `Recetas ${run}`,
  });
  await call(admin, "POST", "/api/users", {
    name: `Elena ${run}`,
    email,
    role: "editor",
    password: temporary,
  });

  // The editor signs in and chooses a password of their own.
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/admin/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(temporary);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/admin\/change-password$/);
  await page.getByLabel("Current password").fill(temporary);
  await page.getByLabel("New password", { exact: true }).fill(password);
  await page.getByLabel("Repeat the new password").fill(password);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();

  // A post with rich text, an image and a category.
  await page.goto("/admin/content/posts/new");
  await page.getByLabel(/^Title/).fill(`Pan de muerto ${run}`);
  await page.getByRole("textbox", { name: "Body" }).click();
  await page.keyboard.type("Una receta ");
  await page
    .getByRole("toolbar", { name: "Formatting" })
    .getByLabel("Bold", { exact: true })
    .click();
  await page.keyboard.type("de temporada");

  const image = `pan-${run}.png`;
  await side(page).getByRole("button", { name: "Choose image" }).click();
  const picker = page.getByRole("dialog", { name: "Choose an image" });
  await picker
    .getByLabel("Upload an image")
    .setInputFiles({ name: image, mimeType: "image/png", buffer: PNG });
  await expect(picker.getByRole("listitem", { name: image })).toContainText("Uploaded");
  await picker.getByRole("button", { name: image }).click();
  await expect(picker).toHaveCount(0);

  await side(page)
    .getByLabel("Categories: Add")
    .selectOption({ label: `Recetas ${run}` });
  await expect(side(page).getByText(`Recetas ${run}`)).toBeVisible();

  // A draft: saved, and not public.
  await page.getByRole("main").getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/content\/posts\/(?!new$)[^/]+$/);
  await expect(side(page).getByRole("region", { name: "Status" })).toContainText("Draft");
  const id = new URL(page.url()).pathname.split("/").at(-1) ?? "";

  const visitor = await request.newContext({ baseURL: origin });
  const listed = async () =>
    (
      (await (await visitor.get("/api/collections/posts/entries?limit=100")).json()) as {
        items: PublicEntry[];
      }
    ).items.map((entry) => entry.id);
  expect(await listed()).not.toContain(id);

  // Preview the current draft before publishing it.
  const opened = context.waitForEvent("page");
  await side(page).getByRole("button", { name: "Preview", exact: true }).click();
  const preview = await opened;
  await preview.waitForLoadState();
  await expect(preview.getByRole("heading", { name: `Pan de muerto ${run}` })).toBeVisible();
  await preview.close();

  // A change, then publishing.
  await page.getByLabel(/^Excerpt/).fill("Para el Día de Muertos.");
  await page.getByRole("main").getByRole("button", { name: "Publish", exact: true }).click();
  await expect(side(page).getByRole("region", { name: "Status" })).toContainText("Published");

  // The public API, without a session, returns the published post.
  expect(await listed()).toContain(id);
  const response = await visitor.get(`/api/collections/posts/entries/${id}`);
  expect(response.status()).toBe(200);
  const entry = (await response.json()) as PublicEntry;
  expect(entry.status).toBe("published");
  expect(entry.values["title"]).toBe(`Pan de muerto ${run}`);
  expect(entry.values["excerpt"]).toBe("Para el Día de Muertos.");
  expect(entry.values["body"]).toMatchObject({
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          { type: "text", text: "Una receta " },
          { type: "text", text: "de temporada", marks: [{ type: "bold" }] },
        ],
      },
    ],
  });
  expect(typeof entry.values["featuredImage"]).toBe("string");
  expect(entry.terms["categories"]).toEqual([category.id]);
  expect(entry.author).toEqual({ id: expect.any(String), name: `Elena ${run}` });
  expect(entry.route).toEqual({ path: expect.stringMatching(/^\/pan-de-muerto-/), live: true });

  // Phase 3: the base theme serves the whole site, without a server build.
  const home = await call<PublicEntry>(admin, "POST", "/api/collections/pages/entries", {
    values: { title: `Welcome ${run}` },
    status: "published",
  });
  const blog = await call<PublicEntry>(admin, "POST", "/api/collections/pages/entries", {
    values: { title: `Journal ${run}` },
    status: "published",
  });
  const menu = await call<{ id: string }>(admin, "POST", "/api/menus", {
    name: `Header ${run}`,
    items: [
      { key: "home", label: "Welcome", target: { kind: "entry", entryId: home.id } },
      { key: "post", label: "Recipe", target: { kind: "entry", entryId: id } },
      { key: "category", label: "Category", target: { kind: "term", termId: category.id } },
    ],
  });
  await call(admin, "PUT", "/api/menu-locations", { assignments: { header: menu.id } });
  await admin.goto("/admin/appearance/tokens");
  await admin.getByRole("textbox", { name: "Primary", exact: true }).fill("#2244aa");
  await admin.getByRole("button", { name: "Save tokens" }).click();
  await expect(admin.getByRole("status")).toContainText("Saved");

  const visitorContext = await browser.newContext();
  const publicPage = await visitorContext.newPage();
  const policy = await watchPolicy(publicPage);
  const scripts = new Set<string>();
  publicPage.on("request", (request) => {
    if (request.resourceType() === "script") scripts.add(new URL(request.url()).pathname);
  });
  await publicPage.goto(origin);
  await expect(
    publicPage.getByRole("heading", { name: `Pan de muerto ${run}`, exact: true }),
  ).toBeVisible();
  const oldPath = entry.route?.path ?? "";
  await publicPage.goto(origin + oldPath);
  await expect(
    publicPage.getByRole("heading", { name: `Pan de muerto ${run}`, exact: true }),
  ).toBeVisible();
  // Uploaded without alt text, the featured image is decorative (`alt=""`): no `img` role.
  await expect(publicPage.locator("article img")).toBeVisible();
  await publicPage
    .getByRole("navigation", { name: "Main", exact: true })
    .getByRole("link", { name: "Welcome" })
    .click();
  await expect(publicPage.getByRole("heading", { name: `Welcome ${run}` })).toBeVisible();
  await publicPage
    .getByRole("navigation", { name: "Main", exact: true })
    .getByRole("link", { name: "Category" })
    .click();
  await expect(
    publicPage.getByRole("heading", { name: `Recetas ${run}`, exact: true }),
  ).toBeVisible();
  expect(await policy()).toEqual([]);

  await call(admin, "PUT", "/api/settings", {
    values: {
      "reading.frontPage": home.id,
      "reading.postsPage": blog.id,
    },
  });
  await publicPage.goto(origin);
  await expect(publicPage.getByRole("heading", { name: `Welcome ${run}` })).toBeVisible();
  await publicPage.goto(origin + (blog.route?.path ?? ""));
  await expect(
    publicPage.getByRole("heading", { name: `Pan de muerto ${run}`, exact: true }),
  ).toBeVisible();
  expect((await visitor.get("/missing-phase-three")).status()).toBe(404);
  // Warm the cache, then edit the public entry: the next anonymous visit is current.
  await visitor.get(oldPath);
  const changed = await call<PublicEntry>(admin, "PATCH", `/api/collections/posts/entries/${id}`, {
    slug: `updated-recipe-${run}`,
    values: { title: `Updated recipe ${run}` },
  });
  const redirected = await visitor.get(oldPath, { maxRedirects: 0 });
  expect(redirected.status()).toBe(301);
  // Relative, or absolute on `CMS_BASE_URL` (ADR 0027): the same address either way.
  expect(new URL(redirected.headers()["location"] ?? "", origin).href).toBe(
    new URL(changed.route?.path ?? "", origin).href,
  );
  await publicPage.goto(origin + (changed.route?.path ?? ""));
  await expect(publicPage.getByRole("heading", { name: `Updated recipe ${run}` })).toBeVisible();
  expect(await policy()).toEqual([]);
  expect(
    [...scripts].every(
      (path) =>
        path.startsWith("/assets/core/") ||
        (path.startsWith("/assets/theme/") && path.endsWith("/menu-toggle.js")),
    ),
  ).toBe(true);
  await visitorContext.close();
  await adminContext.close();
  await visitor.dispose();
  await context.close();
  expect(errors).toEqual([]);
});
