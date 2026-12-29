import { expect, type Page, test } from "@playwright/test";
import { watchPolicy } from "./policy.ts";
import { ADMIN } from "./site.ts";

test("a public page breaks no rule of its policy, and the detector sees a broken one", async ({
  page,
}) => {
  const violations = await watchPolicy(page);
  const scripts: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "script") scripts.push(request.url());
  });

  const response = await page.goto("/hello");
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Hello" })).toBeVisible();
  // A page without islands has no script, and requests none.
  expect(await page.locator("script").count()).toBe(0);
  expect(scripts).toEqual([]);
  expect(response?.headers()["content-security-policy"]).toContain("script-src 'none';");
  expect(await violations()).toEqual([]);

  // The 404 too.
  expect((await page.goto("/nothing"))?.status()).toBe(404);
  expect(await violations()).toEqual([]);

  // Negative control: an inline style set by the page is refused and reported.
  await page.evaluate(() => document.body.setAttribute("style", "color: red"));
  await expect.poll(async () => (await violations()).length).toBeGreaterThan(0);
  expect((await violations()).join("\n")).toMatch(/style-src/);
});

async function signIn(page: Page, button = "Sign in") {
  await page.goto("/admin/sign-in");
  await page.getByLabel(/^(Email|Correo)/).fill(ADMIN.email);
  await page.getByLabel(/^(Password|Contraseña)/).fill(ADMIN.password);
  await page.getByRole("button", { name: button }).click();
  await expect(page).toHaveURL(/\/admin\/$/);
}

/** The value of a custom property on the public page's root. */
const property = (page: Page, name: string) =>
  page.evaluate(
    (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim(),
    name,
  );

test("a page's named template, chosen in its form, renders it on the public site", async ({
  page,
}) => {
  await signIn(page);
  const list = await page.request.get("/api/collections/pages/entries");
  const { items } = (await list.json()) as { items: { id: string; slug: string }[] };
  const about = items.find((item) => item.slug === "about");
  expect(about).toBeDefined();

  await page.goto(`/admin/content/pages/${about?.id}`);
  const template = page.getByRole("combobox", { name: "Template" });
  await expect(template).toHaveValue("");
  await expect(template.locator("option")).toHaveText(["Default", "Wide layout"]);
  await template.selectOption("wide");
  await page.getByRole("button", { name: "Update" }).first().click();
  await expect(page.getByRole("status").getByText("Saved")).toBeVisible();

  await page.goto("/about");
  await expect(page.locator('main[data-template="pages/wide"]')).toBeVisible();

  // The template merges like a field: someone else goes back to the default
  // while the title changes here; the merge keeps both.
  await page.goto(`/admin/content/pages/${about?.id}`);
  await expect(template).toHaveValue("wide");
  const read = (await (
    await page.request.get(`/api/collections/pages/entries/${about?.id}`)
  ).json()) as {
    version: number;
  };
  const theirs = await page.request.patch(`/api/collections/pages/entries/${about?.id}`, {
    headers: { origin: new URL(page.url()).origin },
    data: { template: null, expectedVersion: read.version },
  });
  expect(theirs.status()).toBe(200);
  await page
    .getByLabel(/^Title/)
    .first()
    .fill("About us");
  await page.getByRole("button", { name: "Update" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Someone else changed this entry" });
  await expect(dialog).toContainText("They changed: Template.");
  await dialog.getByRole("button", { name: "Merge and save" }).click();
  await expect(page.getByRole("status").getByText("Saved")).toBeVisible();
  await expect(template).toHaveValue("");
  const saved = (await (
    await page.request.get(`/api/collections/pages/entries/${about?.id}`)
  ).json()) as {
    template: string | null;
    values: { title: string };
  };
  expect(saved).toMatchObject({ template: null, values: { title: "About us" } });
});

test.describe
  .serial("Appearance", () => {
    test("activates a theme after its summary, and a color token reaches the public page", async ({
      page,
    }) => {
      await signIn(page);
      // A page with a named template theme-alt does not offer.
      const list = await page.request.get("/api/collections/pages/entries");
      const { items } = (await list.json()) as {
        items: { id: string; slug: string; version: number }[];
      };
      const about = items.find((item) => item.slug === "about");
      const chosen = await page.request.patch(`/api/collections/pages/entries/${about?.id}`, {
        headers: { origin: new URL(page.url()).origin },
        data: { template: "wide", expectedVersion: about?.version },
      });
      expect(chosen.status()).toBe(200);

      await page.goto("/admin/appearance/theme");
      await page.getByRole("button", { name: "Activate theme-alt" }).click();
      const dialog = page.getByRole("dialog", { name: "Activate theme-alt?" });
      await expect(dialog).toContainText("This theme does not offer some named templates");
      await expect(dialog.getByRole("listitem")).toHaveText([
        "1 entry of Pages with “Wide layout”",
      ]);
      await dialog.getByRole("button", { name: "Activate" }).click();
      await expect(page.getByRole("status")).toContainText("theme-alt is the site's theme.");

      const violations = await watchPolicy(page);
      await page.goto("/hello");
      expect(await property(page, "--color-primary")).toBe("#112233");
      const tokens = page.locator('link[rel="stylesheet"][href^="/assets/site/tokens."]');
      const before = await tokens.getAttribute("href");

      await page.goto("/admin/appearance/tokens");
      await expect(page.getByRole("group", { name: "Colors" })).toBeVisible();
      await page.getByLabel("Pick a color for primary").fill("#ff0000");
      await expect(page.getByRole("textbox", { name: "primary", exact: true })).toHaveValue(
        "#ff0000",
      );
      await page.getByRole("button", { name: "Save tokens" }).click();
      await expect(page.getByRole("status")).toContainText("Saved.");

      await page.goto("/hello");
      expect(await property(page, "--color-primary")).toBe("#ff0000");
      // A new file under a new hashed name: the old one stays cached for a year.
      const after = await tokens.getAttribute("href");
      expect(after).toMatch(/^\/assets\/site\/tokens\.[0-9a-f]+\.css$/);
      expect(after).not.toBe(before);
      const sheet = await page.request.get(after ?? "");
      expect(await sheet.text()).toContain("--color-primary:#ff0000");
      expect(await violations()).toEqual([]);
    });

    test("a block without a component is left out of the page and counted in System, with its path", async ({
      page,
    }) => {
      await page.goto("/callout");
      await expect(page.locator("article")).toHaveText("Before the callout.");
      await signIn(page);
      await page.goto("/admin/settings/system");
      const section = page.getByRole("region", { name: "Content without a component" });
      await expect(
        section.getByText(/^callout \(node\): \d+ times?, last on \/callout$/),
      ).toBeVisible();
    });

    test("a visitor's second visit is served from the page cache, and System empties it", async ({
      page,
      playwright,
      baseURL,
    }) => {
      // A visitor without a session: its own context, without the admin's cookie.
      const visitor = await playwright.request.newContext({
        ...(baseURL !== undefined && { baseURL }),
      });
      const first = await visitor.get("/hello");
      expect(first.headers()["cache-control"]).toBe("public, max-age=0, must-revalidate");
      const etag = first.headers()["etag"] ?? "";
      expect(etag).not.toBe("");
      const again = await visitor.get("/hello", { headers: { "if-none-match": etag } });
      expect(again.status()).toBe(304);
      await visitor.dispose();

      await signIn(page);
      // With a session, a page is never kept.
      const signedIn = await page.request.get("/hello");
      expect(signedIn.headers()["cache-control"]).toBe("private, no-store");
      await page.goto("/admin/settings/system");
      const section = page.getByRole("region", { name: "Page cache" });
      await expect(section.getByText(/^\d+ pages? kept, /)).toBeVisible();
      await expect(
        section.getByText(/of the visits since the server started were served from the cache\.$/),
      ).toBeVisible();
      await section.getByRole("button", { name: "Empty the page cache" }).click();
      await expect(section.getByRole("status")).toHaveText(/^Emptied: \d+ pages? dropped\.$/);
      await expect(section.getByText("0 pages kept, ", { exact: false })).toBeVisible();
    });

    test.describe("in a Spanish browser", () => {
      test.use({ locale: "es-ES" });

      test("types an oklch color, then resets it to the default", async ({ page }) => {
        await signIn(page, "Iniciar sesión");
        await page.goto("/admin/appearance/tokens");
        await expect(page.getByRole("group", { name: "Colores" })).toBeVisible();
        const primary = page.getByRole("textbox", { name: "primary", exact: true });
        await primary.fill("oklch(0.6 0.1 200)");
        await page.getByRole("button", { name: "Guardar tokens" }).click();
        await expect(page.getByRole("status")).toContainText("Guardado.");

        const violations = await watchPolicy(page);
        await page.goto("/hello");
        expect(await property(page, "--color-primary")).toBe("oklch(0.6 0.1 200)");

        await page.goto("/admin/appearance/tokens");
        await page.getByRole("button", { name: "Restablecer: primary" }).click();
        await expect(primary).toHaveValue("#112233");
        await page.getByRole("button", { name: "Guardar tokens" }).click();
        await expect(page.getByRole("status")).toContainText("Guardado.");
        await page.goto("/hello");
        expect(await property(page, "--color-primary")).toBe("#112233");
        expect(await violations()).toEqual([]);

        // The site's own theme again, for the other tests.
        const restored = await page.request.post("/api/appearance/themes/activate", {
          headers: { origin: new URL(page.url()).origin },
          data: { theme: "theme-test", confirm: true },
        });
        expect(restored.status()).toBe(200);
      });
    });
  });
