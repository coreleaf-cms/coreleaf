// First: on an unsupported Node, the server stops here (ADR 0061).
import "./node-version-guard.ts";
import { serve } from "@hono/node-server";
import { createServer } from "./boot.ts";
import { loadConfig } from "./config.ts";
import { createLogger } from "./log/logger.ts";
import { loadSiteEnv } from "./site/site-env.ts";

// The site's `.env`, under what the environment already says (ADR 0061).
loadSiteEnv(process.env);
const config = loadConfig(process.env);
// JSON lines in production, readable lines in development (ADR 0055).
const logger = createLogger({
  level: config.CMS_LOG_LEVEL,
  format: config.production ? "json" : "text",
});
// In development, a local theme's change shows at the next request (ADR 0058).
const cms = await createServer(config, { logger, watchThemes: !config.production });

const server = serve(
  {
    fetch: cms.app.fetch,
    port: config.PORT,
    ...(cms.host !== undefined && { hostname: cms.host }),
  },
  (info) => {
    logger.info(`CMS server listening on http://${cms.host ?? "localhost"}:${info.port}`);
  },
);

function shutdown(signal: NodeJS.Signals): void {
  logger.info(`Received ${signal}, shutting down`);
  server.close((error) => {
    if (error) logger.error("The server did not close cleanly", error);
    void cms.close().finally(() => process.exit(error ? 1 : 0));
  });
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
