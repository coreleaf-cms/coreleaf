import type { RunningPluginRoutes } from "@coreleaf/core";
import type { HeadElement, PluginHeadData } from "@coreleaf/plugin-kit";
import { HeadElementsSchema, headDeclares, headKeyOf } from "@coreleaf/schema";

/** How long a plugin's head may take before the page renders without it (ADR 0008). */
export const PLUGIN_HEAD_TIMEOUT_MS = 1000;

/**
 * What running plugins add to a page's head (`render:head`, ADR 0038): each
 * plugin's elements, checked against `HeadElementsSchema`, in the order the
 * plugins run. A plugin that throws, times out or gives elements out of the
 * contract adds nothing, and the page still renders. A page with a plugin's
 * elements carries its tag, `plugin:<name>`.
 *
 * What a plugin did not declare in `plugin.json` is left out, with a warning;
 * a key that a more recently activated plugin declares is that plugin's
 * alone (ADR 0048).
 */
export function pluginHead(options: {
  running: () => readonly RunningPluginRoutes[];
  warn?: ((message: string) => void) | undefined;
  timeoutMs?: number | undefined;
}) {
  const timeoutMs = options.timeoutMs ?? PLUGIN_HEAD_TIMEOUT_MS;
  return async (page: PluginHeadData) => {
    const elements: HeadElement[] = [];
    const tags: string[] = [];
    const plugins = options.running();
    /** Whether a plugin activated after this one declares the key: it wins it. */
    const taken = (plugin: (typeof plugins)[number], key: string) =>
      plugins.some(
        (other) =>
          other !== plugin &&
          other.headDeclaration !== null &&
          (other.activatedAt > plugin.activatedAt ||
            (other.activatedAt === plugin.activatedAt && other.name > plugin.name)) &&
          headDeclares(other.headDeclaration, key),
      );
    for (const plugin of plugins) {
      if (plugin.head === null) continue;
      let timer: NodeJS.Timeout | undefined;
      try {
        const given = await Promise.race([
          Promise.resolve().then(() => plugin.head?.(Object.freeze({ ...page }), plugin.context)),
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(new Error(`it did not answer within ${timeoutMs / 1000} s`)),
              timeoutMs,
            );
          }),
        ]);
        const checked = HeadElementsSchema.safeParse(given);
        if (!checked.success) {
          const [issue] = checked.error.issues;
          throw new Error(
            `its elements are out of the contract at ${issue?.path.join(".") ?? ""}: ${issue?.message ?? ""}`,
          );
        }
        const kept = checked.data.filter((element) => {
          const key = headKeyOf(element);
          if (plugin.headDeclaration === null || !headDeclares(plugin.headDeclaration, key)) {
            options.warn?.(
              `The head of "${plugin.name}" on ${page.path} wrote "${key}", which its plugin.json does not declare: it was left out`,
            );
            return false;
          }
          return !taken(plugin, key);
        });
        if (kept.length > 0) {
          elements.push(...kept);
          tags.push(`plugin:${plugin.name}`);
        }
      } catch (error) {
        options.warn?.(
          `The head of "${plugin.name}" on ${page.path} was left out: ${error instanceof Error ? error.message : String(error)}`,
        );
      } finally {
        clearTimeout(timer);
      }
    }
    return { elements, tags };
  };
}
