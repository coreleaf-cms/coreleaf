// The site's config on Dokploy: visitors reach the container through Traefik
// only, from dokploy-network, so the server trusts that network's subnet and
// reads the visitor's address from X-Forwarded-For. Find the subnet with
// `sh steps.sh network` on the Dokploy server: 10.0.1.0/24 is only an example.
import { defineConfig } from "coreleaf";

export default defineConfig({
  // #region server
  server: { trustedProxies: ["10.0.1.0/24"] },
  // #endregion server
});
