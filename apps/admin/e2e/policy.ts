import type { Page } from "@playwright/test";

/**
 * Collects what the public site's Content-Security-Policy blocks (ADR 0029):
 * the browser's console reports and the `securitypolicyviolation` events.
 */
export async function watchPolicy(page: Page): Promise<() => Promise<string[]>> {
  const reported: string[] = [];
  page.on("console", (message) => {
    if (message.text().includes("Content Security Policy")) reported.push(message.text());
  });
  page.on("pageerror", (error) => reported.push(`page error: ${error.message}`));
  // Injected by the browser's tooling: the page's own CSP does not block it.
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.defineProperty(window, "__cspViolations", { value: seen });
    document.addEventListener("securitypolicyviolation", (event) => {
      seen.push(`${event.effectiveDirective}: ${event.blockedURI}`);
    });
  });
  return async () => {
    const events = await page.evaluate(
      () => (window as unknown as { __cspViolations: string[] }).__cspViolations,
    );
    return [...reported, ...events];
  };
}
