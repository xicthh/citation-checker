# Citation Checker

Self-hostable academic citation checker (**Node.js 22**, **Hono**, **SQLite**). Verifies references against public scholarly indexes and live URLs, checks formatting for **APA, MLA, Chicago, IEEE, AMA, and Harvard**, and generates a ready-to-paste corrected reference list. No LLM API keys required.

Built with **Antigravity**.

## Download & Run (No Install)

1. Download the ZIP for your OS from [**Releases**](https://github.com/xicthh/citation-checker/releases):
   - **Windows:** `citation-checker-windows-x64.zip`
   - **macOS:** `citation-checker-macos-arm64.zip`
   - **Linux:** `citation-checker-linux-x64.zip`
2. Unzip it (contains only the executable and a `data/` folder).
3. Double-click the executable — no Node.js install needed. Your browser opens automatically at **http://localhost:3000**.
4. Click **Quit App** in the top-right corner (or close the window) when done.

*(Note: because the executable is unsigned, Windows SmartScreen or macOS Gatekeeper may show a one-time warning.)*

## CLI / Docker

```bash
# Node.js 22.13+
npm install && npm start

# Build standalone executable locally
npm run build:exe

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
