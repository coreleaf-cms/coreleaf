/**
 * The part of the WHATWG `URL` this package uses. It runs in browsers and in
 * Node, but its types come from neither (`lib: es2024`, `types: []`).
 */
export interface ParsedUrl {
  readonly protocol: string;
  readonly hostname: string;
  readonly port: string;
  readonly username: string;
  readonly password: string;
  readonly pathname: string;
  readonly hash: string;
  readonly searchParams: { get(name: string): string | null; has(name: string): boolean };
}

const { URL } = globalThis as unknown as { URL: new (url: string) => ParsedUrl };

/** The parsed absolute URL, or `null` when `input` is not one. */
export function parseUrl(input: string): ParsedUrl | null {
  try {
    return new URL(input);
  } catch {
    return null;
  }
}
