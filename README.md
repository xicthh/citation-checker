# Citation Checker

Self-hostable academic citation checker (**Node.js 22**, **Hono**, **SQLite**). Verifies references against public scholarly indexes and live URLs, checks formatting for **APA, MLA, Chicago, IEEE, AMA, and Harvard**, and generates a ready-to-paste corrected reference list. No LLM API keys required.

Built with **Antigravity**.

## Download & Run

Requires **Node.js 22.13+** from [nodejs.org](https://nodejs.org/).

1. Download the latest ZIP from [**Releases**](https://github.com/xicthh/citation-checker/releases) and unzip it.
2. Launch it (runs in the background with **no terminal window** and opens your browser automatically once ready):
   - **Windows:** double-click `start.vbs` *(stop anytime with `stop.bat`)*
   - **macOS / Linux:** run `./start.sh` *(stop anytime with `./stop.sh`)*

*(On first run, dependencies install automatically. Logs are saved to `data/server.log`.)*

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
