import { timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { fireAndForget } from "../lib/background";
import {
  buildAuditSummary,
  createAuditRun,
  createLookupCache,
  listAuditRuns,
} from "../lib/db";
import { MAX_CITATIONS_PER_BATCH, MAX_REQUEST_BYTES, parseCitations } from "../lib/parser";
import { enrichCitationsWithInText, parseCitationStyle } from "../lib/styleChecker";
import { verifyCitations } from "../lib/verifier";
import {
  ALL_CITATION_STYLES,
  ALL_PROVIDERS,
  type AppEnv,
  type InputFormat,
  type ProviderName,
} from "../types";

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const MCP_OWNER_ID = "mcp";
const MCP_PROTOCOL_VERSION = "2025-03-26";
const SERVER_INFO = {
  name: "citation-checker",
  version: "2.0.0",
};

const TOOLS = [
  {
    name: "check_citations",
    description:
      "Parse, verify, and format-check academic citations (BibTeX, RIS, Markdown, or plain text) against Crossref, OpenAlex, arXiv, PubMed, and Open Library.",
    inputSchema: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: `Raw BibTeX, RIS, Markdown bibliography, or plain-text citations (max ${MAX_CITATIONS_PER_BATCH} per call).`,
        },
        format: {
          type: "string",
          enum: ["auto", "bibtex", "ris", "markdown", "text"],
          description: "Input format override. Defaults to auto-detection.",
        },
        citationStyle: {
          type: "string",
          enum: [...ALL_CITATION_STYLES],
          description: "Citation formatting style to check against (default: apa).",
        },
        title: {
          type: "string",
          description: "Optional label for the saved audit run.",
        },
        save: {
          type: "boolean",
          description: "Whether to save the audit run to private MCP SQLite history. Defaults to true.",
        },
        forceRefresh: {
          type: "boolean",
          description: "Bypass cache to fetch fresh verification and retraction data.",
        },
        providers: {
          type: "array",
          items: { type: "string", enum: [...ALL_PROVIDERS] },
          description: "Optional subset of providers to query.",
        },
      },
      required: ["text"],
    },
  },
  {
    name: "get_audit_history",
    description: "List recent saved private MCP citation audit runs from local SQLite.",
    inputSchema: {
      type: "object",
      properties: {
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          description: "Maximum number of runs to return (default 10).",
        },
      },
    },
  },
] as const;

const SETUP_PAGE_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="robots" content="noindex, nofollow" />
    <title>Private MCP Setup</title>
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    <link rel="icon" href="/favicon.ico" sizes="any" />
    <style>
      :root {
        --bg: #f6f7f9;
        --surface: #ffffff;
        --border: #dfe4ec;
        --text: #152033;
        --muted: #5a6679;
        --accent: #1d4ed8;
        --err-bg: #fef3f2;
        --err-fg: #b42318;
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
        background: var(--bg);
        color: var(--text);
        display: grid;
        place-items: center;
        min-height: 100vh;
        padding: 24px;
      }
      .card {
        width: 100%;
        max-width: 680px;
        background: var(--surface);
        border: 1px solid var(--border);
        border-radius: 14px;
        padding: 24px;
        box-shadow: 0 4px 16px rgba(15, 23, 42, 0.06);
      }
      h1 { margin: 0 0 6px; font-size: 20px; }
      p { margin: 0 0 16px; color: var(--muted); font-size: 14px; line-height: 1.5; }
      label { display: block; font-size: 12px; font-weight: 600; text-transform: uppercase; color: var(--muted); margin-bottom: 6px; }
      .row { display: flex; gap: 10px; }
      input[type="password"] {
        flex: 1;
        font: inherit;
        padding: 9px 12px;
        border: 1px solid var(--border);
        border-radius: 8px;
      }
      button {
        font: inherit;
        font-weight: 600;
        font-size: 13.5px;
        padding: 9px 14px;
        border: none;
        border-radius: 8px;
        background: var(--accent);
        color: #fff;
        cursor: pointer;
      }
      .err {
        margin-top: 12px;
        padding: 10px 12px;
        border-radius: 8px;
        background: var(--err-bg);
        color: var(--err-fg);
        font-size: 13px;
      }
      .hidden { display: none; }
      pre {
        margin: 8px 0 0;
        padding: 12px;
        border-radius: 8px;
        background: #0f172a;
        color: #e2e8f0;
        font-size: 12px;
        overflow-x: auto;
      }
      .section { margin-top: 18px; }
      code.box {
        display: block;
        padding: 8px 10px;
        border-radius: 8px;
        background: #f1f4f8;
        border: 1px solid var(--border);
        font-size: 12.5px;
      }
    </style>
  </head>
  <body>
    <main class="card">
      <h1>Private MCP Access</h1>
      <p>Enter your <code>MCP_AUTH_TOKEN</code> environment variable to unlock and view your private MCP configuration.</p>
      <form id="unlock-form">
        <label for="token-input">Bearer Token</label>
        <div class="row">
          <input id="token-input" type="password" autocomplete="off" placeholder="Enter MCP_AUTH_TOKEN" required />
          <button id="unlock-btn" type="submit">Unlock</button>
        </div>
      </form>
      <p id="error-box" class="err hidden" role="alert"></p>
      <section id="details" class="section hidden">
        <label>Endpoint URL</label>
        <code id="endpoint-url" class="box"></code>
        <div class="section">
          <label>Authenticated Tools</label>
          <pre id="tools-json"></pre>
        </div>
        <div class="section">
          <label>Sample Authorized Request</label>
          <pre id="curl-snippet"></pre>
        </div>
      </section>
    </main>
    <script>
      const form = document.getElementById("unlock-form");
      const tokenInput = document.getElementById("token-input");
      const unlockBtn = document.getElementById("unlock-btn");
      const errorBox = document.getElementById("error-box");
      const details = document.getElementById("details");
      const endpoint = window.location.origin + "/mcp";

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        errorBox.classList.add("hidden");
        details.classList.add("hidden");
        const token = tokenInput.value.trim();
        if (!token) return;
        unlockBtn.disabled = true;
        unlockBtn.textContent = "Checking...";
        try {
          const res = await fetch("/mcp", {
            method: "GET",
            headers: { Authorization: "Bearer " + token },
          });
          const data = await res.json();
          if (!res.ok) {
            throw new Error(data.error || "Unauthorized");
          }
          document.getElementById("endpoint-url").textContent = endpoint;
          document.getElementById("tools-json").textContent = JSON.stringify(data.tools || [], null, 2);
          document.getElementById("curl-snippet").textContent = [
            'curl -X POST "' + endpoint + '" \\\\',
            '  -H "Authorization: Bearer <YOUR_MCP_AUTH_TOKEN>" \\\\',
            '  -H "Content-Type: application/json" \\\\',
            "  -d '" + JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) + "'",
          ].join("\\n");
          details.classList.remove("hidden");
        } catch (err) {
          errorBox.textContent = err.message || "Authentication failed.";
          errorBox.classList.remove("hidden");
        } finally {
          unlockBtn.disabled = false;
          unlockBtn.textContent = "Unlock";
        }
      });
    </script>
  </body>
</html>
`;

function rpcResult(id: string | number | null, result: unknown) {
  return { jsonrpc: "2.0", id, result };
}

function rpcError(id: string | number | null, code: number, message: string) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

export async function verifyBearerToken(
  authHeader: string | null,
  expectedToken: string | undefined
): Promise<boolean> {
  if (!expectedToken || !expectedToken.trim()) return false;
  if (!authHeader || !authHeader.startsWith("Bearer ")) return false;
  const provided = authHeader.slice(7).trim();
  if (!provided) return false;

  const encoder = new TextEncoder();
  const [providedHash, expectedHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(provided)),
    crypto.subtle.digest("SHA-256", encoder.encode(expectedToken)),
  ]);
  return timingSafeEqual(new Uint8Array(providedHash), new Uint8Array(expectedHash));
}

export async function handleMcpRequest(
  req: JsonRpcRequest,
  env: AppEnv,
  scheduleBackground?: (p: Promise<unknown>) => void,
  fetchFn: typeof fetch = fetch
): Promise<{ status: number; body: Record<string, unknown> | null }> {
  const isObj = req !== null && typeof req === "object" && !Array.isArray(req);
  const id = isObj ? (req.id ?? null) : null;

  if (!isObj || req.jsonrpc !== "2.0" || typeof req.method !== "string") {
    return { status: 400, body: rpcError(id, -32600, "Invalid JSON-RPC 2.0 request.") };
  }

  switch (req.method) {
    case "initialize":
      return {
        status: 200,
        body: rpcResult(id, {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
        }),
      };

    case "notifications/initialized":
      return { status: 202, body: null };

    case "ping":
      return { status: 200, body: rpcResult(id, {}) };

    case "tools/list":
      return { status: 200, body: rpcResult(id, { tools: TOOLS }) };

    case "tools/call": {
      const params =
        req.params && typeof req.params === "object" && !Array.isArray(req.params)
          ? req.params
          : null;
      const toolName = params?.name;
      const rawArgs = params?.arguments;
      if (
        rawArgs !== undefined &&
        (rawArgs === null || typeof rawArgs !== "object" || Array.isArray(rawArgs))
      ) {
        return {
          status: 200,
          body: rpcError(id, -32602, "Invalid params: arguments must be an object."),
        };
      }
      const args = (rawArgs ?? {}) as Record<string, unknown>;

      if (toolName === "get_audit_history") {
        const rawLimit = args.limit;
        const limit =
          typeof rawLimit === "number" && Number.isFinite(rawLimit)
            ? Math.min(Math.max(Math.trunc(rawLimit), 1), 50)
            : 10;
        const runs = await listAuditRuns(env.DB, MCP_OWNER_ID, limit);
        return {
          status: 200,
          body: rpcResult(id, {
            content: [{ type: "text", text: JSON.stringify({ runs }, null, 2) }],
          }),
        };
      }

      if (toolName === "check_citations") {
        const text = typeof args.text === "string" ? args.text.trim() : "";
        if (!text) {
          return {
            status: 200,
            body: rpcResult(id, {
              isError: true,
              content: [{ type: "text", text: "Missing required argument: text" }],
            }),
          };
        }

        const validInputFormats: readonly InputFormat[] = [
          "auto",
          "bibtex",
          "ris",
          "markdown",
          "text",
        ];
        const parseFormatArg = (val: unknown): InputFormat | null => {
          if (val === undefined || val === null) return "auto";
          if (typeof val !== "string") return null;
          const lower = val.trim().toLowerCase();
          return (validInputFormats as readonly string[]).includes(lower)
            ? (lower as InputFormat)
            : null;
        };

        const hasFormat = args.format !== undefined;
        const hasAlias = args.inputFormat !== undefined;
        const parsedFormat = hasFormat ? parseFormatArg(args.format) : undefined;
        const parsedAlias = hasAlias ? parseFormatArg(args.inputFormat) : undefined;
        if ((hasFormat && !parsedFormat) || (hasAlias && !parsedAlias)) {
          return {
            status: 200,
            body: rpcResult(id, {
              isError: true,
              content: [
                {
                  type: "text",
                  text: "Unknown format. Allowed: auto, bibtex, ris, markdown, text.",
                },
              ],
            }),
          };
        }
        if (parsedFormat && parsedAlias && parsedFormat !== parsedAlias) {
          return {
            status: 200,
            body: rpcResult(id, {
              isError: true,
              content: [{ type: "text", text: "Conflicting format and inputFormat arguments." }],
            }),
          };
        }
        const format: InputFormat = parsedFormat ?? parsedAlias ?? "auto";

        let citationStyle = parseCitationStyle("apa")!;
        if (args.citationStyle !== undefined && args.citationStyle !== null) {
          const parsedStyle = parseCitationStyle(args.citationStyle);
          if (!parsedStyle) {
            return {
              status: 200,
              body: rpcResult(id, {
                isError: true,
                content: [
                  {
                    type: "text",
                    text: `Unknown citationStyle: ${String(args.citationStyle)}. Allowed: ${ALL_CITATION_STYLES.join(", ")}.`,
                  },
                ],
              }),
            };
          }
          citationStyle = parsedStyle;
        }

        let providers: ProviderName[] | undefined = undefined;
        if (args.providers !== undefined) {
          if (!Array.isArray(args.providers) || args.providers.length === 0) {
            return {
              status: 200,
              body: rpcResult(id, {
                isError: true,
                content: [{ type: "text", text: "providers must be a non-empty array." }],
              }),
            };
          }
          const invalid = args.providers.filter(
            (p) => typeof p !== "string" || !(ALL_PROVIDERS as readonly string[]).includes(p)
          );
          if (invalid.length > 0) {
            return {
              status: 200,
              body: rpcResult(id, {
                isError: true,
                content: [
                  {
                    type: "text",
                    text: `Unknown provider(s): ${invalid.join(", ")}. Allowed: ${ALL_PROVIDERS.join(", ")}.`,
                  },
                ],
              }),
            };
          }
          providers = args.providers as ProviderName[];
        }

        const save = args.save !== false;
        const { detectedFormat, citations: parsed } = parseCitations(text, format);
        if (parsed.length === 0) {
          return {
            status: 200,
            body: rpcResult(id, {
              isError: true,
              content: [{ type: "text", text: "No citations could be parsed from input." }],
            }),
          };
        }
        if (parsed.length > MAX_CITATIONS_PER_BATCH) {
          return {
            status: 200,
            body: rpcResult(id, {
              isError: true,
              content: [
                {
                  type: "text",
                  text: `Batch too large (${parsed.length}). Max ${MAX_CITATIONS_PER_BATCH} citations per call.`,
                },
              ],
            }),
          };
        }

        const runId = crypto.randomUUID();
        const title =
          typeof args.title === "string" && args.title.trim()
            ? args.title.trim().slice(0, 120)
            : `MCP Audit (${parsed.length} ${parsed.length === 1 ? "citation" : "citations"})`;

        const cache = createLookupCache(env.DB);
        const verified = await verifyCitations(runId, parsed, {
          providers,
          citationStyle,
          detectedFormat,
          cache,
          fetchFn,
          contactEmail: env.CONTACT_EMAIL,
          openAlexApiKey: env.OPENALEX_API_KEY,
          forceRefresh: Boolean(args.forceRefresh),
          scheduleBackground,
        });

        const summary = buildAuditSummary(
          runId,
          MCP_OWNER_ID,
          title,
          detectedFormat,
          citationStyle,
          verified
        );
        if (save) {
          await createAuditRun(env.DB, summary, verified);
        }

        const enriched = enrichCitationsWithInText(verified, citationStyle);
        return {
          status: 200,
          body: rpcResult(id, {
            content: [
              {
                type: "text",
                text: JSON.stringify({ run: summary, citations: enriched, saved: save }, null, 2),
              },
            ],
          }),
        };
      }

      return { status: 200, body: rpcError(id, -32601, `Unknown tool: ${String(toolName)}`) };
    }

    default:
      return { status: 200, body: rpcError(id, -32601, `Method not found: ${req.method}`) };
  }
}

export function createMcpRoute(appEnv: AppEnv): Hono {
  const route = new Hono({ strict: false });
  const scheduleBackground = appEnv.scheduleBackground ?? fireAndForget;

  route.get("/setup", (c) => {
    return c.html(SETUP_PAGE_HTML, 200, {
      "X-Robots-Tag": "noindex, nofollow",
      "Cache-Control": "no-store",
    });
  });

  route.use("*", async (c, next) => {
    const authorized = await verifyBearerToken(
      c.req.header("Authorization") ?? null,
      appEnv.MCP_AUTH_TOKEN
    );
    c.header("X-Robots-Tag", "noindex, nofollow");
    c.header("Cache-Control", "no-store");
    if (!authorized) {
      c.header("WWW-Authenticate", "Bearer");
      return c.json(
        { error: "Unauthorized. Provide a valid Authorization: Bearer <MCP_AUTH_TOKEN> header." },
        401
      );
    }
    await next();
  });

  route.get("/", (c) => {
    return c.json({
      name: SERVER_INFO.name,
      version: SERVER_INFO.version,
      protocolVersion: MCP_PROTOCOL_VERSION,
      transport: "streamable-http",
      tools: TOOLS.map((t) => ({ name: t.name, description: t.description })),
    });
  });

  route.post("/", async (c) => {
    const mediaType = (c.req.header("Content-Type") ?? "").split(";", 1)[0].trim().toLowerCase();
    if (mediaType !== "application/json") {
      return c.json(rpcError(null, -32600, "Content-Type must be application/json."), 415);
    }

    const contentLength = Number.parseInt(c.req.header("content-length") ?? "0", 10);
    if (contentLength > MAX_REQUEST_BYTES) {
      return c.json(rpcError(null, -32600, `Payload exceeds ${MAX_REQUEST_BYTES} bytes.`), 413);
    }

    const rawBody = await c.req.text();
    if (new TextEncoder().encode(rawBody).byteLength > MAX_REQUEST_BYTES) {
      return c.json(rpcError(null, -32600, `Payload exceeds ${MAX_REQUEST_BYTES} bytes.`), 413);
    }

    let payload: JsonRpcRequest;
    try {
      const parsed: unknown = JSON.parse(rawBody);
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        return c.json(rpcError(null, -32600, "Invalid JSON-RPC 2.0 request."), 400);
      }
      payload = parsed as JsonRpcRequest;
    } catch {
      return c.json(rpcError(null, -32700, "Parse error: invalid JSON."), 400);
    }

    const result = await handleMcpRequest(payload, appEnv, scheduleBackground);
    if (result.body === null) {
      return c.body(null, 202);
    }
    return c.json(result.body, result.status as 200 | 400);
  });

  route.all("*", (c) => {
    return c.json({ error: "Not found." }, 404);
  });

  return route;
}
