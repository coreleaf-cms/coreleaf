import {
  type Database,
  deleteRedirect,
  deleteRedirects,
  insertRedirect,
  listRedirects,
  livePaths,
  type RedirectRecord,
  updateRedirect,
} from "@coreleaf/db";
import type { PluginRedirects } from "@coreleaf/plugin-kit";
import {
  REDIRECTS_PER_PLUGIN,
  RedirectRuleInputSchema,
  type RedirectRuleResponse,
  type RedirectRuleValues,
} from "@coreleaf/schema";
import { CmsError, NotFoundError, ValidationError } from "./errors.ts";

/** A plugin reached its most rules (ADR 0038). */
export class RedirectLimitError extends CmsError {
  constructor(plugin: string) {
    super(
      "redirect_limit",
      `The plugin "${plugin}" keeps ${REDIRECTS_PER_PLUGIN} redirect rules, the most it may: remove one first`,
    );
  }
}

/** Where a path goes, from a running plugin's rule. */
export interface RedirectTarget {
  /** A path of the site or an http(s) URL, as the rule stores it. */
  location: string;
  status: 301 | 302;
}

/** Hops followed to find a cycle; a longer chain is refused as one. */
const MAX_HOPS = 20;

interface RuleMaps {
  exact: Map<string, RedirectRecord>;
  prefix: Map<string, RedirectRecord>;
}

/** A prefix's destination with the rest of the path, `/old/a` by `/old → /new` giving `/new/a`. */
const joined = (destination: string, rest: string): string =>
  rest === "" ? destination : `${destination.replace(/\/+$/, "")}${rest}`;

/** The exact rule, else the longest prefix, among the rules `applies` keeps. */
function lookup(
  maps: RuleMaps,
  path: string,
  applies: (rule: RedirectRecord) => boolean,
): RedirectTarget | null {
  const exact = maps.exact.get(path);
  if (exact !== undefined && applies(exact)) {
    return { location: exact.destination, status: exact.status };
  }
  for (let prefix = path; prefix.length > 0; prefix = prefix.slice(0, prefix.lastIndexOf("/"))) {
    const rule = maps.prefix.get(prefix);
    if (rule !== undefined && applies(rule)) {
      return { location: joined(rule.destination, path.slice(prefix.length)), status: rule.status };
    }
  }
  return null;
}

/** Whether following the rules from `start` comes back to a path it passed. */
function loops(maps: RuleMaps, start: string): boolean {
  const seen = new Set<string>([start]);
  let path = start;
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const target = lookup(maps, path, () => true);
    // Off the site, or a path no rule takes: the chain ends.
    if (target === null || !target.location.startsWith("/")) return false;
    const next = target.location.replace(/[?#].*$/, "");
    if (seen.has(next)) return true;
    seen.add(next);
    path = next;
  }
  return true;
}

export interface Redirects {
  /** Reads every rule into memory: at boot, before the site answers. */
  load(): Promise<void>;
  /**
   * A path's redirect, from the rules of the plugins `running` keeps; no
   * query to the database. The exact rule, else the longest prefix.
   */
  resolve(path: string, running: (plugin: string) => boolean): RedirectTarget | null;
  /** A plugin's rules, through `context.redirects`. */
  forPlugin(plugin: string): PluginRedirects;
  count(plugin: string): number;
  /** Removes a plugin's rules, at uninstall. */
  removeAll(plugin: string): Promise<number>;
}

/**
 * Plugins' redirect rules (ADR 0038), kept in `cms_redirects` and served
 * from maps in memory, rebuilt by every change this process makes. Another
 * process's changes are seen at its next boot, as with the page cache.
 */
export function createRedirects(options: { database: Database }): Redirects {
  const { database } = options;
  let maps: RuleMaps = { exact: new Map(), prefix: new Map() };
  let loading: Promise<void> | null = null;

  const mapsOf = (rules: Iterable<RedirectRecord>): RuleMaps => {
    const next: RuleMaps = { exact: new Map(), prefix: new Map() };
    for (const rule of rules) next[rule.match].set(rule.source, rule);
    return next;
  };
  const all = (): RedirectRecord[] => [...maps.exact.values(), ...maps.prefix.values()];

  const load = (): Promise<void> => {
    loading ??= listRedirects(database).then((rules) => {
      maps = mapsOf(rules);
    });
    return loading;
  };

  const response = (rule: RedirectRecord, shadowed: boolean): RedirectRuleResponse => ({
    id: rule.id,
    source: rule.source,
    match: rule.match,
    destination: rule.destination,
    status: rule.status,
    shadowed,
    createdAt: rule.createdAt.toISOString(),
    updatedAt: rule.updatedAt.toISOString(),
  });

  /** Checks a rule against the others; throws a field error. */
  async function check(plugin: string, rule: RedirectRuleValues, id: string | null) {
    const owner = maps[rule.match].get(rule.source);
    if (owner !== undefined && owner.id !== id) {
      throw ValidationError.at(
        ["source"],
        owner.plugin === plugin
          ? `"${rule.source}" already has a rule`
          : `"${rule.source}" already redirects for the plugin "${owner.plugin}"`,
        "redirect_taken",
      );
    }
    if ((await livePaths(database, [rule.source])).has(rule.source)) {
      throw ValidationError.at(
        ["source"],
        `"${rule.source}" is a published page`,
        "redirect_live_path",
      );
    }
    const candidate: RedirectRecord = {
      ...rule,
      id: id ?? "new",
      plugin,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const trial = mapsOf([...all().filter((other) => other.id !== id), candidate]);
    // A prefix is probed below its source too: `/a → /a/b` grows without end.
    const starts =
      rule.match === "prefix" ? [rule.source, `${rule.source}/cms-probe`] : [rule.source];
    if (starts.some((start) => loops(trial, start))) {
      throw ValidationError.at(
        ["destination"],
        `"${rule.destination}" leads back to "${rule.source}" through the redirect rules`,
        "redirect_cycle",
      );
    }
  }

  function parse(input: unknown): RedirectRuleValues {
    const parsed = RedirectRuleInputSchema.safeParse(input);
    if (parsed.success) return parsed.data;
    throw new ValidationError(
      parsed.error.issues.map((issue) => ({
        path: issue.path.map((key) => (typeof key === "number" ? key : String(key))),
        message: issue.message,
      })),
    );
  }

  const owned = (plugin: string) => all().filter((rule) => rule.plugin === plugin);

  function forPlugin(plugin: string): PluginRedirects {
    return {
      async list() {
        await load();
        const rules = owned(plugin).sort((a, b) =>
          a.source === b.source ? a.match.localeCompare(b.match) : a.source < b.source ? -1 : 1,
        );
        const live = await livePaths(
          database,
          rules.map((rule) => rule.source),
        );
        return rules.map((rule) => response(rule, live.has(rule.source)));
      },
      async add(input) {
        await load();
        const rule = parse(input);
        if (owned(plugin).length >= REDIRECTS_PER_PLUGIN) throw new RedirectLimitError(plugin);
        await check(plugin, rule, null);
        const added = await insertRedirect(database, plugin, rule);
        if (added === null) {
          throw ValidationError.at(
            ["source"],
            `"${rule.source}" already has a rule`,
            "redirect_taken",
          );
        }
        maps[added.match].set(added.source, added);
        return response(added, false);
      },
      async update(id, input) {
        await load();
        const rule = parse(input);
        const before = owned(plugin).find((other) => other.id === id);
        if (before === undefined) throw new NotFoundError(`No redirect rule "${id}"`);
        await check(plugin, rule, id);
        const changed = await updateRedirect(database, plugin, id, rule);
        if (changed === null) throw new NotFoundError(`No redirect rule "${id}"`);
        maps[before.match].delete(before.source);
        maps[changed.match].set(changed.source, changed);
        return response(changed, false);
      },
      async remove(id) {
        await load();
        const before = owned(plugin).find((other) => other.id === id);
        if (before === undefined) return false;
        await deleteRedirect(database, plugin, id);
        maps[before.match].delete(before.source);
        return true;
      },
    };
  }

  return {
    load,
    resolve(path, running) {
      return lookup(maps, path, (rule) => running(rule.plugin));
    },
    forPlugin,
    count: (plugin) => owned(plugin).length,
    async removeAll(plugin) {
      await load();
      const removed = await deleteRedirects(database, plugin);
      maps = mapsOf(all().filter((rule) => rule.plugin !== plugin));
      return removed;
    },
  };
}
