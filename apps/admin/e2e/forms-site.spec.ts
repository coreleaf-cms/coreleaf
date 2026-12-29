import AxeBuilder from "@axe-core/playwright";
import { type APIRequestContext, type Browser, expect, type Page, test } from "@playwright/test";
import { WCAG } from "./accessibility.ts";
import { watchPolicy } from "./policy.ts";
import { ADMIN, FORMS_SITES } from "./site.ts";

/**
 * The forms plugin's public side (phase 4 step 5d-4, ADRs 0029, 0036 and
 * 0040), in the site's language, on a site of its own for each (the form's
 * rate limit counts by address, and every test sends from this one):
 * with JavaScript the island sends the form with fetch and says what the
 * server refused by each field; without it the form is a plain one, and the
 * core's page lists what was refused, with a link back. Then the plugin's
 * deactivation: no address lost, the form gone from the page, its
 * submissions kept for when it is active again.
 */
test.describe.configure({ mode: "serial" });
test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 1280, height: 800 } });

const PLUGIN = "/api/plugins/@coreleaf/plugin-forms";
const ISLAND = /\/assets\/plugin\/[^/]+\/[0-9a-f]{16}\/dist\/client\/form\.js$/;

const LANGUAGES = {
  en: {
    send: "Send",
    required: "required",
    fix: "The form was not sent: check the marked fields.",
    missing: "Fill this in.",
    email: "Enter an email address, such as name@example.com.",
    consent: "Check this box to send the form.",
    refusedTitle: "The form was not sent",
    refusedName: "Name: Fill in this field.",
    back: "Back to the form",
    tooMany: "Too many submissions from here. Try again in a few minutes.",
  },
  es: {
    send: "Enviar",
    required: "obligatorio",
    fix: "El formulario no se envió: revisa los campos marcados.",
    missing: "Rellena este campo.",
    email: "Escribe una dirección de correo, como nombre@ejemplo.com.",
    consent: "Marca esta casilla para enviar el formulario.",
    refusedTitle: "El formulario no se envió",
    refusedName: "Name: Completa este campo.",
    back: "Volver al formulario",
    tooMany: "Demasiados envíos desde aquí. Inténtalo de nuevo en unos minutos.",
  },
} as const;

/** The site of the language being tested, its signed-in admin and their API. */
let site: string;
let admin: Page;
let api: APIRequestContext;
const origin = () => ({ origin: site });

async function signIn(browser: Browser): Promise<Page> {
  const page = await (
    await browser.newContext({ baseURL: site, storageState: { cookies: [], origins: [] } })
  ).newPage();
  await page.goto("/admin/sign-in");
  await page.locator('input[type="email"]').fill(ADMIN.email);
  await page.locator('input[type="password"]').fill(ADMIN.password);
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/admin\/$/);
  return page;
}

async function setLanguage(language: string) {
  const response = await api.put("/api/settings", {
    headers: origin(),
    // The entries move with the site's language (ADR 0012): this site's own, so confirmed.
    data: { values: { defaultLocale: language }, confirm: true },
  });
  expect(response.status(), await response.text()).toBe(200);
}

/** A form with a field of each kind the checks differ on, and a page that shows it. */
async function formOnPage(language: string): Promise<{ id: string; path: string }> {
  const created = await api.post(`${PLUGIN}/forms`, {
    headers: origin(),
    data: {
      title: `Contact ${language}`,
      enabled: true,
      fields: [
        { id: "name", type: "text", label: "Name", required: true, maxLength: 40 },
        {
          id: "email",
          type: "email",
          label: "Email",
          required: true,
          maxLength: 254,
          help: "We answer here.",
        },
        { id: "message", type: "textarea", label: "Message", required: false, maxLength: 500 },
      ],
      consent: { text: "I agree to be contacted." },
      successMessage: `Thanks (${language}): we will write back soon.`,
      successEntry: null,
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { id } = (await created.json()) as { id: string };
  const slug = `contact-${language}-${Date.now()}`;
  const page = await api.post("/api/collections/pages/entries", {
    headers: origin(),
    data: {
      values: {
        title: `Contact ${language}`,
        body: {
          type: "doc",
          version: 1,
          content: [
            { type: "paragraph", content: [{ type: "text", text: "Write to us." }] },
            { type: "forms/form", attrs: { form: id } },
          ],
        },
      },
      slug,
      status: "published",
    },
  });
  expect(page.status(), await page.text()).toBe(201);
  return { id, path: `/${slug}` };
}

async function submissions(id: string): Promise<number> {
  const response = await api.get(`${PLUGIN}/forms/${id}/submissions`);
  expect(response.status()).toBe(200);
  return ((await response.json()) as { items: unknown[] }).items.length;
}

async function axe(page: Page, where: string) {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  expect(
    violations
      .filter(({ impact }) => impact === "serious" || impact === "critical")
      .map(({ id, nodes }) => `${id}: ${nodes.map((n) => n.target.join(" ")).join(", ")}`),
    where,
  ).toEqual([]);
}

async function visitor(browser: Browser, javaScriptEnabled: boolean): Promise<Page> {
  const context = await browser.newContext({
    baseURL: site,
    javaScriptEnabled,
    storageState: { cookies: [], origins: [] },
  });
  return context.newPage();
}

for (const [language, words] of Object.entries(LANGUAGES)) {
  test.describe(language, () => {
    let form: { id: string; path: string };

    test.beforeAll(async ({ browser }) => {
      site = `http://localhost:${FORMS_SITES[language as keyof typeof FORMS_SITES].port}`;
      admin = await signIn(browser);
      api = admin.request;
      await setLanguage(language);
      form = await formOnPage(language);
    });

    test.afterAll(async () => {
      await admin.context().close();
    });

    test("with JavaScript: sent with fetch, refusals by each field, the message in place", async ({
      browser,
    }) => {
      const page = await visitor(browser, true);
      const violations = await watchPolicy(page);
      const scripts: string[] = [];
      page.on("request", (request) => {
        if (request.resourceType() === "script") scripts.push(new URL(request.url()).pathname);
      });
      const posts: string[] = [];
      page.on("request", (request) => {
        if (request.method() === "POST") posts.push(request.headers()["accept"] ?? "");
      });

      await page.goto(form.path);
      const element = page.locator(`form[data-cms-form="${form.id}"]`);
      // Hydrated: a submission goes through the island.
      await expect(element).toHaveAttribute("data-enhanced", "");
      expect(scripts.filter((script) => ISLAND.test(script))).toHaveLength(1);
      await expect(element.getByLabel(`Name (${words.required})`)).toBeVisible();

      // The browser's own checks off: what the server refuses, said by each field.
      await element.evaluate((node) => {
        (node as HTMLFormElement).noValidate = true;
      });
      await element.getByLabel(/^Email/).fill("not an address");
      await element.getByRole("button", { name: words.send }).click();
      await expect(element.getByRole("alert")).toHaveText(words.fix);
      const name = element.getByLabel(/^Name/);
      await expect(name).toBeFocused();
      await expect(name).toHaveAttribute("aria-invalid", "true");
      await expect(name).toHaveAccessibleDescription(words.missing);
      const email = element.getByLabel(/^Email/);
      await expect(email).toHaveAccessibleDescription(`We answer here. ${words.email}`);
      await expect(element.getByLabel("I agree to be contacted.")).toHaveAccessibleDescription(
        words.consent,
      );
      // Still on the page: fetch, asking for JSON.
      expect(new URL(page.url()).pathname).toBe(form.path);
      expect(posts).toEqual(["application/json"]);
      await axe(page, `${language}: refused`);

      await name.fill("Ada Lovelace");
      await email.fill("ada@example.com");
      await element.getByLabel("Message").fill("Hello there.");
      await element.getByLabel("I agree to be contacted.").check();
      await element.getByRole("button", { name: words.send }).click();
      const sent = element.getByRole("status");
      await expect(sent).toHaveText(`Thanks (${language}): we will write back soon.`);
      await expect(sent).toBeVisible();
      await expect(sent).toBeFocused();
      await expect(element.getByRole("alert")).toHaveCount(0);
      await expect(name).toHaveValue("");
      await expect(name).not.toHaveAttribute("aria-invalid");
      expect(new URL(page.url()).pathname).toBe(form.path);
      await axe(page, `${language}: sent`);
      expect(await submissions(form.id)).toBe(1);
      expect(await violations()).toEqual([]);
      await page.context().close();
    });

    test("without JavaScript: a plain form, back with its message", async ({ browser }) => {
      const page = await visitor(browser, false);
      await page.goto(form.path);
      const element = page.locator(`form[data-cms-form="${form.id}"]`);
      await expect(element).not.toHaveAttribute("data-enhanced");
      const sent = element.locator(".cms-form-sent");
      await expect(sent).toBeHidden();
      await element.getByLabel(/^Name/).fill("Grace Hopper");
      await element.getByLabel(/^Email/).fill("grace@example.com");
      await element.getByLabel("I agree to be contacted.").check();
      await element.getByRole("button", { name: words.send }).click();
      // Post/redirect/get, back to the form's message.
      await expect(page).toHaveURL(new RegExp(`${form.path}#cms-form-${form.id}-sent$`));
      await expect(sent).toBeVisible();
      await expect(sent).toHaveText(`Thanks (${language}): we will write back soon.`);
      // axe runs in the page, which runs no script here: the markup is the one checked with JavaScript.
      expect(await submissions(form.id)).toBe(2);
      await page.context().close();
    });

    test("a plain form the server refuses: the core's page, its list and its link back", async ({
      browser,
    }) => {
      // A plain submission, past the browser's checks: what a browser without the island sends.
      const page = await visitor(browser, true);
      const violations = await watchPolicy(page);
      await page.goto(form.path);
      const element = page.locator(`form[data-cms-form="${form.id}"]`);
      await expect(element).toHaveAttribute("data-enhanced", "");
      await element.getByLabel(/^Email/).fill("grace@example.com");
      const [response] = await Promise.all([
        page.waitForResponse((r) => r.request().method() === "POST"),
        element.evaluate((node) => (node as HTMLFormElement).submit()),
      ]);
      expect(response.status()).toBe(400);
      expect(await response.headerValue("cache-control")).toBe("no-store");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(words.refusedTitle);
      await expect(page.locator("html")).toHaveAttribute("lang", language);
      await expect(page.getByRole("listitem").filter({ hasText: /^Name/ })).toHaveText(
        words.refusedName,
      );
      // It never repeats what was sent.
      await expect(page.getByText("grace@example.com")).toHaveCount(0);
      await axe(page, `${language}: the core's page`);

      // Back in history: the form, as the visitor left it.
      await page.getByRole("link", { name: words.back }).click();
      await expect(page).toHaveURL(new RegExp(`${form.path}$`));
      await expect(element.getByLabel(/^Email/)).toHaveValue("grace@example.com");
      expect(await violations()).toEqual([]);
      expect(await submissions(form.id)).toBe(2);
      await page.context().close();
    });

    test("too many from one address: the island says so, and nothing is kept", async ({
      browser,
    }) => {
      // Four sent from here already; the core allows five a minute (ADR 0040).
      const page = await visitor(browser, true);
      await page.goto(form.path);
      const element = page.locator(`form[data-cms-form="${form.id}"]`);
      await expect(element).toHaveAttribute("data-enhanced", "");
      const send = async () => {
        await element.getByLabel(/^Name/).fill("Lin");
        await element.getByLabel(/^Email/).fill("lin@example.com");
        await element.getByLabel("I agree to be contacted.").check();
        await element.getByRole("button", { name: words.send }).click();
      };
      await send();
      await expect(element.getByRole("status")).toBeVisible();
      await send();
      const alert = element.getByRole("alert");
      await expect(alert).toHaveText(words.tooMany);
      await expect(alert).toBeFocused();
      expect(await submissions(form.id)).toBe(3);
      await page.context().close();
    });

    if (language === "es")
      test("deactivated: no address lost, the form gone from its page, its submissions kept", async ({
        browser,
      }) => {
        await admin.goto("/admin/plugins");
        await admin.getByRole("button", { name: "Deactivate Forms" }).click();
        const confirm = admin.getByRole("dialog", { name: "Deactivate Forms?" });
        await expect(confirm).toContainText(/Its blocks are used in \d+ entr/);
        // No address stops working: the plugin serves none of the site's pages.
        await expect(confirm).not.toContainText(/stops? working/);
        await confirm.getByRole("button", { name: "Deactivate", exact: true }).click();
        await expect(admin.getByRole("button", { name: "Activate Forms" })).toBeVisible();

        const page = await visitor(browser, true);
        const shown = await page.goto(form.path);
        expect(shown?.status()).toBe(200);
        await expect(page.getByText("Write to us.")).toBeVisible();
        await expect(page.locator("form.cms-form")).toHaveCount(0);
        await page.context().close();

        await admin.getByRole("button", { name: "Activate Forms" }).click();
        await expect(admin.getByRole("button", { name: "Deactivate Forms" })).toBeVisible();
        expect(await submissions(form.id)).toBe(3);
      });
  });
}
