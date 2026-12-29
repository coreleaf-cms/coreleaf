// HTML the core rendered itself (ADR 0058): an entry's body, an image tag, the
// layout's `content`, an island's container. A theme template prints it as it
// is; it prints everything else escaped. Only the core makes one: a theme has
// no way to mark its own text as safe.

const HTML = Symbol("html");

export class SafeHtml {
  private readonly [HTML]: string;

  private constructor(html: string) {
    this[HTML] = html;
  }

  /** Wraps HTML the core produced. Never call it with text a person typed. */
  static trusted(html: string): SafeHtml {
    return new SafeHtml(html);
  }

  get html(): string {
    return this[HTML];
  }

  /**
   * As text, for a filter that turns it into a string (`append`, `size`…):
   * the result is a plain string again, so the output escapes it.
   */
  toString(): string {
    return this[HTML];
  }
}

const ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&#34;",
  "'": "&#39;",
};

/** Escapes text for HTML content and attributes, as LiquidJS's `escape` does. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => ESCAPES[character] ?? character);
}

/** A value as Liquid prints it: nothing for `nil`, lists joined, everything else as text. */
function printed(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(printed).join("");
  return String(value);
}

/**
 * The engine's `outputEscape` (ADR 0058): every value printed by `{{ }}` is
 * escaped, but for the core's `SafeHtml`.
 */
export function escapeOutput(value: unknown): string {
  return value instanceof SafeHtml ? value.html : escapeHtml(printed(value));
}
