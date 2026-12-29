import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Cookie, expect, type Page, test } from "@playwright/test";
import { FRESH_OWNER, FRESH_SITE } from "./site.ts";

// The site the installer spec installed (project "install"): its settings
// change its content, so it is kept apart from the main site.
const site = `http://localhost:${FRESH_SITE.port}`;

interface Entry {
  id: string;
  slug: string;
  locale: string;
  route: { path: string; live: boolean } | null;
}

/** A request from the page itself: same origin, with its session. */
async function api<T>(page: Page, method: string, path: string, body?: unknown): Promise<T> {
  const result = await page.evaluate(
    async ({ method, path, body }) => {
      const response = await fetch(path, {
        method,
        headers: { "content-type": "application/json" },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
      return { status: response.status, body: (await response.json()) as unknown };
    },
    { method, path, body },
  );
  if (result.status >= 400) throw new Error(`${method} ${path}: ${JSON.stringify(result.body)}`);
  return result.body as T;
}

test.describe.configure({ mode: "serial" });

// Signed in once: each sign-in counts against the rate limit of sign-ins.
let cookies: Cookie[] | null = null;

test.beforeEach(async ({ page }) => {
  if (cookies !== null) {
    await page.context().addCookies(cookies);
    await page.goto(`${site}/admin/`);
    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
    return;
  }
  await page.goto(`${site}/admin/sign-in`);
  await page.getByLabel("Email").fill(FRESH_OWNER.email);
  await page.getByLabel("Password").fill(FRESH_OWNER.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  cookies = await page.context().cookies();
});

test("a custom permalink, built with keys, with its preview and the server's rules", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const post = await api<Entry>(page, "POST", "/api/collections/posts/entries", {
    values: { title: "Pan de muerto" },
    status: "published",
  });
  const year = new Date().getUTCFullYear();

  await page.goto(`${site}/admin/settings/links`);
  const select = page.getByLabel("Addresses of Posts");
  // The saved pattern selects its preset; each option shows an address of this site.
  await expect(select).toHaveValue("name");
  await expect(select.locator("option", { hasText: "Blog prefix" })).toHaveText(
    `Blog prefix — /blog/${post.slug}`,
  );
  await expect(page.getByText(`Preview: ${site}/${post.slug}`)).toBeVisible();
  await expect(page.getByLabel("Custom pattern")).toHaveCount(0);
  await expect(
    page.getByText("Pages use /page-name. Collections use /collection/name."),
  ).toBeVisible();

  await select.selectOption("custom");
  const pattern = page.getByLabel("Custom pattern");
  await pattern.fill("/news/");
  const keys = page.getByRole("group", { name: "Insert" });
  await keys.getByRole("button", { name: /^Year/ }).click();
  // Without :slug or :id, the server's own message, before saving.
  await expect(pattern).toHaveValue("/news/:year");
  await expect(
    page.getByText("The pattern must include :slug, :id or :path to identify the entry"),
  ).toBeVisible();
  await expect(pattern).toHaveAttribute("aria-invalid", "true");
  await keys.getByRole("button", { name: /^Post name/ }).click();
  await expect(pattern).toHaveValue("/news/:year/:slug");
  await expect(pattern).toBeFocused();
  await expect(page.getByText(`Preview: ${site}/news/${year}/${post.slug}`)).toBeVisible();

  // A reserved prefix.
  await pattern.fill("/api/:slug");
  await expect(page.getByText(/cannot start with a reserved prefix/)).toBeVisible();
  await pattern.fill("/news/:year/:slug");

  const bar = page.getByRole("region", { name: "Unsaved changes" });
  await bar.getByRole("button", { name: "Save changes" }).click();
  const dialog = page.getByRole("dialog", { name: "Change published content?" });
  await expect(dialog).toContainText("changes the address of 1 published post");
  await dialog.getByRole("button", { name: "Apply the changes" }).click();
  await expect(page.getByRole("status")).toHaveText("Settings saved.");

  const moved = await api<Entry>(page, "GET", `/api/collections/posts/entries/${post.id}`);
  expect(moved.route).toEqual({ path: `/news/${year}/${post.slug}`, live: true });
  await page.reload();
  await expect(page.getByLabel("Addresses of Posts")).toHaveValue("custom");
  await expect(page.getByLabel("Custom pattern")).toHaveValue("/news/:year/:slug");
  expect(errors).toEqual([]);
});

test("changing the site's language moves its content, once confirmed", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const draft = await api<Entry>(page, "POST", "/api/collections/posts/entries", {
    values: { title: "Conchas" },
  });
  await api(page, "PUT", "/api/singletons/contact", {
    values: { email: "hola@example.com" },
  });
  const before = await api<{ items: Entry[]; total: number }>(
    page,
    "GET",
    "/api/collections/posts/entries?limit=100&trashed=include",
  );
  expect(before.items.every((entry) => entry.locale === "es")).toBe(true);
  // The installer's sample content added a page (ADR 0063): it moves too.
  const pages = await api<{ total: number }>(
    page,
    "GET",
    "/api/collections/pages/entries?limit=100&trashed=include",
  );

  await page.goto(`${site}/admin/settings/language`);
  const language = page.getByRole("combobox", { name: "Site language" });
  await expect(language).toHaveValue("Español");
  await language.fill("mexico");
  await page.getByRole("option", { name: /Español \(México\)/ }).click();
  await expect(language).toHaveValue("Español (México)");

  const bar = page.getByRole("region", { name: "Unsaved changes" });
  await bar.getByRole("button", { name: "Save changes" }).click();
  const dialog = page.getByRole("dialog", { name: "Change published content?" });
  await expect(dialog).toContainText(
    `${before.total + pages.total} entries will move to Español (México).`,
  );
  await expect(dialog).toContainText("1 singleton will move to Español (México).");
  // Cancelling changes nothing.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect((await api<Entry>(page, "GET", `/api/collections/posts/entries/${draft.id}`)).locale).toBe(
    "es",
  );

  await bar.getByRole("button", { name: "Save changes" }).click();
  await dialog.getByRole("button", { name: "Apply the changes" }).click();
  await expect(page.getByRole("status")).toHaveText("Settings saved.");

  const after = await api<{ items: Entry[] }>(
    page,
    "GET",
    "/api/collections/posts/entries?limit=100&trashed=include",
  );
  expect(after.items.map((entry) => entry.locale)).toEqual(before.items.map(() => "es-MX"));
  const published = after.items.find((entry) => entry.route?.live === true);
  expect(published).toBeDefined();
  expect(await api<{ locale: string }>(page, "GET", "/api/site")).toMatchObject({
    locale: "es-MX",
  });
  expect(await api(page, "GET", "/api/singletons/contact")).toMatchObject({
    locale: "es-MX",
    exists: true,
    values: { email: "hola@example.com" },
  });
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Site language" })).toHaveValue(
    "Español (México)",
  );
  expect(errors).toEqual([]);
});

/** Creates a collection the way the admin does: planned, then applied by its hash. */
async function createCollection(page: Page, slug: string) {
  const definition = {
    slug,
    labels: { singular: slug, plural: slug },
    fields: [
      { name: "title", label: "Title", type: "text" },
      { name: "body", label: "Body", type: "text" },
    ],
  };
  const plan = await api<{ planHash: string }>(
    page,
    "POST",
    "/api/schema/collections?dryRun=true",
    definition,
  );
  await api(page, "POST", `/api/schema/collections?expectedPlanHash=${plan.planHash}`, definition);
}

test("config files: export, drift, and an import reviewed, refused when stale, then applied", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const folder = join(process.env[FRESH_SITE.dirVariable] ?? "", "config");

  await page.goto(`${site}/admin/settings/config`);
  await expect(page.getByRole("heading", { name: "Config files", level: 1 })).toBeVisible();
  await createCollection(page, "notes");
  await page.reload();
  await expect(page.getByText("The structure or the settings changed")).toBeVisible();

  // Structure points to the config files while they differ.
  await page.goto(`${site}/admin/structure`);
  await page.getByRole("link", { name: "Export or import in Config files" }).click();
  await expect(page).toHaveURL(/\/admin\/settings\/config$/);

  await page.getByRole("button", { name: "Export to the config folder" }).click();
  await expect(page.getByText(/^Exported: \d+ files written/)).toBeVisible();
  await expect(page.getByText("The database matches the config files.")).toBeVisible();

  // The file in version control loses a field that has content.
  for (const title of ["One", "Two"]) {
    await api(page, "POST", "/api/collections/notes/entries", { values: { title, body: "x" } });
  }
  const file = join(folder, "collections/notes.json");
  const exported = JSON.parse(readFileSync(file, "utf8")) as {
    collection: { fields: { name: string }[] };
  };
  exported.collection.fields = exported.collection.fields.filter((f) => f.name !== "body");
  writeFileSync(file, `${JSON.stringify(exported, null, 2)}\n`);

  await page.getByRole("button", { name: "Review import" }).click();
  const plan = page.getByRole("region", { name: "What importing does" });
  await expect(plan).toContainText("Changes the collection notes");
  await expect(plan).toContainText("body");
  const apply = plan.getByRole("button", { name: "Import" });
  await expect(apply).toBeDisabled();
  await plan.getByLabel("I understand that stored data is lost or changed.").check();

  // The site changes before applying: nothing is imported, the new plan is shown.
  await createCollection(page, "drafts");
  await apply.click();
  await expect(page.getByText("The site changed since you reviewed the plan.")).toBeVisible();
  await expect(plan).toContainText("Keeps the collection drafts, which has no file");
  await expect(apply).toBeDisabled();
  await plan.getByLabel("I understand that stored data is lost or changed.").check();
  await apply.click();
  await expect(
    page.getByText(/^Imported\. The copy of the database from before is at /),
  ).toBeVisible();

  const fields = await api<{ definition: { fields: { name: string }[] } }>(
    page,
    "GET",
    "/api/schema/collections/notes",
  );
  expect(fields.definition.fields.map((f) => f.name)).toEqual(["title"]);
  expect(errors).toEqual([]);
});

test("system: a plugin's hooks switched off after failing, with its error as plain text", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  // `e2e-site.ts` registers a hook that fails for this title; five failures switch it off.
  for (let i = 0; i < 5; i += 1) {
    await api(page, "POST", "/api/collections/posts/entries", {
      values: { title: "Break the hook" },
    });
  }
  await page.goto(`${site}/admin/`);
  const alert = page.getByRole("alert").filter({ hasText: "Hooks switched off after failing" });
  await expect(alert).toContainText("e2e-failing-plugin");
  await alert.getByRole("link", { name: "See System" }).click();
  await expect(page).toHaveURL(/\/admin\/settings\/system$/);

  const main = page.getByRole("main");
  await expect(main.getByRole("list", { name: "Switched-off plugins" })).toHaveText(
    "e2e-failing-plugin",
  );
  await expect(main).toContainText("e2e-failing-plugin switched off after 5 failures.");
  const error = main.getByText('<img src=x onerror="alert(1)"> The mail server refused:');
  await expect(error).toBeVisible();
  // Plain text, cut to 300 characters, without a stack.
  expect(Array.from((await error.textContent()) ?? "")).toHaveLength(300);
  await expect(main.locator("img")).toHaveCount(0);
  // No stack line in the event: the whole error stays in the server's log.
  expect(await main.getByRole("region", { name: "Events" }).textContent()).not.toMatch(/\n\s+at /);
  expect(errors).toEqual([]);
});

test("system: the theme, the site's notices and the template errors, from the dashboard", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${site}/admin/`);
  // The site's cms.config.ts lists a theme that is not installed.
  const alert = page.getByRole("alert").filter({ hasText: "notice about the site" });
  await expect(alert).toHaveText("There is 1 notice about the site. See System");
  await alert.getByRole("link", { name: "See System" }).click();
  await expect(page).toHaveURL(/\/admin\/settings\/system$/);

  const main = page.getByRole("main");
  const theme = main.getByRole("region", { name: "Theme" });
  await expect(theme).toContainText(/The site uses @coreleaf\/theme-base \d+\.\d+\.\d+\./);
  await expect(theme).toContainText("@coreleaf/theme-base");
  await expect(theme).toContainText("./themes/missing");
  await expect(theme).toContainText("Cannot be used: themes: ./themes/missing is not a folder");
  const notices = main.getByRole("region", { name: "Notices" });
  await expect(notices).toContainText("A theme cannot be used. theme:./themes/missing");
  await expect(main.getByRole("region", { name: "Template errors" })).toContainText("None.");
  await expect(main.getByRole("region", { name: "Content without a component" })).toContainText(
    "None.",
  );
  await expect(main).toContainText("kept in memory since the server started");
  expect(errors).toEqual([]);
});

test("reading: a static front page, a posts page kept while unused, and search engines discouraged", async ({
  page,
  browser,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const home = await api<Entry>(page, "POST", "/api/collections/pages/entries", {
    values: { title: "Welcome home" },
    status: "published",
  });
  const blog = await api<Entry>(page, "POST", "/api/collections/pages/entries", {
    values: { title: "Journal" },
  });

  await page.goto(`${site}/admin/settings/reading`);
  await expect(page.getByRole("heading", { name: "Reading" })).toBeVisible();
  const latest = page.getByRole("radio", { name: "Latest posts" });
  await expect(latest).toBeChecked();
  // Unused while the front page shows the posts: read-only, with why.
  const postsPage = page.getByLabel("Posts page", { exact: true });
  await expect(postsPage).toBeDisabled();
  await expect(page.getByText("Used only while the front page is a static page")).toBeVisible();
  // Locked in cms.config.ts: read-only.
  const perPage = page.getByLabel("Entries per page");
  await expect(perPage).toBeDisabled();
  await expect(perPage).toHaveValue("5");
  await expect(page.getByText(/At most 100\. Defined in cms\.config\.ts/)).toBeVisible();

  await page.getByRole("radio", { name: "A static page" }).check();
  await page.getByLabel("Front page", { exact: true }).selectOption({ label: "Welcome home" });
  await expect(postsPage).toBeEnabled();
  await postsPage.selectOption({ label: "Journal" });
  await expect(
    page.getByText("This page is not published: until it is, the posts have no page of their own."),
  ).toBeVisible();
  await page.getByRole("checkbox", { name: /Discourage search engines/ }).check();
  const bar = page.getByRole("region", { name: "Unsaved changes" });
  await bar.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status").getByText("Settings saved")).toBeVisible();

  const values = async () =>
    Object.fromEntries(
      (
        await api<{ settings: { key: string; value: unknown }[] }>(page, "GET", "/api/settings")
      ).settings.map((setting) => [setting.key, setting.value]),
    );
  expect(await values()).toMatchObject({
    "reading.frontPage": home.id,
    "reading.postsPage": blog.id,
    "reading.discourageSearchEngines": true,
  });
  expect(await (await page.request.get(`${site}/robots.txt`)).text()).toBe(
    "User-agent: *\nDisallow: /\n",
  );

  // A visitor sees the page at `/`, and the posts' listing on the posts page once it is published.
  await api(page, "PATCH", `/api/collections/pages/entries/${blog.id}`, { status: "published" });
  await api(page, "POST", "/api/collections/posts/entries", {
    values: { title: "Rye and honey" },
    status: "published",
  });
  const visitor = await browser.newContext();
  const front = await visitor.request.get(`${site}/`);
  expect(front.status()).toBe(200);
  expect(await front.text()).toContain("Welcome home");
  const listing = await visitor.request.get(`${site}/${blog.slug}`);
  expect(listing.status()).toBe(200);
  expect(await listing.text()).toContain("Rye and honey");
  await visitor.close();

  // Back to the latest posts: the posts page keeps its value, read-only.
  await latest.check();
  await expect(postsPage).toBeDisabled();
  await expect(postsPage).toHaveValue(blog.id);
  await page.getByRole("checkbox", { name: /Discourage search engines/ }).uncheck();
  await bar.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status").getByText("Settings saved")).toBeVisible();
  expect(await values()).toMatchObject({
    "reading.frontPage": "posts",
    "reading.postsPage": blog.id,
    "reading.discourageSearchEngines": false,
  });
  expect(errors).toEqual([]);
});

test("reading: the screen in Spanish", async ({ page, browser }) => {
  const context = await browser.newContext({
    locale: "es-ES",
    storageState: await page.context().storageState(),
  });
  const spanish = await context.newPage();
  await spanish.goto(`${site}/admin/settings/reading`);
  await expect(spanish.getByRole("heading", { name: "Lectura" })).toBeVisible();
  await expect(spanish.getByRole("group", { name: "La portada muestra" })).toBeVisible();
  await expect(spanish.getByRole("radio", { name: "Las últimas entradas" })).toBeChecked();
  await expect(spanish.getByLabel("Página de entradas", { exact: true })).toBeDisabled();
  await expect(spanish.getByText(/Como máximo 100\. Definido en cms\.config\.ts/)).toBeVisible();
  await spanish.getByRole("radio", { name: "Una página estática" }).check();
  await expect(spanish.getByLabel("Portada", { exact: true })).toBeEnabled();
  await expect(
    spanish.getByRole("checkbox", { name: /Disuadir a los motores de búsqueda/ }),
  ).not.toBeChecked();
  await context.close();
});

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

test("the site's identity: its logo in General, its social links, and the theme's settings", async ({
  page,
  browser,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const bar = page.getByRole("region", { name: "Unsaved changes" });
  const logoName = `logo-${Date.now().toString(36)}.png`;

  // The logo: an image of the library, chosen in General.
  await page.goto(`${site}/admin/settings/general`);
  await page.getByRole("button", { name: "Logo Choose image" }).click();
  const picker = page.getByRole("dialog", { name: "Choose an image" });
  await picker.getByLabel("Upload an image").setInputFiles({
    name: logoName,
    mimeType: "image/png",
    buffer: PNG,
  });
  await picker.getByRole("button", { name: logoName }).click();
  // The icon: the same image, from the library this time.
  await page.getByRole("button", { name: "Site icon Choose image" }).click();
  await page
    .getByRole("dialog", { name: "Choose an image" })
    .getByRole("button", { name: logoName })
    .click();
  await bar.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status").getByText("Settings saved")).toBeVisible();

  // The social links: their own page, in Settings' index under Site.
  await page.goto(`${site}/admin/settings`);
  await page.getByRole("link", { name: /Social links/ }).click();
  await expect(page.getByRole("heading", { name: "Social links", level: 1 })).toBeVisible();
  await expect(page.getByText("No links yet.")).toBeVisible();
  await page.getByRole("button", { name: "Add a link" }).click();
  await page.getByLabel("Address").fill("http://instagram.com/notebook");
  await bar.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Enter an https: address.")).toBeVisible();
  await page.getByLabel("Address").fill("https://instagram.com/notebook");
  await page.getByRole("button", { name: "Add a link" }).click();
  await page.getByLabel("Network").nth(1).selectOption("other");
  await page.getByLabel("Address").nth(1).fill("https://mastodon.social/@notebook");
  await page.getByLabel("Name", { exact: true }).fill("Mastodon");
  await page.getByRole("button", { name: "Move link 2 up" }).click();
  await bar.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status").getByText("Settings saved")).toBeVisible();

  // The base theme's setting, in Appearance › Theme settings.
  await page.goto(`${site}/admin/appearance`);
  await page.getByRole("link", { name: "Theme settings" }).click();
  await page.getByLabel("Footer text").fill("Calle 1\nCaracas");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByRole("status").getByText("Saved.")).toBeVisible();

  // The public site shows all three.
  const visitor = await browser.newContext();
  const home = await visitor.newPage();
  await home.goto(`${site}/`);
  await expect(home.locator(".site-name img.site-logo")).toBeVisible();
  // The core links the icon, made square at its sizes.
  const touch = await home.locator('link[rel="apple-touch-icon"]').getAttribute("href");
  const served = await home.request.get(`${site}${touch ?? ""}`);
  expect([served.status(), served.headers()["content-type"]]).toEqual([200, "image/png"]);
  const footer = home.getByRole("contentinfo");
  await expect(footer.getByText(/Calle 1\s+Caracas/)).toBeVisible();
  // The site speaks Spanish since the language test: the theme names the list in it.
  const social = footer.getByRole("list", { name: "Redes sociales" });
  await expect(social.getByRole("link")).toHaveText(["Mastodon", "Instagram"]);
  await visitor.close();

  // The logo holds its file: deleting it says where it is used.
  await page.goto(`${site}/admin/media`);
  await page.getByRole("button", { name: `Details of ${logoName}` }).click();
  await page
    .getByRole("dialog", { name: logoName })
    .getByRole("button", { name: "Delete" })
    .click();
  const confirm = page.getByRole("dialog", { name: `Delete ${logoName}?` });
  await confirm.getByRole("button", { name: "Delete" }).click();
  await expect(confirm.getByText("It cannot be deleted while it is in use:")).toBeVisible();
  await expect(
    confirm.getByRole("link", { name: "The site's logo (Settings › General)" }),
  ).toBeVisible();
  await confirm.getByRole("button", { name: "Cancel" }).click();

  // The same screens in Spanish.
  const context = await browser.newContext({
    locale: "es-ES",
    storageState: await page.context().storageState(),
  });
  const spanish = await context.newPage();
  await spanish.goto(`${site}/admin/settings/social`);
  await expect(spanish.getByRole("heading", { name: "Redes sociales", level: 1 })).toBeVisible();
  await expect(spanish.getByRole("button", { name: "Bajar el enlace 1" })).toBeVisible();
  await spanish.goto(`${site}/admin/appearance/settings`);
  await expect(spanish.getByRole("heading", { name: "Ajustes del tema" })).toBeVisible();
  await expect(spanish.getByLabel("Texto del pie")).toHaveValue("Calle 1\nCaracas");
  await context.close();

  // Put the site back as the other tests expect it.
  await api(page, "PUT", "/api/settings", {
    values: { "site.logo": null, "site.icon": null, "site.social": [] },
  });
  await api(page, "PUT", "/api/appearance/settings", { values: { footer_text: null } });
  expect(errors).toEqual([]);
});
