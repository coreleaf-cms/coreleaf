import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { hydrated, WCAG, watchPage } from "./accessibility.ts";
import { watchPolicy } from "./policy.ts";

/**
 * The bundled map plugin (phase 4 step 5c) on the base theme's site, whose
 * provider is a host this test answers for: the block shows its place and
 * link at once; its island (Leaflet inside) loads only when the map comes
 * near the screen; its tiles load because the page's CSP lets their origin
 * in, on this page only (ADR 0049); and nothing the policy blocks happens.
 */
const TILES = "https://tile.e2e-maps.test";
// A 1×1 transparent PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

test.beforeEach(async ({ page }) => {
  await page.route(`${TILES}/**`, (route) =>
    route.fulfill({ status: 200, contentType: "image/png", body: PNG }),
  );
});

const ISLAND = /\/assets\/plugin\/[^/]+\/[0-9a-f]{16}\/dist\/client\/map\.js$/;

test("a map shows its place at once, and loads its island and tiles only when it is seen", async ({
  page,
}) => {
  const { errors, scripts } = watchPage(page);
  const violations = await watchPolicy(page);
  const tiles: string[] = [];
  page.on("request", (request) => {
    if (request.url().startsWith(`${TILES}/`)) tiles.push(request.url());
  });

  const response = await page.goto("/map");
  expect(response?.status()).toBe(200);
  const policy = (await response?.headerValue("content-security-policy")) ?? "";
  expect(policy).toContain(`img-src 'self' ${TILES};`);
  await hydrated(page);

  // Server HTML first: the place, the site's map link and the provider's attribution.
  const first = page.locator(".map-block").first();
  await expect(first.locator(".map-block-place")).toHaveText("Zócalo, Mexico City");
  await expect(first.getByRole("link", { name: "View on map" })).toHaveAttribute(
    "href",
    /^https:\/\/www\.openstreetmap\.org\/\?mlat=19\.4326&mlon=-99\.1332/,
  );
  await expect(first.locator(".map-block-attribution")).toHaveText("© E2E map contributors");
  await expect(page.locator(".map-block-place").nth(1)).toHaveText("40.41680, -3.70380");
  // Below the screen: neither the island's script nor a tile yet.
  expect(scripts.filter((script) => ISLAND.test(script))).toEqual([]);
  expect(tiles).toEqual([]);

  await first.scrollIntoViewIfNeeded();
  await expect(first.locator(".map-block-canvas.leaflet-container")).toBeVisible();
  await expect.poll(() => tiles.length).toBeGreaterThan(0);
  await expect(first.locator(".map-block-marker")).toHaveCount(1);
  await expect(first.locator(".leaflet-tile-loaded").first()).toBeAttached();
  // Leaflet's own attribution, which writes HTML, stays off: the view shows the setting as text.
  await expect(page.locator(".leaflet-control-attribution")).toHaveCount(0);
  expect(scripts.filter((script) => ISLAND.test(script))).toHaveLength(1);
  for (const tile of tiles)
    expect(tile).toMatch(
      /^https:\/\/tile\.e2e-maps\.test\/14\/\d+\/\d+\.png$|^https:\/\/tile\.e2e-maps\.test\/15\/\d+\/\d+\.png$/,
    );

  const { violations: found } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  expect(
    found.filter(({ impact }) => impact === "serious" || impact === "critical").map(({ id }) => id),
  ).toEqual([]);
  expect(errors).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("a page without a map lets no tile origin in", async ({ page }) => {
  const response = await page.goto("/about");
  expect(response?.status()).toBe(200);
  const policy = (await response?.headerValue("content-security-policy")) ?? "";
  expect(policy).not.toContain(TILES);
  expect(policy).toContain("img-src 'self';");
});
