# Citation Checker

Self-hostable academic citation checker (**Node.js 22**, **Hono**, **SQLite**). Verifies references against public scholarly indexes and live URLs, checks formatting for **APA, MLA, Chicago, IEEE, AMA, and Harvard**, and generates a ready-to-paste corrected reference list. No LLM API keys required.

Built with **Antigravity**.

## Download & Run

Requires **Node.js 22.13+** from [nodejs.org](https://nodejs.org/).

1. Download the ZIP from **Releases** (or **Code → Download ZIP**) and unzip it.
2. Run:
   - **Windows:** double-click `start.bat`
   - **macOS / Linux:** `./start.sh`
3. Open **http://localhost:3000** (opens automatically). Keep the terminal window open while using the app.

## CLI / Docker

```bash
# Node.js
npm install && npm start

# Docker
docker compose up --build
```

## Config (Optional)

Copy `.env.example` to `.env`:

- `PORT` (default `3000`)
- `DB_PATH` (default `./data/citations.db`)
- `CONTACT_EMAIL` — polite-pool email for scholarly API requests
- `OPENALEX_API_KEY` — higher OpenAlex quota
- `MCP_AUTH_TOKEN` — enables the private `/mcp` endpoint (disabled/`401` when unset)

## License

MIT — see [LICENSE](LICENSE).
