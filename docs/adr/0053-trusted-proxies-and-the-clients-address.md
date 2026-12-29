# 0053. Trusted proxies and the client's address

- Status: Accepted
- Date: 2026-12-21
- Amends: [0014](0014-authentication-with-better-auth.md), [0040](0040-network-safety-for-plugins.md)

## Context

The rate limits (sign-in, the installer, plugins' public forms and webhooks) count by the client's address, and until now that was the socket's: a header sent by the client was never trusted. Behind a proxy or a CDN every visitor shares the proxy's address, so one visitor's mistakes would lock everyone out. The client's address then comes in a header (`CF-Connecting-IP`, `X-Forwarded-For`), which anyone can also send: trusting it from anyone lets a client choose its own address and escape every limit.

## Decision

- **Nobody is trusted by default.** `server.trustedProxies` in `cms.config.ts` says who may tell the client's address, in one of three modes that are never mixed:
  - `"cloudflare"`: connections from Cloudflare's published ranges, through `CF-Connecting-IP`.
  - `"tunnel"`: connections from loopback (Cloudflare Tunnel's `cloudflared` on the same machine), through `CF-Connecting-IP`.
  - a list of addresses and CIDRs (the site's own nginx, Caddy, or a container network), through `X-Forwarded-For`.
- **A header counts only when the connection comes from a trusted proxy;** otherwise it is ignored and the socket's address is used. A value that is not an IP is ignored the same way. IPv4-mapped IPv6 addresses (`::ffff:a.b.c.d`) are read as IPv4.
- **`X-Forwarded-For` is read from the right:** each hop was appended by the proxy after it, so the hops that are listed proxies are dropped and the first that is not is the client. The leftmost value is written by the client and counts only when every hop after it is a trusted proxy.
- **Rate limits count IPv6 by its /64,** what one subscriber holds; otherwise a /64 could rotate addresses without end. Better Auth groups the sign-in's the same way from the address the server gives it.
- **`"tunnel"` listens on loopback only.** Trusting loopback is trusting the machine: any process on it could send `CF-Connecting-IP`, which is acceptable on a dedicated machine. With `"tunnel"` the server listens on `127.0.0.1` when `HOST` is not set, and refuses to start, saying why and how to fix it, when `HOST` is any address that is not loopback: whoever reached it could forge a visitor's address. When `cloudflared` runs in another container, its connections come from that network, not from loopback: the site lists the network's subnet as a CIDR, and the preset is not relaxed to cover it.
- **Cloudflare's ranges are pinned in the repository** (`apps/server/src/proxy/cloudflare-ranges.ts`), with the date they were fetched; `pnpm cloudflare:ranges` updates them, and the change is reviewed like any other. A running server never fetches them. `cms check`, and the boot of a site that uses the preset, warn when they are older than six months, without failing.

## Consequences

- Sites behind a proxy must declare it, or every visitor shares one limit. Sites reached directly change nothing.
- A wrong list is the risk: trusting a network the public can reach lets anyone choose their address. The modes are narrow on purpose, and the production guide shows each case.
- The resolved address is the one the logs and later features use: one place decides it.

## Amendment (2026-12-21): the `"cloudflare"` preset removed

Writing the production guide showed that the `"cloudflare"` preset fits only a server Cloudflare connects to directly, with no proxy in between. The server speaks no TLS, so that means plain HTTP from Cloudflare to the origin; with a TLS proxy in between (Caddy), the connection comes from loopback and the preset no longer recognizes Cloudflare. It is removed before any release:

- `server.trustedProxies` takes `"tunnel"` or a list of addresses and CIDRs; `"cloudflare"` is refused by the schema.
- An origin exposed to Cloudflare goes through Caddy, which trusts Cloudflare's ranges, reads `CF-Connecting-IP` and sends the visitor's address alone in `X-Forwarded-For`; the server trusts Caddy with `["127.0.0.1/32"]`.
- Cloudflare's ranges are no longer pinned in the repository: `apps/server/src/proxy/cloudflare-ranges.ts`, `pnpm cloudflare:ranges` and the warnings about their age are gone. Caddy and the firewall read the ranges from Cloudflare when they are set up.
