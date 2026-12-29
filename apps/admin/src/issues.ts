import { type Translate, useFormat, useTranslate } from "@coreleaf/admin-ui";
import type { FieldIssue } from "@coreleaf/sdk";
import { useCallback } from "react";
import { coreMessages } from "./messages.ts";

type T = Translate<(typeof coreMessages)["catalogs"]["en"]>;

const param = (params: FieldIssue["params"], name: string): unknown => params?.[name];

const numberParam = (params: FieldIssue["params"], name: string): number | null => {
  const value = param(params, name);
  return typeof value === "number" ? value : null;
};

/**
 * The message of an issue, translated from its code (ADR 0017): the same table
 * for the form's own checks and the server's. `message` is never shown: it is
 * English and technical.
 */
export function issueText(t: T, issue: FieldIssue, number: (value: number) => string): string {
  const { code, params } = issue;
  const origin = param(params, "origin");
  switch (code) {
    case "required":
      return t("issue.required");
    case "too_small":
    case "too_big": {
      const limit = numberParam(params, code === "too_small" ? "minimum" : "maximum");
      if (limit === null) return t("issue.invalid");
      if (origin === "string")
        return t(code === "too_small" ? "issue.tooShort" : "issue.tooLong", { count: limit });
      if (origin === "array" || origin === "set") {
        return t(code === "too_small" ? "issue.tooFew" : "issue.tooMany", { count: limit });
      }
      return code === "too_small"
        ? t("issue.tooLow", { minimum: number(limit) })
        : t("issue.tooHigh", { maximum: number(limit) });
    }
    case "invalid_format": {
      const format = param(params, "format");
      if (format === "date") return t("issue.date");
      if (format === "datetime") return t("issue.datetime");
      if (format === "email") return t("issue.email");
      return t("issue.format");
    }
    case "invalid_type":
      return param(params, "expected") === "int" ? t("issue.integer") : t("issue.invalid");
    case "invalid_value":
      return t("issue.option");
    case "unrecognized_keys":
      return t("issue.unknownField");
    case "decimal":
      return t("issue.decimal", { count: numberParam(params, "decimals") ?? 0 });
    case "duplicate":
      return t("issue.duplicate");
    case "not_found":
      return t("issue.notFound");
    case "slug_taken":
      return t("issue.slugTaken");
    case "slug_invalid":
      return t("issue.slugInvalid");
    case "slug_reserved":
      return t("issue.slugReserved");
    case "template_not_offered":
      return t("issue.templateNotOffered");
    case "theme_unusable":
      return t("issue.themeUnusable");
    case "menu_too_deep":
      return t("issue.menuTooDeep");
    case "unknown_node":
      return t("issue.unknownNode", { name: String(param(params, "name")) });
    case "unknown_mark":
      return t("issue.unknownMark", { name: String(param(params, "name")) });
    case "unknown_attribute":
      return t("issue.unknownAttribute", { name: String(param(params, "name")) });
    case "invalid_link":
      return t("issue.invalidLink");
    case "url_invalid":
      return t("issue.urlInvalid");
    case "location_incomplete":
      return t("issue.locationIncomplete");
    case "map_url_template":
      return t("issue.mapUrlTemplate", { lat: "{lat}", lng: "{lng}" });
    case "social_https":
      return t("issue.socialHttps");
    case "social_label_required":
      return t("issue.socialLabelRequired");
    case "social_label_extra":
      return t("issue.socialLabelExtra");
    case "social_whatsapp":
      return t("issue.socialWhatsapp");
    case "media_not_image":
      return t("issue.mediaNotImage");
    case "invalid_embed":
      return t("issue.invalidEmbed");
    case "alt_required":
      return t("issue.altRequired");
    case "setting_locked":
      return t("issue.settingLocked");
    case "no_encryption_key":
      return t("issue.noEncryptionKey");
    // Errors without issues, on the form: their error code.
    case "conflict":
      return t("failure.conflict");
    case "forbidden":
      return t("failure.forbidden");
    case "rate_limited":
      return t("failure.rateLimited");
    case "payload_too_large": {
      const maxBytes = numberParam(params, "maxBytes");
      return maxBytes === null
        ? t("failure.payloadTooLarge")
        : t("failure.payloadTooLargeMax", {
            size: number(Math.round((maxBytes / (1024 * 1024)) * 10) / 10),
          });
    }
    case "validation":
    case "invalid":
    case "custom":
      return t("issue.invalid");
    default:
      return t("failure.unknown");
  }
}

/** `issueText` with the admin's language. */
export function useIssueText(): (issue: FieldIssue) => string {
  const t = useTranslate(coreMessages);
  const format = useFormat();
  return useCallback((issue: FieldIssue) => issueText(t, issue, format.number), [t, format]);
}
