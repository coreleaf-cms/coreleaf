import { expect, type Page, test } from "@playwright/test";
import { checkPage } from "./accessibility.ts";
import { watchPolicy } from "./policy.ts";
import { ADMIN } from "./site.ts";

/**
 * The bundled sections plugin (phase 4 step 2e, ADR 0036): its blocks meet
 * WCAG 2.2 AA with the default tokens, and an editor inserts a hero, publishes
 * it, deactivates the plugin (the block is hidden and counted, its content
 * kept) and activates it again, in English and in Spanish. Serial: the
 * deactivation is the whole site's, and the accessibility page must not see it.
 */
test.describe.configure({ mode: "serial" });

/** Relative luminance of an sRGB colour (WCAG 2.2, 1.4.3). */
function luminance([r, g, b]: readonly number[]): number {
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r ?? 0) + 0.7152 * channel(g ?? 0) + 0.0722 * channel(b ?? 0);
}

function contrast(a: readonly number[], b: readonly number[]): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
}

/**
 * The colours of each element `selector` finds: its text, the background it
 * is painted on (its own or the first opaque one behind it), its edge (its
 * own background when opaque, else its border), and what surrounds it (the
 * first opaque background behind its parent).
 */
function colorsOf(page: Page, selector: string) {
  return page.locator(selector).evaluateAll((elements) => {
    const rgb = (value: string) => {
      const match = /rgba?\(([^)]+)\)/.exec(value);
      const parts = (match?.[1] ?? "")
        .split(/[\s,/]+/)
        .filter(Boolean)
        .map(Number);
      return { rgb: parts.slice(0, 3), alpha: parts[3] ?? 1 };
    };
    const background = (element: Element | null): number[] => {
      for (let node: Element | null = element; node !== null; node = node.parentElement) {
        const color = rgb(getComputedStyle(node).backgroundColor);
        if (color.alpha === 1) return color.rgb;
      }
      return [255, 255, 255];
    };
    return elements.map((element) => {
      const style = getComputedStyle(element);
      const own = rgb(style.backgroundColor);
      return {
        text: element.textContent?.trim() ?? "",
        color: rgb(style.color).rgb,
        background: background(element),
        edge: own.alpha === 1 ? own.rgb : rgb(style.borderTopColor).rgb,
        surround: background(element.parentElement),
      };
    });
  });
}

const SECTIONS = "/sections";

for (const [viewport, size] of [
  ["a desktop", { width: 1280, height: 800 }],
  ["a phone", { width: 375, height: 740 }],
] as const) {
  test(`every variant of the sections has no serious accessibility violation on ${viewport}`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await checkPage(page, SECTIONS, 200);
    await expect(page.locator(".sections-hero")).toHaveCount(2);
    await expect(page.locator(".sections-features li")).toHaveCount(3);
    await expect(page.locator(".sections-cta")).toHaveCount(3);
    // The decorative image is skipped by screen readers; the hero without one has none.
    await expect(page.locator(".sections-hero").first().locator("img")).toHaveCount(0);
    await expect(page.locator(".sections-hero-image")).toHaveAttribute("alt", "");
  });
}

test("each button style and the blocks' text keep their contrast with the default tokens", async ({
  page,
}) => {
  await page.goto(SECTIONS);
  const buttons = await colorsOf(page, ".sections-button");
  expect(buttons.map((button) => button.text)).toEqual([
    "Read about us",
    "Get started",
    "Learn more",
    "Contact us",
  ]);
  for (const button of buttons) {
    // Text: 4.5:1 (1.4.3); the button against what surrounds it, filled or outlined: 3:1 (1.4.11).
    expect(contrast(button.color, button.background), button.text).toBeGreaterThanOrEqual(4.5);
    expect(contrast(button.edge, button.surround), button.text).toBeGreaterThanOrEqual(3);
  }
  // Filled with the primary colour, outlined on the page: two styles, not one.
  const [, filled, outlined, unstyled] = buttons;
  expect(filled?.background).toEqual([29, 78, 216]);
  expect(unstyled?.background).toEqual(filled?.background);
  expect(outlined?.background).toEqual([255, 255, 255]);
  expect(outlined?.color).toEqual([29, 78, 216]);

  const text = await colorsOf(
    page,
    ".sections-hero h2, .sections-hero p, .sections-features h2, .sections-features h3, .sections-features p, .sections-cta h2, .sections-cta p",
  );
  expect(text.length).toBeGreaterThan(10);
  for (const item of text) {
    expect(contrast(item.color, item.background), item.text).toBeGreaterThanOrEqual(4.5);
  }
});

const LANGUAGES = {
  English: {
    locale: "en-US",
    signIn: { email: /^Email/, password: /^Password/, button: "Sign in" },
    title: /^Title/,
    body: "Body",
    slash: "/hero",
    hero: "Hero",
    fields: { heading: "Heading", text: "Text", linkLabel: "Link text", linkUrl: "Link address" },
    insert: "Insert",
    publish: "Publish",
    plugin: "Sections",
    activate: "Activate",
    deactivate: "Deactivate",
    deactivateTitle: "Deactivate Sections?",
    used: /Its blocks are used in (\d+) entr/,
    notice: (count: number) => `${count} entries use blocks of a deactivated plugin`,
  },
  Spanish: {
    locale: "es-ES",
    signIn: { email: /^Correo/, password: /^Contraseña/, button: "Iniciar sesión" },
    title: /^(Title|Título)/,
    body: /^(Body|Cuerpo|Contenido)$/,
    slash: "/portada",
    hero: "Portada",
    fields: {
      heading: "Título",
      text: "Texto",
      linkLabel: "Texto del enlace",
      linkUrl: "Dirección del enlace",
    },
    insert: "Insertar",
    publish: "Publicar",
    plugin: "Secciones",
    activate: "Activar",
    deactivate: "Desactivar",
    deactivateTitle: "¿Desactivar Secciones?",
    used: /Sus bloques se usan en (\d+) entrada/,
    notice: (count: number) => `${count} entradas usan bloques de un plugin desactivado`,
  },
} as const;

for (const [language, words] of Object.entries(LANGUAGES)) {
  test.describe(`in ${language}`, () => {
    test.use({ locale: words.locale, viewport: { width: 1280, height: 800 } });

    test("inserts a hero, publishes it, hides it while the plugin is deactivated, and shows it again", async ({
      page,
    }) => {
      await page.goto("/admin/sign-in");
      await page.getByLabel(words.signIn.email).fill(ADMIN.email);
      await page.getByLabel(words.signIn.password).fill(ADMIN.password);
      await page.getByRole("button", { name: words.signIn.button }).click();
      await expect(page).toHaveURL(/\/admin\/$/);

      // Insert a hero from the slash menu, with its generated form, and publish.
      const run = `${language} ${Date.now()}`;
      await page.goto("/admin/content/pages/new");
      // The first: the SEO panel has a title of its own.
      await page.getByLabel(words.title).first().fill(`Hero ${run}`);
      await page.getByRole("textbox", { name: words.body }).click();
      await page.keyboard.type("Before the hero.");
      await page.keyboard.press("Enter");
      await page.keyboard.type(words.slash);
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", { name: words.hero });
      await dialog
        .getByRole("textbox", { name: new RegExp(`^${words.fields.heading}`) })
        .fill(`Welcome ${run}`);
      await dialog.getByLabel(words.fields.text, { exact: true }).fill("Built from a section.");
      await dialog.getByLabel(words.fields.linkLabel).fill("About");
      await dialog.getByLabel(words.fields.linkUrl).fill("/about");
      await dialog.getByRole("button", { name: words.insert }).click();
      await expect(dialog).toBeHidden();
      await expect(page.locator('[data-block="sections/hero"]')).toContainText(`Welcome ${run}`);
      await page.getByRole("button", { name: words.publish }).first().click();
      await expect(page).toHaveURL(/\/admin\/content\/pages\/[0-9a-f-]{36}$/);
      const id = page.url().split("/").at(-1);
      const entry = await page.request.get(`/api/collections/pages/entries/${id}`);
      const { slug, status } = (await entry.json()) as { slug: string; status: string };
      expect(status).toBe("published");
      const path = `/${slug}`;

      // On the site: the hero, its stylesheet, and nothing the policy blocks.
      const violations = await watchPolicy(page);
      await page.goto(path);
      const hero = page.locator(".sections-hero");
      await expect(hero.getByRole("heading", { level: 2 })).toHaveText(`Welcome ${run}`);
      await expect(hero.getByRole("link", { name: "About" })).toHaveAttribute("href", "/about");
      const stylesheet = page.locator('link[rel="stylesheet"][href^="/assets/plugin/"]');
      await expect(stylesheet).toHaveCount(1);
      expect(await violations()).toEqual([]);
      // Only pages that use a block link its stylesheet.
      await page.goto("/about");
      await expect(stylesheet).toHaveCount(0);

      // Deactivated: the dialog counts the entries, the site hides the block.
      await page.goto("/admin/plugins");
      await page.getByRole("button", { name: `${words.deactivate} ${words.plugin}` }).click();
      const confirm = page.getByRole("dialog", { name: words.deactivateTitle });
      await expect(confirm).toContainText(words.used);
      const count = Number(words.used.exec((await confirm.textContent()) ?? "")?.[1]);
      // The seeded page and this one, at least.
      expect(count).toBeGreaterThanOrEqual(2);
      await confirm.getByRole("button", { name: words.deactivate, exact: true }).click();
      await expect(
        page.getByRole("button", { name: `${words.activate} ${words.plugin}` }),
      ).toBeVisible();

      await page.goto(path);
      await expect(page.getByText("Before the hero.")).toBeVisible();
      await expect(page.locator(".sections-block")).toHaveCount(0);
      await expect(page.getByText(`Welcome ${run}`)).toHaveCount(0);
      await expect(stylesheet).toHaveCount(0);

      await page.goto("/admin/settings/system");
      await expect(page.getByText(words.notice(count))).toBeVisible();

      // Active again: back as it was, and nothing left in System.
      await page.goto("/admin/plugins");
      await page.getByRole("button", { name: `${words.activate} ${words.plugin}` }).click();
      await expect(
        page.getByRole("button", { name: `${words.deactivate} ${words.plugin}` }),
      ).toBeVisible();
      await page.goto(path);
      await expect(hero.getByRole("heading", { level: 2 })).toHaveText(`Welcome ${run}`);
      await expect(stylesheet).toHaveCount(1);
      await page.goto("/admin/settings/system");
      await expect(page.getByText(words.notice(count))).toHaveCount(0);
    });
  });
}
