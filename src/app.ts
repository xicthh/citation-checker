import path from "node:path";
import { fileURLToPath } from "node:url";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { createMcpRoute } from "./mcp/server";
import { createAuditsRoute } from "./routes/audits";
import { createExportRoute } from "./routes/export";
import type { AppEnv } from "./types";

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
const DEFAULT_PUBLIC_DIR = fileURLToPath(new URL("../public", import.meta.url));

export function createApp(
  appEnv: AppEnv,
  options: { publicDir?: string } = {}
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
    return c.json({
      ok: true,
      service: "citation-checker",
    });
  });

  app.route("/api/audits", createAuditsRoute(appEnv));
  app.route("/api/audits", createExportRoute(appEnv));
  app.all("/api", (c) => c.json({ error: "Not found." }, 404));
  app.all("/api/*", (c) => c.json({ error: "Not found." }, 404));
  app.route("/mcp", createMcpRoute(appEnv));

  const publicDir = options.publicDir ?? DEFAULT_PUBLIC_DIR;
  const root = path.relative(process.cwd(), publicDir) || ".";
  app.use("*", serveStatic({ root }));
  app.notFound((c) => c.text("Not found.", 404));

  return app;
}
