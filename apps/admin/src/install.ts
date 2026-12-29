import { ApiError, api, type InstallStatusResponse } from "@coreleaf/sdk";
import { queryOptions } from "@tanstack/react-query";
import { cms } from "./client.ts";

/** What the installer asks, or `null` once the site is installed (the API answers 404). */
export const installQuery = queryOptions({
  queryKey: ["install"],
  queryFn: async (): Promise<InstallStatusResponse | null> => {
    try {
      return await cms.request(api.install.status);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  },
  staleTime: Number.POSITIVE_INFINITY,
});

/**
 * The setup token of the link printed in the server log, `#token=…` (ADR
 * 0024). It travels in the fragment, which the browser never sends.
 */
export function tokenFromHash(hash: string): string {
  const params = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  return params.get("token") ?? "";
}

/** Languages the installer offers for the site; any other can be set later in the settings. */
export const SITE_LOCALES = ["en", "es", "pt", "fr", "de", "it"] as const;

/** The browser's language when the installer offers it, else the site's default. */
export function suggestedLocale(languages: readonly string[], fallback: string): string {
  for (const language of languages) {
    const base = language.toLowerCase().split("-")[0] ?? "";
    if ((SITE_LOCALES as readonly string[]).includes(base)) return base;
  }
  return fallback;
}
