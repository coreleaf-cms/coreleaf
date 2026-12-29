import { setNonce } from "get-nonce";

/**
 * Passes the style nonce the server put in `<meta name="csp-nonce">` to `get-nonce`, which
 * signs the `<style>` tags of Radix's scroll lock. Without it the policy blocks them (ADR 0018).
 */
export function applyStyleNonce(doc: Document): string | null {
  const nonce = doc.querySelector('meta[name="csp-nonce"]')?.getAttribute("content") ?? null;
  if (nonce !== null && nonce !== "") setNonce(nonce);
  return nonce;
}
