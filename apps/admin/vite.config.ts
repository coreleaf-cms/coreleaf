import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type ProxyOptions } from "vite";
import { sharedModules } from "./shared-modules.ts";
import { themeBoot } from "./theme-boot.ts";

/** Where `pnpm dev` runs the server. */
const { CMS_DEV_SERVER: server = "http://localhost:3000" } = process.env;

const proxy: ProxyOptions = {
  target: server,
  changeOrigin: true,
  // The server accepts writes only from its own origin (ADR 0017); in development the
  // admin runs on Vite's origin, so the proxy presents the server's.
  configure: (proxyServer) => {
    proxyServer.on("proxyReq", (req) => req.setHeader("origin", server));
  },
};

export default defineConfig({
  base: "/admin/",
  plugins: [react(), tailwindcss(), sharedModules(), themeBoot()],
  resolve: { conditions: ["development"] },
  build: {
    outDir: "dist",
    assetsDir: "assets",
    // Every script and style is a file of the build: the admin's policy refuses inline ones (ADR 0018).
    assetsInlineLimit: 0,
    modulePreload: {
      // The plugins' part of the shell (src/plugin-admin/boot.tsx) loads after
      // the first render: the list of what it would preload is boot bytes,
      // for code that is never on the first render's path (ADR 0037).
      resolveDependencies: (url, deps) => (/(^|\/)boot-[\w-]+\.js$/.test(url) ? [] : deps),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    // `/assets`: the styles and scripts of the site's pages, which the preview opens on this origin.
    proxy: { "/api": proxy, "/media": proxy, "/assets": proxy },
  },
});
