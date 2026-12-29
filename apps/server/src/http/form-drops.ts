/** A form's submissions dropped since the server started (ADR 0040). */
export interface FormDropCount {
  readonly plugin: string;
  readonly form: string;
  /** Dropped because the honeypot field was filled. */
  readonly honeypot: number;
  /** Dropped because a running plugin's antispam said spam. */
  readonly antispam: number;
  /** When the last one was dropped. */
  readonly last: string;
}

/**
 * The public forms' submissions the honeypot or the antispam dropped, by
 * plugin and form: answered as accepted and not stored, so System is where
 * the site's owner sees them. In memory, counted from the server's start.
 */
export interface FormDropLog {
  record(plugin: string, form: string, reason: "honeypot" | "antispam"): void;
  entries(): FormDropCount[];
}

/** Forms a log keeps; a plugin's forms are at most 32, so this is many plugins. */
const MAX_FORMS = 500;

export function createFormDropLog(now: () => Date = () => new Date()): FormDropLog {
  const counts = new Map<string, FormDropCount>();
  return {
    record(plugin, form, reason) {
      const key = `${plugin}\n${form}`;
      const before = counts.get(key) ?? { plugin, form, honeypot: 0, antispam: 0, last: "" };
      counts.delete(key);
      counts.set(key, { ...before, [reason]: before[reason] + 1, last: now().toISOString() });
      // The least recently dropped form goes first.
      if (counts.size > MAX_FORMS) counts.delete(counts.keys().next().value as string);
    },
    entries: () =>
      [...counts.values()].sort(
        (a, b) => a.plugin.localeCompare(b.plugin) || a.form.localeCompare(b.form),
      ),
  };
}
