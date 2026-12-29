import { RoutePatternSchema } from "@coreleaf/schema";
import { ValidationError } from "./errors.ts";
import type { SchemaRegistry } from "./registry.ts";
import type { SettingEffect } from "./settings.ts";

/**
 * The effect of a plugin's setting that a collection's URL pattern follows
 * (ADR 0047), for any collection: the value is checked as a pattern, the
 * dry run counts the published entries whose address changes, and applying
 * it moves their routes and keeps the old paths in the slug history, as the
 * posts permalink does (ADR 0016, ADR 0025). `undefined` for any other key.
 * While the collection is not created yet, the value waits: the collection
 * starts with it. `registry` is read when used: settings exist before it.
 */
export function patternSettingEffect(
  registry: () => SchemaRegistry,
  key: string,
): SettingEffect | undefined {
  if (registry().patternSettingOf(key) === null) return undefined;
  const pattern = (value: unknown): string => {
    const parsed = RoutePatternSchema.safeParse(value);
    if (!parsed.success) {
      throw ValidationError.at(
        [key],
        parsed.error.issues[0]?.message ?? "Not a URL pattern",
        "invalid_pattern",
      );
    }
    return parsed.data;
  };
  return {
    async preview(value) {
      const slug = registry().patternSettingOf(key);
      if (slug === null) return null;
      const routes = await registry().previewRoutePattern(slug, pattern(value));
      return routes === undefined ? null : { destructive: routes.changed > 0, details: { routes } };
    },
    async apply(value, options) {
      const slug = registry().patternSettingOf(key);
      if (slug === null) return;
      await registry().setRoutePattern(slug, pattern(value), options);
    },
  };
}
