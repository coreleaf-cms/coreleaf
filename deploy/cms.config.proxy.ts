// The site's config on a server that Cloudflare reaches through Caddy, on the
// same machine: Caddy works out the visitor's address and sends it alone in
// X-Forwarded-For (deploy/Caddyfile). The server listens on 127.0.0.1 (HOST).
import { defineConfig } from "coreleaf";

export default defineConfig({
  // #region server
  server: { trustedProxies: ["127.0.0.1/32"] },
  // #endregion server
});
