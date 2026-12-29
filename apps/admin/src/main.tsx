// First: Zod reads it when the SDK builds its schemas, below.
import "./zod-jitless.ts";
import "@coreleaf/admin-ui/styles.css";
import { type AdminLocale, LocaleProvider, resolveAdminLocale } from "@coreleaf/admin-ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { loadCoreMessages } from "./messages.ts";
import { createAdminRouter } from "./router.tsx";
import { applyStyleNonce } from "./style-nonce.ts";

// Before anything renders: Radix inserts <style> tags signed with this nonce (ADR 0018).
applyStyleNonce(document);

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});
const router = createAdminRouter(queryClient);

// The user's own choice of language arrives with task 3; until then, the browser's (ADR 0020).
const locale = resolveAdminLocale(null, navigator.languages) as AdminLocale;
document.documentElement.lang = locale;

const onMissing = import.meta.env.DEV
  ? (namespace: string, missingIn: string, key: string) =>
      console.warn(`Missing message ${namespace}:${key} in ${missingIn}`)
  : undefined;

const root = document.getElementById("root");
if (root === null) throw new Error("The admin needs an element with id root");
// Only this language's text is loaded, before the first render (the redesign's R-0).
void loadCoreMessages(locale).then(() =>
  createRoot(root).render(
    <StrictMode>
      <LocaleProvider locale={locale} {...(onMissing === undefined ? {} : { onMissing })}>
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </LocaleProvider>
    </StrictMode>,
  ),
);
