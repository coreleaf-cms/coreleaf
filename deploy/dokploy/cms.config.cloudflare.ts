// The site's config on Dokploy with Cloudflare in front of Traefik: the
// visitor's address is two hops away, so the server trusts dokploy-network's
// subnet (Traefik) and Cloudflare's ranges, printed by `sh steps.sh ranges`.
// Traefik must trust Cloudflare's ranges too (traefik-entrypoints.yml).
import { defineConfig } from "coreleaf";

export default defineConfig({
  // #region server
  server: {
    trustedProxies: [
      // dokploy-network's subnet, from `sh steps.sh network`.
      "10.0.1.0/24",
      // Then Cloudflare's ranges, one line each, from `sh steps.sh ranges`.
    ],
  },
  // #endregion server
});
