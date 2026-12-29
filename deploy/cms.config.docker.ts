// The site's config when cloudflared runs in a Docker container
// (deploy/docker/compose.yml): its connections come from the Docker network,
// not from loopback, so the "tunnel" preset does not fit. The server listens
// on that network's gateway (HOST=172.30.0.1) and trusts its subnet.
import { defineConfig } from "coreleaf";

export default defineConfig({
  // #region server
  server: { trustedProxies: ["172.30.0.0/24"] },
  // #endregion server
});
