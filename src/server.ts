import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { fireAndForget, startCachePruner } from "./lib/background";
import { openSqliteDatabase, pruneExpiredLookupCache } from "./lib/db";
import { loadDotEnv, readServerConfig } from "./lib/env";
import { createInMemoryRateLimiter } from "./lib/rateLimit";

loadDotEnv();
const config = readServerConfig();
const db = openSqliteDatabase(config.dbPath);

fireAndForget(
  pruneExpiredLookupCache(db).then((deleted) => {
    if (deleted > 0) {
      console.log(
        JSON.stringify({
          message: "lookup cache pruned",
          deletedRows: deleted,
        })
      );
    }
  })
);
const pruneTimer = startCachePruner(db);

const app = createApp({
  DB: db,
  CONTACT_EMAIL: config.contactEmail,
  OPENALEX_API_KEY: config.openAlexApiKey,
  MCP_AUTH_TOKEN: config.mcpAuthToken,
  RATE_LIMITER: createInMemoryRateLimiter({ maxRequests: 20, windowMs: 60_000 }),
  scheduleBackground: fireAndForget,
});

const server = serve(
  {
    fetch: app.fetch,
    port: config.port,
    hostname: config.host,
  },
  (info) => {
    console.log(
      JSON.stringify({
        message: "citation-checker listening",
        url: `http://localhost:${info.port}`,
        host: info.address,
        port: info.port,
        dbPath: config.dbPath,
        mcpEnabled: Boolean(config.mcpAuthToken),
      })
    );
  }
);

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(JSON.stringify({ message: "shutting down", signal }));
  clearInterval(pruneTimer);
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
