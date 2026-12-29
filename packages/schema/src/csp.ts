// What a plugin's block may add to the public page's Content-Security-Policy
// (ADR 0049): origins in `img-src` or `connect-src`, each taken from one of
// the plugin's settings, only on the pages that render the block.
import { z } from "zod";
import { PluginSettingNameSchema } from "./plugin-settings.ts";

/** The directives a block may widen. Never scripts, styles, frames or `default-src`. */
export const CSP_DIRECTIVES = ["img-src", "connect-src"] as const;
export type CspDirective = (typeof CSP_DIRECTIVES)[number];

/** The longest setting value read as a source. */
export const CSP_SOURCE_MAX_LENGTH = 2048;

const settingList = z
  .array(PluginSettingNameSchema)
  .min(1, "List at least one setting")
  .max(8)
  .refine((list) => new Set(list).size === list.length, {
    message: "A setting is listed twice",
  });

/**
 * By directive, the settings whose values give the origins: the shape of a
 * block's `csp` and of the `render:csp` permission's scope.
 */
export const PluginCspSchema = z
  .strictObject({
    "img-src": settingList.optional(),
    "connect-src": settingList.optional(),
  } satisfies Record<CspDirective, z.ZodType>)
  .refine((csp) => CSP_DIRECTIVES.some((directive) => csp[directive] !== undefined), {
    message: `Name at least one directive: ${CSP_DIRECTIVES.join(", ")}`,
  });

export type PluginCsp = z.output<typeof PluginCspSchema>;

/** The `directive setting` pairs of a declaration, as the admin lists and approvals compare them. */
export function cspScope(csp: PluginCsp): string[] {
  return CSP_DIRECTIVES.flatMap((directive) =>
    (csp[directive] ?? []).map((setting) => `${directive} ${setting}`),
  );
}

/** A DNS name with a dot, lowercase: no IP literal, no wildcard, no placeholder. */
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

/** Why a setting's value cannot be a source, for the admin. */
export type CspSourceResult =
  | { readonly ok: true; readonly origin: string | null }
  | { readonly ok: false; readonly message: string };

/**
 * The origin a setting's value gives (ADR 0049): an `https:` URL, or a URL
 * template such as `https://tile.example.org/{z}/{x}/{y}.png`, whose host is
 * a plain DNS name without a port, credentials or wildcard. Only
 * `https://<host>` enters the policy, written by the core, never the value
 * itself. An empty value gives no origin.
 */
export function cspSource(value: unknown): CspSourceResult {
  if (value === undefined || value === null || value === "") return { ok: true, origin: null };
  if (typeof value !== "string") return { ok: false, message: "Expected an address" };
  if (value.length > CSP_SOURCE_MAX_LENGTH) {
    return { ok: false, message: `Use at most ${CSP_SOURCE_MAX_LENGTH} characters` };
  }
  // Nothing a header or the policy could split on: white space, control characters,
  // quotes, a backslash, a comma or a semicolon.
  const unsafe = [...value].some((char) => {
    const code = char.charCodeAt(0);
    return code <= 0x20 || code === 0x7f || ";,'\"\\".includes(char) || /\s/.test(char);
  });
  if (unsafe) {
    return { ok: false, message: "An address has no spaces, quotes, commas or semicolons" };
  }
  const match = /^https:\/\/([^/?#]*)(?:[/?#]|$)/.exec(value);
  if (match === null) {
    return { ok: false, message: "Use an https:// address, such as https://tile.example.org/…" };
  }
  const authority = match[1] ?? "";
  if (authority.includes("@")) return { ok: false, message: "An address has no user or password" };
  if (authority.includes(":")) return { ok: false, message: "An address has no port" };
  if (!HOST.test(authority)) {
    return {
      ok: false,
      message:
        "Use a host name such as tile.example.org: lowercase, without a wildcard, a placeholder or an IP address",
    };
  }
  // The host is read by hand, strictly: the schema runs without a URL parser,
  // and what enters the policy is only this host, rewritten.
  return { ok: true, origin: `https://${authority}` };
}
