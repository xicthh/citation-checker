# Citation Checker

Standalone, self-hostable academic reference checker built with **Node.js 22**, **Hono**, and local **SQLite** (`node:sqlite`).

No LLM API keys are required. Paste or upload a bibliography (plain text, Markdown, BibTeX, RIS, or `.docx`) to verify references against public scholarly indexes and live webpage/PDF URLs, check formatting against **APA 7th, MLA 9th, Chicago 17th, IEEE, AMA 11th, or Harvard**, and copy or download a clean corrected reference list.

## Features

- **6 Citation Styles:** APA 7th, MLA 9th, Chicago 17th, IEEE, AMA 11th, and Harvard, with organization-author awareness, Cyrillic-to-Latin transliteration, Russian surname-first matching, and short all-caps surname support.
- **Multi-Stage Verification:** Resilient 4-tier DOI cascade, arXiv/PMID/ISBN lookups, open-access scholarly indexes, serial journal registry fallback for complete linkless journal citations, and SSRF-safe webpage/PDF URL checks.
- **Integrity & Quality Checks:** Retraction/withdrawal detection, expressions of concern, outdated-source hints, cautionary venue warnings, duplicate detection, and word-level title diffs.
- **Corrected Reference List:** Live rich preview with hanging indents and italics, **Copy All**, alphabetical sorting with `2020a`/`2020b` disambiguation, and downloads in **Plain Text**, **Markdown**, **BibTeX**, **RIS**, and **RTF**.
- **In-Text Tools & Manual Review:** Per-citation copyable in-text snippets with a live `Page(s)` input, manuscript in-text cross-checking, inline **Edit & Re-check**, **Include in reference list** toggle, and manual verification (with undo) for unverified non-retracted items.
- **Local Privacy & Persistence:** All audits and lookup caches stay in a local SQLite database with per-browser session isolation (`HttpOnly`, `SameSite=Lax` cookie hashed in SQLite; `Secure` is added automatically on HTTPS).
- **Security & Operations:** Security headers (`CSP`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, plus `HSTS` over HTTPS), `Cache-Control: no-store` on `/api/*`, strict `Content-Type` (`415`) and JSON validation (`400`), in-memory per-IP rate limiting (`20` requests / `60s` returning `429`), and daily background pruning of expired cache entries.

## Download & Run (No Git Required)

**Prerequisites:** Node.js `>=22.13.0` from [nodejs.org](https://nodejs.org/).

1. Download the release zip from **Releases** (or click **Code → Download ZIP** on GitHub) and unzip it.
2. Run the launcher for your OS:
   - **Windows:** Double-click `start.bat`
   - **macOS / Linux:** Run `./start.sh` (if needed, first run `chmod +x start.sh`)

On first run, the launcher installs dependencies automatically, starts the local server, and opens **http://localhost:3000** in your browser.

## Quick Start (Local Node.js)

**Prerequisites:** Node.js `>=22.13.0` (uses Node's built-in `node:sqlite`).

```bash
npm install
npm start
```

Open **http://localhost:3000**.

The SQLite database directory and schema migrations are created automatically on startup (default path: `./data/citations.db`).

For development with auto-reload:

```bash
npm run dev
```

## Quick Start (Docker)

```bash
docker compose up
```

Open **http://localhost:3000**.

By default, `docker-compose.yml` stores the SQLite database in the named volume `citation-checker-data` mounted at `/app/data`. To use a local bind mount instead, replace the volume line with `./data:/app/data`.

## Configuration

Copy `.env.example` to `.env` if you want to customize settings (existing environment variables take precedence over `.env`):

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port to listen on. |
| `HOST` | `0.0.0.0` | Network interface to bind to. |
| `DB_PATH` | `./data/citations.db` | Path to the SQLite database file (auto-created with migrations). |
| `CONTACT_EMAIL` | *(unset)* | Optional email added to outbound scholarly API `User-Agent` headers. |
| `OPENALEX_API_KEY` | *(unset)* | Optional OpenAlex API key for higher quotas and priority search ordering. |
| `MCP_AUTH_TOKEN` | *(unset)* | Optional bearer token to enable the private `/mcp` JSON-RPC endpoint. |

## Optional Private MCP Endpoint (`/mcp`)

The server includes an unlinked MCP endpoint at `/mcp` (plus an unlockable setup page at `/mcp/setup` with `X-Robots-Tag: noindex, nofollow`) exposing:

- `check_citations` — parse, verify, and format-check citations (saved under isolated `owner_id = "mcp"` in SQLite by default).
- `get_audit_history` — list recent MCP audit runs from local SQLite.

When `MCP_AUTH_TOKEN` is unset, `/mcp` fails closed with `401 Unauthorized`. To enable it, set `MCP_AUTH_TOKEN` in `.env` or your container environment and pass `Authorization: Bearer <MCP_AUTH_TOKEN>`.

## Verification & Testing

```bash
npm run typecheck
npm test
node --check public/app.js
npm audit --audit-level=high
```

## License

MIT — see [LICENSE](LICENSE).
