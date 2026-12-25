import path from "node:path";
import { fileURLToPath } from "node:url";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { createMcpRoute } from "./mcp/server";
import { createAuditsRoute } from "./routes/audits";
import { createExportRoute } from "./routes/export";
import type { AppEnv } from "./types";

export interface EmbeddedAsset {
  contentType: string;
  body: Uint8Array;
}

const BASE_SECURITY_HEADERS: ReadonlyArray<[string, string]> = [
  ["X-Content-Type-Options", "nosniff"],
  ["X-Frame-Options", "DENY"],
  ["Referrer-Policy", "strict-origin-when-cross-origin"],
  ["Permissions-Policy", "camera=(), microphone=(), geolocation=()"],
  [
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
  ],
];

const NULL_BODY_STATUSES = new Set([204, 205, 304]);
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

function getDefaultPublicDir(): string {
  if (typeof import.meta?.url === "string" && import.meta.url) {
    return fileURLToPath(new URL("../public", import.meta.url));
  }
  return path.resolve(process.cwd(), "public");
}

export function createApp(
  appEnv: AppEnv,
  options: {
    publicDir?: string;
    embeddedAssets?: ReadonlyMap<string, EmbeddedAsset>;
    allowShutdown?: boolean;
    onShutdown?: () => void;
  } = {}
): Hono {
  const app = new Hono({ strict: false });

  app.use("*", async (c, next) => {
    const start = Date.now();
    await next();
    const url = new URL(c.req.url);
    const isHttps = url.protocol === "https:";
    const missingSecurity = BASE_SECURITY_HEADERS.some(([key]) => !c.res.headers.has(key));
    const needsHsts = isHttps && !c.res.headers.has("Strict-Transport-Security");
    const needsNoStore =
      (url.pathname === "/api" || url.pathname.startsWith("/api/")) &&
      !c.res.headers.has("Cache-Control");

    if (missingSecurity || needsHsts || needsNoStore) {
      const headers = new Headers(c.res.headers);
      for (const [key, value] of BASE_SECURITY_HEADERS) {
        if (!headers.has(key)) {
          headers.set(key, value);
        }
      }
      if (needsHsts) {
        headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
      }
      if (needsNoStore) {
        headers.set("Cache-Control", "no-store");
      }
      const status = c.res.status;
      c.res = new Response(NULL_BODY_STATUSES.has(status) ? null : c.res.body, {
        status,
        statusText: c.res.statusText,
        headers,
      });
    }

    console.log(
      JSON.stringify({
        message: "request completed",
        method: c.req.method,
        path: url.pathname,
        status: c.res.status,
        durationMs: Date.now() - start,
      })
    );
  });

  app.onError((error, c) => {
    console.error(
      JSON.stringify({
        message: "unhandled error",
        method: c.req.method,
        path: new URL(c.req.url).pathname,
        error: error instanceof Error ? error.message : String(error),
      })
    );
    return c.json({ error: "Internal server error." }, 500);
  });

  app.get("/api/health", (c) => {
    if (options.allowShutdown) {
      return c.json({
        ok: true,
        service: "citation-checker",
        canShutdown: true,
      });
    }
    return c.json({
      ok: true,
      service: "citation-checker",
    });
  });

  if (options.allowShutdown && options.onShutdown) {
    const onShutdown = options.onShutdown;
    app.post("/api/shutdown", (c) => {
      const host = new URL(c.req.url).hostname.toLowerCase();
      if (!LOOPBACK_HOSTS.has(host)) {
        return c.json({ error: "Shutdown is only allowed from localhost." }, 403);
      }
      setTimeout(() => onShutdown(), 150);
      return c.json({ ok: true, shuttingDown: true });
    });
  }

  app.route("/api/audits", createAuditsRoute(appEnv));
  app.route("/api/audits", createExportRoute(appEnv));
  app.all("/api", (c) => c.json({ error: "Not found." }, 404));
  app.all("/api/*", (c) => c.json({ error: "Not found." }, 404));
  app.route("/mcp", createMcpRoute(appEnv));

  if (options.embeddedAssets) {
    const assets = options.embeddedAssets;
    app.use("*", async (c, next) => {
      if (c.req.method !== "GET" && c.req.method !== "HEAD") {
        await next();
        return;
      }
      const pathname = new URL(c.req.url).pathname;
      const key = pathname === "/" ? "/index.html" : pathname;
      const asset = assets.get(key);
      if (!asset) {
        await next();
        return;
      }
      return new Response(c.req.method === "HEAD" ? null : Buffer.from(asset.body), {
        status: 200,
        headers: {
          "Content-Type": asset.contentType,
          "Cache-Control": key === "/index.html" ? "no-cache" : "public, max-age=3600",
        },
      });
    });
  } else {
    const publicDir = options.publicDir ?? getDefaultPublicDir();
    const root = path.relative(process.cwd(), publicDir) || ".";
    app.use("*", serveStatic({ root }));
  }

  app.notFound((c) => c.text("Not found.", 404));

  return app;
}
