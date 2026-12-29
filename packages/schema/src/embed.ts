import { parseUrl } from "./internal/url.ts";

// Embed providers (ADR 0022). Documents store an allowlisted URL, never embed HTML.

export interface EmbedProvider {
  /** Shown in the editor's card. */
  readonly label: string;
  /**
   * The origin the provider's player is framed from, or `null` when none is known.
   * The admin's `frame-src` lists exactly these origins (ADR 0018).
   */
  readonly embedOrigin: string | null;
}

export const EMBED_PROVIDERS = {
  youtube: { label: "YouTube", embedOrigin: "https://www.youtube-nocookie.com" },
  vimeo: { label: "Vimeo", embedOrigin: "https://player.vimeo.com" },
} as const satisfies Record<string, EmbedProvider>;

export type EmbedProviderName = keyof typeof EMBED_PROVIDERS;

/** The origins the admin may frame: the known embed origins of the allowed providers. */
export function embedFrameOrigins(): string[] {
  const origins: (string | null)[] = Object.values(EMBED_PROVIDERS).map((p) => p.embedOrigin);
  return [...new Set(origins.filter((origin): origin is string => origin !== null))].sort();
}

export interface Embed {
  provider: EmbedProviderName;
  /** The address stored in documents. */
  url: string;
  /** The address of the provider's player, to frame. */
  playerUrl: string;
}

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const VIMEO_ID = /^\d{1,12}$/;
/** The key of an unlisted Vimeo video, without which it does not play. */
const VIMEO_HASH = /^[A-Za-z0-9]{6,32}$/;

/** Seconds from `90`, `90s` or `1h2m3s`; `null` when it is none of them or zero. */
function seconds(value: string | null): number | null {
  if (value === null) return null;
  const plain = /^(\d+)s?$/.exec(value);
  const parts = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value);
  const total =
    plain !== null
      ? Number(plain[1])
      : parts !== null && value !== ""
        ? Number(parts[1] ?? 0) * 3600 + Number(parts[2] ?? 0) * 60 + Number(parts[3] ?? 0)
        : 0;
  return total > 0 && Number.isSafeInteger(total) ? total : null;
}

function youtube(id: string | undefined, start: number | null): Embed | null {
  if (id === undefined || !YOUTUBE_ID.test(id)) return null;
  return {
    provider: "youtube",
    url: `https://www.youtube.com/watch?v=${id}${start === null ? "" : `&t=${start}`}`,
    playerUrl: `${EMBED_PROVIDERS.youtube.embedOrigin}/embed/${id}${start === null ? "" : `?start=${start}`}`,
  };
}

function vimeo(id: string | undefined, hash: string | null, start: number | null): Embed | null {
  if (id === undefined || !VIMEO_ID.test(id)) return null;
  if (hash !== null && !VIMEO_HASH.test(hash)) return null;
  const time = start === null ? "" : `#t=${start}s`;
  return {
    provider: "vimeo",
    url: `https://vimeo.com/${id}${hash === null ? "" : `/${hash}`}${time}`,
    playerUrl: `${EMBED_PROVIDERS.vimeo.embedOrigin}/video/${id}${hash === null ? "" : `?h=${hash}`}${time}`,
  };
}

/**
 * The embed a URL stands for, or `null` when no allowed provider has it. Only
 * `https` addresses of single videos; of their parameters only the start time
 * is kept, and the hash of an unlisted Vimeo video (`/<id>/<hash>`, `?h=`).
 */
export function normalizeEmbedUrl(input: string): Embed | null {
  const url = parseUrl(input);
  if (url === null || url.protocol !== "https:" || url.port !== "") return null;
  if (url.username !== "" || url.password !== "") return null;
  const path = url.pathname.split("/").filter((part) => part !== "");
  const time = /^#t=([^&]*)/.exec(url.hash)?.[1] ?? null;
  const start = seconds(url.searchParams.get("t") ?? url.searchParams.get("start") ?? time);
  switch (url.hostname) {
    case "youtube.com":
    case "www.youtube.com":
    case "m.youtube.com":
    case "www.youtube-nocookie.com": {
      if (path.length === 1 && path[0] === "watch") {
        return youtube(url.searchParams.get("v") ?? undefined, start);
      }
      return path.length === 2 && (path[0] === "shorts" || path[0] === "embed")
        ? youtube(path[1], start)
        : null;
    }
    case "youtu.be":
      return path.length === 1 ? youtube(path[0], start) : null;
    case "vimeo.com":
    case "www.vimeo.com":
      return path.length === 1 || path.length === 2
        ? vimeo(path[0], path[1] ?? url.searchParams.get("h"), start)
        : null;
    case "player.vimeo.com":
      return path.length === 2 && path[0] === "video"
        ? vimeo(path[1], url.searchParams.get("h"), start)
        : null;
    default:
      return null;
  }
}
