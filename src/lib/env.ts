import fs from "node:fs";

export interface ServerConfig {
  port: number;
  host?: string;
  dbPath: string;
  contactEmail?: string;
  openAlexApiKey?: string;
  mcpAuthToken?: string;
}

export function loadDotEnv(filePath = ".env"): void {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const withoutExport = trimmed.startsWith("export ") ? trimmed.slice(7).trim() : trimmed;
    const eqIdx = withoutExport.indexOf("=");
    if (eqIdx <= 0) continue;

    const key = withoutExport.slice(0, eqIdx).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    if (process.env[key] !== undefined) continue;

    let value = withoutExport.slice(eqIdx + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

export function readServerConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const rawPort = env.PORT?.trim();
  let port = 3000;
  if (rawPort) {
    const parsed = Number.parseInt(rawPort, 10);
    if (!Number.isInteger(parsed) || String(parsed) !== rawPort || parsed < 1 || parsed > 65535) {
      throw new Error(`Invalid PORT value: "${rawPort}". Expected an integer between 1 and 65535.`);
    }
    port = parsed;
  }

  return {
    port,
    host: env.HOST?.trim() || undefined,
    dbPath: env.DB_PATH?.trim() || "./data/citations.db",
    contactEmail: env.CONTACT_EMAIL?.trim() || undefined,
    openAlexApiKey: env.OPENALEX_API_KEY?.trim() || undefined,
    mcpAuthToken: env.MCP_AUTH_TOKEN?.trim() || undefined,
  };
}
