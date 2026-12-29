import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { checkPage, hydrated, WCAG, watchPage } from "./accessibility.ts";
import { watchPolicy } from "./policy.ts";
import { ADMIN } from "./site.ts";

/**
 * The base theme's accessibility (phase 3 task 4): axe with the WCAG 2.0,
 * 2.1 and 2.2 A and AA rules on a page of every level of the hierarchy, on a
 * desktop and a phone. A serious or critical violation fails; moderate and
 * minor ones are listed in the report without failing.
 */
const PAGES = [
  ["the front page", "/", 200],
  ["its second page", "/?page=2", 200],
  ["a post", "/third-time", 200],
  ["a page", "/about", 200],
  ["an archive", "/products", 200],
  ["a product's fields", "/products/large-lamp", 200],
  ["a term", "/categories/news", 200],
  ["the 404", "/no-such-page", 404],
] as const;

for (const [viewport, size] of [
  ["a desktop", { width: 1280, height: 800 }],
  ["a phone", { width: 375, height: 740 }],
] as const) {
  test.describe(`on ${viewport}`, () => {
    test.use({ viewport: size });
    for (const [name, path, status] of PAGES) {
      test(`${name} has no serious accessibility violation`, async ({ page }) => {
        await checkPage(page, path, status);
      });
    }
  });
}

const HOSTILE_LABEL = `Odd "' <b>&amp;</b></script><img src=x onerror=alert(1)> \u2028\u2029 😀 ñandú`;

const PHONE = { width: 375, height: 740 };

/** Layout shifts from the first paint, the island's mount included, in `window.__shifts`. */
async function measureShifts(page: Page) {
  await page.addInitScript(() => {
    const shifts = { total: 0 };
    Object.assign(window, { __shifts: shifts });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & {
        value: number;
        hadRecentInput: boolean;
      })[]) {
        if (!entry.hadRecentInput) shifts.total += entry.value;
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
  return () =>
    page.evaluate(() => (window as unknown as { __shifts: { total: number } }).__shifts.total);
}

/** The small screen's menu: a native <details>, enhanced by the theme's island. */
const mobileMenu = (page: Page) => {
  const details = page.locator("details.nav-mobile");
  return {
    details,
    summary: details.locator("summary"),
    nav: details.getByRole("navigation", { name: "Main" }),
  };
};

test.describe("the header menu on a phone", () => {
  test.use({ viewport: PHONE });

  test("is folded from the first paint: no layout shift in three slow loads", async ({ page }) => {
    const shifts = await measureShifts(page);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 150,
      downloadThroughput: (1.6 * 1024 * 1024) / 8,
      uploadThroughput: (750 * 1024) / 8,
    });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    const measured: number[] = [];
    for (let load = 0; load < 3; load += 1) {
      await page.goto("/");
      await hydrated(page);
      measured.push(await shifts());
    }
    test.info().annotations.push({
      type: "CLS",
      description: `${measured.map((value) => value.toFixed(4)).join(", ")} on a phone, at /`,
    });
    for (const value of measured) expect(value).toBeLessThan(0.01);
  });

  test("with the island: the keyboard opens it, Escape closes it, and so do a click outside and a link", async ({
    page,
  }) => {
    const { errors } = watchPage(page);
    const violations = await watchPolicy(page);
    await page.goto("/");
    await hydrated(page);
    const { details, summary, nav } = mobileMenu(page);
    await expect(summary).toBeVisible();
    await expect(nav).toBeHidden();
    await expect(page.locator("nav.menu-header")).toBeHidden();

    // The skip link, the site's name, then the summary.
    for (let i = 0; i < 3; i += 1) await page.keyboard.press("Tab");
    await expect(summary).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(nav).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(nav.getByRole("link", { name: "About" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(nav).toBeHidden();
    await expect(summary).toBeFocused();

    await summary.click();
    await expect(details).toHaveAttribute("open", "");
    // Below the open menu, which covers the top of the page.
    await page.mouse.click(10, 700);
    await expect(details).not.toHaveAttribute("open");

    // A link chosen closes it (the navigation itself is stopped here, to see it).
    await summary.click();
    const about = nav.getByRole("link", { name: "About" });
    await about.evaluate((link) =>
      link.addEventListener("click", (event) => event.preventDefault()),
    );
    await about.click();
    await expect(details).not.toHaveAttribute("open");

    const { violations: found } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
    expect(found.filter(({ impact }) => impact === "serious" || impact === "critical")).toEqual([]);
    expect(errors).toEqual([]);
    expect(await violations()).toEqual([]);
  });

  test("without the island, the menu still opens", async ({ page }) => {
    await page.route("**/islands/menu-toggle.js", (route) => route.abort());
    await page.goto("/");
    const { details, summary, nav } = mobileMenu(page);
    await summary.click();
    await expect(details).toHaveAttribute("open", "");
    await expect(nav.getByRole("link", { name: "About" })).toBeVisible();
    await expect(page.locator(".nav-mobile[data-enhanced]")).toHaveCount(0);
  });

  // The island takes no props since the theme is in Liquid (ADR 0058): the
  // label is text of the server's HTML, and the island only adds behaviour.
  test("shows a menu label that holds markup as text, before and after the island mounts", async ({
    page,
  }) => {
    const { errors } = watchPage(page);
    const html = await (await page.request.get("/")).text();
    await page.goto("/");
    await hydrated(page);
    // The server's HTML, read by the browser's own parser.
    const parsed = await page.evaluate((source) => {
      const doc = new DOMParser().parseFromString(source, "text/html");
      const holding = [...doc.querySelectorAll("*")].flatMap((element) =>
        [...element.attributes]
          .filter((attribute) => attribute.value.includes("onerror"))
          .map((attribute) => attribute.name),
      );
      return {
        holding,
        injected: doc.querySelectorAll("header img, header b, body script").length,
        labels: [...doc.querySelectorAll(".nav-mobile a")].map((link) => link.textContent),
      };
    }, html);
    expect(parsed.holding).toEqual([]);
    expect(parsed.injected).toBe(0);
    expect(parsed.labels).toContain(HOSTILE_LABEL);

    // Mounted, the link shows the same text.
    const { summary, nav } = mobileMenu(page);
    await summary.click();
    await expect(nav.getByRole("link", { name: /^Odd / })).toHaveText(HOSTILE_LABEL);
    expect(errors).toEqual([]);
  });
});

test.describe("the header menu without JavaScript, on a phone", () => {
  test.use({ viewport: PHONE, javaScriptEnabled: false });

  test("opens from the keyboard and leads to a page", async ({ page }) => {
    await page.goto("/");
    const { summary, nav } = mobileMenu(page);
    for (let i = 0; i < 3; i += 1) await page.keyboard.press("Tab");
    await expect(summary).toBeFocused();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(nav.getByRole("link", { name: "About" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/about$/);
  });
});

test("on a desktop, the header menu is a plain navigation", async ({ page }) => {
  await page.goto("/");
  await hydrated(page);
  await expect(page.locator("nav.menu-header")).toBeVisible();
  await expect(mobileMenu(page).details).toBeHidden();
});

test("the check sees a violation: an image without alternative text", async ({ page }) => {
  await page.goto("/third-time");
  await page.locator("img.featured-image").evaluate((image) => image.removeAttribute("alt"));
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  expect(violations.map(({ id, impact }) => `${impact} ${id}`)).toContain("critical image-alt");
});

test("a post links its category to the category's page, and the skip link reaches the content", async ({
  page,
}) => {
  await page.goto("/third-time");
  await expect(page.getByRole("img", { name: "A lake at dawn" })).toBeVisible();
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(page.locator("main")).toBeFocused();

  await page.getByRole("main").getByRole("link", { name: "News" }).click();
  await expect(page).toHaveURL(/\/categories\/news$/);
  await expect(page.getByRole("heading", { level: 1, name: "News" })).toBeVisible();
  await expect(page.getByRole("link", { name: "News", exact: true }).first()).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("the products' archive lists them, and a product shows its fields", async ({ page }) => {
  await page.goto("/products");
  await expect(page.getByRole("heading", { level: 1, name: "Products" })).toBeVisible();
  await page.getByRole("link", { name: "Large lamp" }).click();
  const fields = page.locator("dl.fields");
  await expect(fields.locator("dt")).toHaveText([
    "Price",
    "Available",
    "Released",
    "Size",
    "Related",
  ]);
  await expect(fields.locator("dd")).toHaveText([
    "1250.00",
    "No",
    "December 9, 2026",
    "Large",
    "Small lamp",
  ]);
});

test.describe("in a Spanish browser", () => {
  test.use({ locale: "es-ES", viewport: { width: 1280, height: 800 } });

  test("the admin shows the theme's labels in Spanish, and Ancho completo widens a page", async ({
    page,
  }) => {
    const width = async () => (await page.locator("main").boundingBox())?.width ?? 0;
    await page.goto("/about");
    await expect(page.locator("article.entry")).not.toHaveClass(/entry-full/);
    const reading = await width();

    await page.goto("/admin/sign-in");
    await page.getByLabel(/^Correo/).fill(ADMIN.email);
    await page.getByLabel(/^Contraseña/).fill(ADMIN.password);
    await page.getByRole("button", { name: "Iniciar sesión" }).click();
    await expect(page).toHaveURL(/\/admin\/$/);

    // theme.json's labels, by the admin's language.
    await page.goto("/admin/menus");
    await expect(page.getByLabel("Cabecera")).toBeVisible();
    await expect(page.getByLabel("Pie", { exact: true })).toBeVisible();
    await page.goto("/admin/appearance/tokens");
    await expect(page.getByRole("textbox", { name: "Principal", exact: true })).toHaveValue(
      "#1d4ed8",
    );
    await expect(page.getByLabel("Elegir un color para Texto sobre el principal")).toBeVisible();

    const list = await page.request.get("/api/collections/pages/entries");
    const { items } = (await list.json()) as { items: { id: string; slug: string }[] };
    const about = items.find((item) => item.slug === "about");
    await page.goto(`/admin/content/pages/${about?.id}`);
    const template = page.getByRole("combobox", { name: "Plantilla" });
    await expect(template.locator("option")).toHaveText(["Predeterminada", "Ancho completo"]);
    await template.selectOption({ label: "Ancho completo" });
    await page.getByRole("button", { name: "Actualizar" }).first().click();
    await expect(page.getByRole("status").getByText("Guardado")).toBeVisible();

    await page.goto("/about");
    await expect(page.locator("article.entry-full")).toBeVisible();
    // The site's wide width (64rem), not the reading one (42rem).
    expect(await width()).toBeGreaterThan(reading + 200);
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
    expect(
      violations.filter(({ impact }) => impact === "serious" || impact === "critical"),
    ).toEqual([]);
  });
});

test.describe("public filters without JavaScript", () => {
  test.use({ javaScriptEnabled: false });
  test("submits a native filter form and clears it without client code", async ({ page }) => {
    await page.goto("/products");
    await page.getByRole("group", { name: "Price", exact: true }).getByLabel("Minimum").fill("100");
    await page.getByRole("button", { name: "Apply filters", exact: true }).click();
    await expect(page).toHaveURL(/filter.price.min=100/);
    await expect(page.getByRole("heading", { name: "Large lamp", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Small lamp", exact: true })).toHaveCount(0);
    await page.getByRole("link", { name: "Clear filters", exact: true }).click();
    await expect(page).toHaveURL(/\/products$/);
    await expect(page.getByRole("heading", { name: "Small lamp", exact: true })).toBeVisible();
  });
});

test("an invalid public filter is empty and breaks no policy", async ({ page }) => {
  const violations = await watchPolicy(page);
  await page.goto("/products?filter.price.min=broken&tracking=ignored");
  await expect(
    page.getByRole("group", { name: "Price", exact: true }).getByLabel("Minimum"),
  ).toHaveValue("");
  await expect(page.getByRole("heading", { name: "Small lamp", exact: true })).toBeVisible();
  expect(await violations()).toEqual([]);
});

test("a plugin's JSON-LD is a data block: escaped, read as JSON, and no policy violation", async ({
  page,
}) => {
  const violations = await watchPolicy(page);
  const dialogs: string[] = [];
  page.on("dialog", async (dialog) => {
    dialogs.push(dialog.message());
    await dialog.dismiss();
  });
  await page.goto("/");
  const blocks = page.locator('head script[type="application/ld+json"]');
  await expect(blocks).toHaveCount(1);
  const data = JSON.parse((await blocks.textContent()) ?? "null") as { name: string; url: string };
  expect(data.name).toBe("</script><script>alert(1)</script>");
  expect(new URL(data.url).pathname).toBe("/");
  await expect(page.locator('head meta[name="twitter:card"]')).toHaveAttribute(
    "content",
    "summary",
  );
  // The payload opened no script of its own.
  await expect(page.locator("head script:not([type])")).toHaveCount(0);
  expect(dialogs).toEqual([]);
  expect(await violations()).toEqual([]);
});
