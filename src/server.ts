import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { fireAndForget, startCachePruner } from "./lib/background";
import { openSqliteDatabase, pruneExpiredLookupCache } from "./lib/db";
import { loadDotEnv, readServerConfig } from "./lib/env";
import { createInMemoryRateLimiter } from "./lib/rateLimit";

loadDotEnv();
const config = readServerConfig();
const shouldOpen = process.argv.includes("--open") || process.env.OPEN_BROWSER === "1";

function openBrowser(url: string): void {
  try {
    if (process.platform === "win32") {
      spawn("cmd", ["/c", "start", "", url], {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      }).unref();
    } else if (process.platform === "darwin") {
      spawn("open", [url], {
        detached: true,
        stdio: "ignore",
      }).unref();
    } else {
      spawn("xdg-open", [url], {
        detached: true,
        stdio: "ignore",
      }).unref();
    }
  } catch (error) {
    console.error(
      JSON.stringify({
        message: "failed to open browser",
        url,
        error: error instanceof Error ? error.message : String(error),
      })
    );
  }
}

async function isAlreadyRunning(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { ok?: boolean; service?: string };
    return data.ok === true && data.service === "citation-checker";
  } catch {
    return false;
  }
}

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

const pidFile = process.env.PID_FILE?.trim();

function removePidFile(): void {
  if (!pidFile) return;
  try {
    fs.unlinkSync(pidFile);
  } catch {
    // ignore missing pid file
  }
}

const server = serve(
  {
    fetch: app.fetch,
    port: config.port,
    hostname: config.host,
  },
  (info) => {
    if (pidFile) {
      fs.mkdirSync(path.dirname(pidFile), { recursive: true });
      fs.writeFileSync(pidFile, `${process.pid}\n`, "utf8");
    }
    const url = `http://localhost:${info.port}`;
    console.log(
      JSON.stringify({
        message: "citation-checker listening",
        url,
        host: info.address,
        port: info.port,
        dbPath: config.dbPath,
        mcpEnabled: Boolean(config.mcpAuthToken),
      })
    );
    if (shouldOpen) {
      openBrowser(url);
    }
  }
);

server.on("error", async (err: NodeJS.ErrnoException) => {
  if (err.code === "EADDRINUSE") {
    if (shouldOpen && (await isAlreadyRunning(config.port))) {
      const url = `http://localhost:${config.port}`;
      console.log(
        JSON.stringify({
          message: "citation-checker already running; opening browser",
          url,
        })
      );
      openBrowser(url);
      clearInterval(pruneTimer);
      db.close();
      process.exit(0);
    }
    console.error(
      JSON.stringify({
        message: "port already in use",
        port: config.port,
        error: err.message,
      })
    );
  } else {
    console.error(
      JSON.stringify({
        message: "server error",
        error: err.message,
      })
    );
  }
  clearInterval(pruneTimer);
  db.close();
  process.exit(1);
});

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(JSON.stringify({ message: "shutting down", signal }));
  clearInterval(pruneTimer);
  removePidFile();
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
