# Citation Checker

Self-hostable academic citation checker (**Node.js 22**, **Hono**, **SQLite**). Verifies references against public scholarly indexes and live URLs, checks formatting for **APA, MLA, Chicago, IEEE, AMA, and Harvard**, and generates a ready-to-paste corrected reference list. No LLM API keys required.

Built with **Antigravity**.

## Download & Run (No Install)

1. Download the executable for your OS from [**Releases**](https://github.com/xicthh/citation-checker/releases):
   - **Windows:** `citation-checker-windows-x64.exe`
   - **macOS:** `citation-checker-macos-arm64`
   - **Linux:** `citation-checker-linux-x64`
2. Double-click it (no Node.js install needed). Your browser opens automatically at **http://localhost:3000**.
3. Click **Quit App** in the top-right corner (or close the window) when done.

*(Data is saved locally in `./data/citations.db` next to the executable.)*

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
