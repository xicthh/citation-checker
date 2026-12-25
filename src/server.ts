import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { serve } from "@hono/node-server";
import { createApp, type EmbeddedAsset } from "./app";
import { fireAndForget, startCachePruner } from "./lib/background";
import { openSqliteDatabase, pruneExpiredLookupCache, type MigrationEntry } from "./lib/db";
import { loadDotEnv, readServerConfig } from "./lib/env";
import { createInMemoryRateLimiter } from "./lib/rateLimit";

export interface StartServerOptions {
  embeddedAssets?: ReadonlyMap<string, EmbeddedAsset>;
  migrations?: MigrationEntry[];
  isStandaloneExe?: boolean;
}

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

function resolveStandaloneDbPath(): string {
  const exeDirData = path.join(path.dirname(process.execPath), "data");
  try {
    fs.mkdirSync(exeDirData, { recursive: true });
    const probe = path.join(exeDirData, ".write-test");
    fs.writeFileSync(probe, "");
    fs.unlinkSync(probe);
    return path.join(exeDirData, "citations.db");
  } catch {
    const homeData = path.join(os.homedir(), ".citation-checker");
    fs.mkdirSync(homeData, { recursive: true });
    return path.join(homeData, "citations.db");
  }
}

export function startServer(options: StartServerOptions = {}): void {
  loadDotEnv();
  const config = readServerConfig();
  const isStandaloneExe = Boolean(options.isStandaloneExe);
  const dbPath =
    process.env.DB_PATH?.trim() ||
    (isStandaloneExe ? resolveStandaloneDbPath() : config.dbPath);

  const shouldOpen =
    process.env.NO_OPEN !== "1" &&
    (isStandaloneExe || process.argv.includes("--open") || process.env.OPEN_BROWSER === "1");
  const allowShutdown = isStandaloneExe || process.env.ALLOW_UI_SHUTDOWN === "1";

  const db = openSqliteDatabase(dbPath, options.migrations);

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

  const pidFile = process.env.PID_FILE?.trim();

  function removePidFile(): void {
    if (!pidFile) return;
    try {
      fs.unlinkSync(pidFile);
    } catch {
      // ignore missing pid file
    }
  }

  let shuttingDown = false;
  let server: ReturnType<typeof serve>;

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
    // Ensure process exits even if a keep-alive browser socket lingers
    setTimeout(() => {
      try {
        db.close();
      } catch {
        // ignore close errors
      }
      process.exit(0);
    }, 1000).unref();
  }

  const app = createApp(
    {
      DB: db,
      CONTACT_EMAIL: config.contactEmail,
      OPENALEX_API_KEY: config.openAlexApiKey,
      MCP_AUTH_TOKEN: config.mcpAuthToken,
      RATE_LIMITER: createInMemoryRateLimiter({ maxRequests: 20, windowMs: 60_000 }),
      scheduleBackground: fireAndForget,
    },
    {
      embeddedAssets: options.embeddedAssets,
      allowShutdown,
      onShutdown: allowShutdown ? () => shutdown("UI") : undefined,
    }
  );

  server = serve(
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
      if (isStandaloneExe) {
        console.log("");
        console.log(`Citation Checker is running at ${url}`);
        console.log(`Database: ${dbPath}`);
        console.log('Close this window or click "Quit App" in your browser to stop.');
        console.log("");
      } else {
        console.log(
          JSON.stringify({
            message: "citation-checker listening",
            url,
            host: info.address,
            port: info.port,
            dbPath,
            mcpEnabled: Boolean(config.mcpAuthToken),
          })
        );
      }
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

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

const entryArg = process.argv[1] ?? "";
if (/(?:^|[\\/])server\.(?:ts|js|mjs|cjs)$/.test(entryArg)) {
  startServer();
}
