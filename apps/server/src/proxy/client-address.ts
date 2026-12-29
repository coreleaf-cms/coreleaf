import { BlockList, isIP } from "node:net";

/**
 * Who may tell the server the client's address (ADR 0053): nobody by default.
 * `"tunnel"`: Cloudflare Tunnel's `cloudflared` on this machine, connecting
 * from loopback, through `CF-Connecting-IP`. A list of addresses or CIDRs:
 * the site's own proxies (nginx, Caddy, a Docker network), through
 * `X-Forwarded-For`. The modes are never mixed.
 */
export type TrustedProxies = "tunnel" | readonly string[];

const LOOPBACK = ["127.0.0.0/8", "::1/128"] as const;

function blockList(entries: readonly string[]): BlockList {
  const list = new BlockList();
  for (const entry of entries) {
    const [address = "", prefix] = entry.split("/");
    const type = isIP(address) === 6 ? "ipv6" : "ipv4";
    if (prefix === undefined) list.addAddress(address, type);
    else list.addSubnet(address, Number(prefix), type);
  }
  return list;
}

function contains(list: BlockList, address: string): boolean {
  return list.check(address, isIP(address) === 6 ? "ipv6" : "ipv4");
}

/**
 * An address as the server keeps it, or undefined when it is not an IP: an
 * IPv4-mapped IPv6 address (`::ffff:a.b.c.d`) becomes its IPv4 address, and
 * IPv6 is lowercased. Brackets around IPv6 are dropped.
 */
export function normalizeAddress(value: string | null | undefined): string | undefined {
  if (value === null || value === undefined) return undefined;
  let address = value.trim();
  if (address.startsWith("[") && address.endsWith("]")) address = address.slice(1, -1);
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address)?.[1];
  if (mapped !== undefined) address = mapped;
  const kind = isIP(address);
  if (kind === 0) return undefined;
  return kind === 6 ? address.toLowerCase() : address;
}

/**
 * Resolves the client's address from the socket's and the headers, as
 * `trusted` allows. A header is read only when the connection comes from a
 * trusted proxy; a value that is not an IP is ignored, and the socket's
 * address is used.
 */
export function createAddressResolver(
  trusted: TrustedProxies | undefined,
): (
  socket: string | undefined,
  header: (name: string) => string | undefined,
) => string | undefined {
  if (trusted === undefined) return (socket) => normalizeAddress(socket);
  if (trusted === "tunnel") {
    const proxies = blockList(LOOPBACK);
    return (socket, header) => {
      const remote = normalizeAddress(socket);
      if (remote === undefined || !contains(proxies, remote)) return remote;
      return normalizeAddress(header("cf-connecting-ip")) ?? remote;
    };
  }
  const proxies = blockList(trusted);
  return (socket, header) => {
    const remote = normalizeAddress(socket);
    if (remote === undefined || !contains(proxies, remote)) return remote;
    // From the right: each hop was written by the proxy after it. The
    // leftmost is the client's own claim, so it counts only when every hop
    // after it is a trusted proxy.
    const hops = (header("x-forwarded-for") ?? "").split(",");
    for (let index = hops.length - 1; index >= 0; index--) {
      const hop = hops[index]?.trim() ?? "";
      if (hop === "") continue;
      const address = normalizeAddress(hop);
      if (address === undefined) return remote;
      if (!contains(proxies, address)) return address;
    }
    return remote;
  };
}

/** The eight 16-bit groups of an IPv6 address, as numbers. */
function ipv6Groups(address: string): number[] {
  let text = address.split("%")[0] ?? address;
  // An IPv4 tail (`64:ff9b::1.2.3.4`) is two groups.
  const tail = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (tail !== null) {
    const [a, b, c, d] = tail.slice(1).map(Number) as [number, number, number, number];
    text = `${text.slice(0, tail.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = "", rest] = text.split("::");
  const left = head === "" ? [] : head.split(":");
  const right = rest === undefined || rest === "" ? [] : rest.split(":");
  const fill = rest === undefined ? [] : Array(8 - left.length - right.length).fill("0");
  return [...left, ...fill, ...right].map((group) => Number.parseInt(group, 16));
}

/**
 * The key a rate limit counts a client by: its address, but IPv6 grouped by
 * its /64, which is what one subscriber holds; otherwise a /64 could rotate
 * addresses without end. Anything else passes unchanged.
 */
export function rateLimitKey(address: string | undefined): string | undefined {
  if (address === undefined || isIP(address) !== 6) return address;
  const prefix = ipv6Groups(address)
    .slice(0, 4)
    .map((group) => group.toString(16));
  return `${prefix.join(":")}::/64`;
}

/**
 * The address the server listens on (`HOST`). With `"tunnel"` it is loopback:
 * `127.0.0.1` by default, and any other address fails, since whoever reached
 * it could forge `CF-Connecting-IP`.
 */
export function listenHost(
  trusted: TrustedProxies | undefined,
  host: string | undefined,
): string | undefined {
  if (trusted !== "tunnel") return host;
  if (host === undefined) return "127.0.0.1";
  const address = host === "localhost" ? "127.0.0.1" : normalizeAddress(host);
  if (address !== undefined && contains(blockList(LOOPBACK), address)) return host;
  throw new Error(
    `server.trustedProxies is "tunnel", which trusts CF-Connecting-IP from this machine's loopback only, but HOST is "${host}": whoever reaches that address could forge a visitor's address. Unset HOST (the server then listens on 127.0.0.1), or set it to 127.0.0.1 or ::1. When cloudflared runs in another container, list that network's subnet in server.trustedProxies instead of "tunnel".`,
  );
}
