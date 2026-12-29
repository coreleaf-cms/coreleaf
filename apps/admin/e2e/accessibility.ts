import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { watchPolicy } from "./policy.ts";

/**
 * The accessibility check of public pages (phase 3 task 4; phase 4 step 2e):
 * axe with the WCAG 2.0, 2.1 and 2.2 A and AA rules. A serious or critical
 * violation fails; moderate and minor ones are listed in the report without
 * failing. Shared by the base theme's and the sections plugin's tests.
 */
export const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/** Errors the page logs, and scripts it requests, from here on. */
export function watchPage(page: Page) {
  const errors: string[] = [];
  const scripts: string[] = [];
  page.on("console", (message) => {
    // The 404 page's own status is not an error of the page.
    if (message.type() !== "error" || message.location().url === page.url()) return;
    errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (request.resourceType() === "script") scripts.push(new URL(request.url()).pathname);
  });
  return { errors, scripts };
}

/** The header menu's island has mounted. */
export const hydrated = (page: Page) =>
  expect(page.locator(".nav-mobile[data-enhanced]")).toBeAttached();

export async function checkPage(page: Page, path: string, status: number) {
  const { errors, scripts } = watchPage(page);
  const violations = await watchPolicy(page);
  const response = await page.goto(path);
  expect(response?.status(), path).toBe(status);
  await hydrated(page);

  const { violations: found } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  const lines = found.map(
    (violation) =>
      `${violation.impact ?? "unknown"} ${violation.id}: ${violation.help} (${violation.nodes
        .map((node) => node.target.join(" "))
        .join(", ")})`,
  );
  if (lines.length > 0) {
    test.info().annotations.push({ type: "axe", description: `${path}\n${lines.join("\n")}` });
  }
  expect(
    found.filter(({ impact }) => impact === "serious" || impact === "critical").map(({ id }) => id),
    `${path}:\n${lines.join("\n")}`,
  ).toEqual([]);
  // The header menu is the only JavaScript: the core's loader and the island's script. A
  // Liquid theme's island is mounted by its own script, so no Preact is loaded (ADR 0058).
  expect(
    scripts.filter((script) => script.endsWith("/preact.mjs")),
    path,
  ).toHaveLength(0);
  for (const script of scripts) {
    expect(script, path).toMatch(
      /^\/assets\/(core\/[0-9a-f]{16}\/[a-z-]+\.m?js|theme\/@coreleaf\/theme-base\/[0-9a-f]{16}\/islands\/menu-toggle\.js)$/,
    );
  }
  expect(errors, path).toEqual([]);
  expect(await violations(), path).toEqual([]);
}

/**
 * The admin's screens (the redesign): the serious and critical axe violations
 * of the page as it is now, as `rule: targets`, to compare with `[]`.
 */
export async function seriousViolations(page: Page): Promise<string[]> {
  const { violations: found } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  return found
    .filter(({ impact }) => impact === "serious" || impact === "critical")
    .map(({ id, nodes }) => `${id}: ${nodes.map((n) => n.target.join(" ")).join(", ")}`);
}
