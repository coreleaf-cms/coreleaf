import { createHash } from "node:crypto";
import { join } from "node:path";
import { type APIRequestContext, type Browser, expect, type Page, test } from "@playwright/test";
import { fixtureEntries, zipBytes } from "../../../scripts/pack-plugin.ts";
import { watchPolicy } from "./policy.ts";
import { ADMIN } from "./site.ts";

/**
 * The phase 4 exit criterion (spec task 6): a plugin that is not bundled,
 * built and packed as its author would ship it (`fixtures/plugin-guestbook`),
 * is uploaded from the admin, installed, approved and activated; its block,
 * its settings, its island and its public form work on the public site; it is
 * updated to a version with a new permission and a changed table, rolled
 * back, deactivated and activated again, while the bundled plugins keep
 * working. Project `phase4-exit`, on a site of its own: SQLite in the CI
 * `admin` job, Postgres in the CI `postgres` job (`CMS_E2E_PHASE4_DATABASE_URL`).
 */

const FIXTURE = join(import.meta.dirname, "../../../fixtures/plugin-guestbook");
const PACKAGE = "@coreleaf/fixture-guestbook";
const SIGN = `/api/forms/${PACKAGE}/sign`;
const COUNTER = "cms-island/guestbook-counter";

/** An edition of the fixture, built by `pnpm build`, packed in memory: never kept in the repository. */
const zipOf = (edition: "1.0.0" | "1.1.0") =>
  Buffer.from(zipBytes(fixtureEntries(FIXTURE, edition)));

test.describe.configure({ mode: "serial" });
test.setTimeout(180_000);

let site: string;
let admin: Page;
let api: APIRequestContext;
const origin = () => ({ origin: site });

async function call<T>(method: "GET" | "POST" | "PUT" | "PATCH", path: string, data?: unknown) {
  const response = await api.fetch(path, {
    method,
    headers: origin(),
    ...(data !== undefined && { data }),
  });
  expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true);
  return (await response.json()) as T;
}

async function signIn(browser: Browser, baseURL: string): Promise<Page> {
  const page = await (
    await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } })
  ).newPage();
  await page.goto("/admin/sign-in");
  await page.locator('input[type="email"]').fill(ADMIN.email);
  await page.locator('input[type="password"]').fill(ADMIN.password);
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/admin\/$/);
  return page;
}

interface Entry {
  id: string;
  version: number;
  route?: { path: string } | null;
}

const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });

/** A published page, with its body's blocks. */
async function publishPage(title: string, content: unknown[]): Promise<Entry & { path: string }> {
  const slug = `${title.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}-${Date.now()}`;
  const entry = await call<Entry>("POST", "/api/collections/pages/entries", {
    values: { title, body: { type: "doc", version: 1, content } },
    slug,
    status: "published",
  });
  return { ...entry, path: `/${slug}` };
}

/** How many visits the page cache has answered since the server started (ADR 0028). */
async function cacheHits(): Promise<number> {
  const status = await call<{ pageCache: { hits: number } | null }>("GET", "/api/system/status");
  expect(status.pageCache).not.toBeNull();
  return status.pageCache?.hits ?? 0;
}

/** A signature, sent as the island would send it: JSON back, from the site's origin. */
async function sign(visitor: APIRequestContext, fields: Record<string, string>) {
  const response = await visitor.post(SIGN, {
    headers: { ...origin(), accept: "application/json" },
    form: fields,
  });
  expect(response.status(), await response.text()).toBe(200);
  expect(await response.json()).toEqual({ signed: true });
}

test("an uploaded plugin: installed, used, updated, rolled back, deactivated and activated again", async ({
  browser,
  baseURL,
}) => {
  site = baseURL ?? "";
  admin = await signIn(browser, site);
  api = admin.request;
  const run = Date.now();

  // The bundled plugins, seeded first: a form of `forms` on a page, and a header menu.
  const form = await call<{ id: string }>("POST", "/api/plugins/@coreleaf/plugin-forms/forms", {
    title: `Contact ${run}`,
    enabled: true,
    fields: [{ id: "name", type: "text", label: "Name", required: true, maxLength: 40 }],
    consent: null,
    successMessage: "Thanks.",
    successEntry: null,
  });
  const contact = await publishPage(`Contact ${run}`, [
    paragraph("Write to us."),
    { type: "forms/form", attrs: { form: form.id } },
  ]);
  const about = await publishPage(`About ${run}`, [paragraph("A page without islands.")]);
  const menu = await call<{ id: string }>("POST", "/api/menus", {
    name: `Header ${run}`,
    items: [
      { key: "contact", label: "Contact us", target: { kind: "entry", entryId: contact.id } },
    ],
  });
  await call("PUT", "/api/menu-locations", { assignments: { header: menu.id } });

  // 1. Uploaded from the admin: it says what it may do, and nothing of it runs until activated.
  await admin.goto("/admin/plugins");
  await admin.getByRole("button", { name: "Upload plugin" }).click();
  await admin.getByLabel("Upload a plugin").setInputFiles({
    name: "guestbook-1.0.0.zip",
    mimeType: "application/zip",
    buffer: zipOf("1.0.0"),
  });
  await admin.getByRole("button", { name: "Upload", exact: true }).click();
  const uploaded = admin.getByRole("dialog", { name: "Guestbook 1.0.0 was uploaded" });
  await expect(uploaded).toContainText("Nothing of it has run.");
  await expect(uploaded).toContainText("Keep data in its own tables");
  await uploaded.getByRole("button", { name: "Install", exact: true }).click();
  await expect(uploaded).toBeHidden();
  const item = admin.getByRole("listitem").filter({ hasText: PACKAGE });
  await expect(item).toContainText("Uploaded");
  await item.getByRole("button", { name: /^Approve permissions/ }).click();
  await item.getByRole("button", { name: /^Activate/ }).click();
  await expect(item).toContainText("Active");
  await expect(item.getByRole("heading")).toContainText("1.0.0");

  // 2. Its block on a page, its island, its stylesheet: only where the block is.
  const book = await publishPage(`Guestbook ${run}`, [
    paragraph("Before the guestbook."),
    { type: "guestbook/book", attrs: { heading: `Sign here ${run}` } },
  ]);
  const visitorContext = await browser.newContext({ baseURL: site });
  const visitor = visitorContext.request;
  const publicPage = await visitorContext.newPage();
  const policy = await watchPolicy(publicPage);
  const dialogs: string[] = [];
  publicPage.on("dialog", (dialog) => {
    dialogs.push(dialog.message());
    void dialog.dismiss();
  });
  const scripts = new Set<string>();
  publicPage.on("request", (request) => {
    if (request.resourceType() === "script") scripts.add(new URL(request.url()).pathname);
  });

  const first = await visitor.get(book.path);
  expect(first.status()).toBe(200);
  const html = await first.text();
  const importMap = /<script type="importmap">([^<]*)<\/script>/.exec(html)?.[1] ?? "";
  const { imports } = JSON.parse(importMap === "" ? "{}" : importMap) as {
    imports?: Record<string, string>;
  };
  const counter = imports?.[COUNTER] ?? "";
  expect(counter).toMatch(/^\/assets\/plugin\/[^/]+\/[0-9a-f]{16}\/dist\/client\/counter\.js$/);
  const hash = createHash("sha256").update(importMap).digest("base64");
  expect(first.headers()["content-security-policy"]).toContain(`'sha256-${hash}'`);
  // The bundled SEO plugin still writes the head.
  expect(html).toContain(`<meta property="og:title" content="Guestbook ${run}"`);

  // A page without the block: the import map names every running island and
  // stays the same on every page, its hash with it (ADR 0029); what follows the
  // block is its stylesheet, its preload and its script, which this page never loads.
  const plainHtml = await (await visitor.get(about.path)).text();
  expect(plainHtml).not.toContain(`<link rel="modulepreload" href="${counter}"/>`);
  expect(plainHtml).not.toMatch(/\/assets\/plugin\/[^"]+\/styles\.css/);
  expect(plainHtml).not.toContain('class="guestbook"');
  await publicPage.goto(about.path);
  await expect(publicPage.getByText("A page without islands.")).toBeVisible();
  expect(scripts).not.toContain(counter);

  expect(html).toContain(`<link rel="modulepreload" href="${counter}"/>`);
  await publicPage.goto(book.path);
  const block = publicPage.locator(".guestbook");
  await expect(block.getByRole("heading", { name: `Sign here ${run}` })).toBeVisible();
  await expect(block).toContainText("Leave a few words.");
  await expect(block).toContainText("No one has signed yet.");
  await expect(block).toHaveAttribute("data-edition", "1.0.0");
  // The island ran: the counter speaks, and the block says it is enhanced.
  await expect(block).toHaveAttribute("data-enhanced");
  expect(scripts).toContain(counter);
  await expect(publicPage.getByRole("link", { name: "Contact us" }).first()).toBeVisible();

  // 3. The cache: the page is kept, and a signature drops only the pages tagged with its signatures.
  await visitor.get(about.path);
  let hits = await cacheHits();
  await visitor.get(book.path);
  expect(await cacheHits()).toBe(hits + 1);
  await sign(visitor, { name: "Ada", message: "First to sign." });
  hits = await cacheHits();
  const afterSign = await visitor.get(book.path);
  expect(await afterSign.text()).toContain("First to sign.");
  // Rendered again, not from the cache…
  expect(await cacheHits()).toBe(hits);
  // …while a page without the block stays cached.
  await visitor.get(about.path);
  expect(await cacheHits()).toBe(hits + 1);

  // 4. Signed from the page, without JavaScript's help: markup comes back as text.
  await publicPage.goto(book.path);
  await block.getByLabel("Your name").fill("<script>alert(1)</script>");
  await block.getByLabel("Your message").fill('<img src="x" onerror="alert(1)">');
  await block.getByRole("button", { name: "Sign" }).click();
  await expect(publicPage).toHaveURL(new RegExp(`${book.path}#guestbook-signed$`));
  const signatures = block.locator(".guestbook-signatures li");
  await expect(signatures.first()).toContainText(
    '<script>alert(1)</script>: <img src="x" onerror="alert(1)">',
  );
  await expect(block.locator(".guestbook-signatures img")).toHaveCount(0);
  await expect(signatures).toHaveCount(2);

  // 5. Its settings: a new greeting shows on the next visit.
  await admin.goto("/admin/plugins");
  await admin.getByRole("button", { name: "Settings Guestbook" }).click();
  const settings = admin.getByRole("dialog", { name: "Settings of Guestbook" });
  await settings.getByRole("textbox", { name: "Greeting" }).fill(`Welcome, ${run}.`);
  await settings.getByRole("button", { name: "Save" }).click();
  await expect(settings).toBeHidden();
  await expect
    .poll(async () => (await visitor.get(book.path)).text())
    .toContain(`Welcome, ${run}.`);

  // 6. Version 1.1.0, uploaded: its new permission waits for approval.
  await admin.getByRole("button", { name: "Upload plugin" }).click();
  await admin.getByLabel("Upload a plugin").setInputFiles({
    name: "guestbook-1.1.0.zip",
    mimeType: "application/zip",
    buffer: zipOf("1.1.0"),
  });
  await admin.getByRole("button", { name: "Upload", exact: true }).click();
  await admin
    .getByRole("dialog", { name: /Guestbook 1\.1\.0/ })
    .getByRole("button", { name: "Update to 1.1.0" })
    .click();
  let update = admin.getByRole("dialog", { name: "Update Guestbook to 1.1.0?" });
  await expect(update).toContainText("Updating approves these new permissions:");
  await expect(update).toContainText("Run scheduled jobs");
  // Not approved: nothing changes.
  await update.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(update).toBeHidden();
  await expect(item.getByRole("heading")).toContainText("1.0.0");
  await expect(item).toContainText("Active");
  expect(await (await visitor.get(book.path)).text()).toContain('data-edition="1.0.0"');
  // Approved: the new version runs, without a restart.
  await item.getByRole("button", { name: /^Update to 1\.1\.0/ }).click();
  update = admin.getByRole("dialog", { name: "Update Guestbook to 1.1.0?" });
  await expect(update).toContainText("Run scheduled jobs");
  await update.getByRole("button", { name: "Update", exact: true }).click();
  await expect(update).toBeHidden();
  await expect(item.getByRole("heading")).toContainText("1.1.0");
  await expect(item).toContainText("Active");

  await publicPage.goto(book.path);
  await expect(block).toHaveAttribute("data-edition", "1.1.0");
  await expect(block.getByLabel("Where you write from")).toBeVisible();
  await expect(signatures).toHaveCount(2);

  // 7. Content made after the update: the page edited, a signature with its new column.
  const current = await call<Entry>("GET", `/api/collections/pages/entries/${book.id}`);
  await call("PATCH", `/api/collections/pages/entries/${book.id}`, {
    expectedVersion: current.version,
    values: {
      body: {
        type: "doc",
        version: 1,
        content: [
          paragraph("Before the guestbook."),
          { type: "guestbook/book", attrs: { heading: `Sign here ${run}` } },
          paragraph("Added after the update."),
        ],
      },
    },
  });
  await sign(visitor, { name: "Grace", message: "Signed on 1.1.0.", from: "Arlington" });
  await publicPage.goto(book.path);
  await expect(signatures.first()).toContainText("Grace (Arlington): Signed on 1.1.0.");
  await expect(publicPage.getByText("Added after the update.")).toBeVisible();

  // 8. Rolled back: the dialog counts the signature it loses; the page's edit stays.
  await admin.goto("/admin/plugins");
  await item.getByRole("button", { name: "More actions for Guestbook" }).click();
  await admin.getByRole("menuitem", { name: "Roll back to 1.0.0" }).click();
  const back = admin.getByRole("dialog", { name: "Roll back Guestbook to 1.0.0?" });
  await expect(back).toContainText("1 record created since the update will be lost.");
  await back.getByRole("button", { name: "Roll back", exact: true }).click();
  await expect(back).toBeHidden();
  await expect(item.getByRole("heading")).toContainText("1.0.0");
  await expect(item).toContainText("Active");

  await publicPage.goto(book.path);
  await expect(block).toHaveAttribute("data-edition", "1.0.0");
  await expect(block).not.toContainText("Signed on 1.1.0.");
  await expect(signatures).toHaveCount(2);
  await expect(block).toContainText("First to sign.");
  await expect(publicPage.getByText("Added after the update.")).toBeVisible();

  // 9. Deactivated: the dry run says where its block is, and no address is lost.
  await item.getByRole("button", { name: /^Deactivate/ }).click();
  const deactivate = admin.getByRole("dialog", { name: "Deactivate Guestbook?" });
  await expect(deactivate).toContainText("Its blocks are used in 1 entry;");
  await expect(deactivate).not.toContainText(/stops? working/);
  await deactivate.getByRole("button", { name: "Deactivate", exact: true }).click();
  await expect(deactivate).toBeHidden();
  await expect(item).not.toContainText("Active");

  const hidden = await visitor.get(book.path);
  expect(hidden.status()).toBe(200);
  const hiddenHtml = await hidden.text();
  expect(hiddenHtml).not.toContain('class="guestbook"');
  expect(hiddenHtml).not.toContain(COUNTER);
  expect(hiddenHtml).toContain("Added after the update.");
  await admin.goto("/admin/settings/system");
  await expect(
    admin.getByText(
      "1 entry uses blocks of a deactivated plugin: they are not shown until it is activated.",
    ),
  ).toBeVisible();

  // 10. Activated again: its content and its data are where they were.
  await admin.goto("/admin/plugins");
  await item.getByRole("button", { name: /^Activate/ }).click();
  await expect(item).toContainText("Active");
  await publicPage.goto(book.path);
  await expect(block.getByRole("heading", { name: `Sign here ${run}` })).toBeVisible();
  await expect(block).toContainText(`Welcome, ${run}.`);
  await expect(signatures).toHaveCount(2);

  // The bundled plugins worked all along: the form of `forms`, the menu, the head.
  await publicPage.goto(contact.path);
  await expect(publicPage.getByRole("button", { name: "Send" })).toBeVisible();
  await expect(publicPage.getByRole("link", { name: "Contact us" }).first()).toBeVisible();
  expect(await (await visitor.get(contact.path)).text()).toContain('property="og:title"');

  expect(await policy()).toEqual([]);
  expect(dialogs).toEqual([]);
  await visitorContext.close();
});
