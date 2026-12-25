import seaBundle from "../dist/sea-assets.generated.json";
import type { EmbeddedAsset } from "./app";
import type { MigrationEntry } from "./lib/db";
import { startServer } from "./server";

interface GeneratedSeaAssets {
  assets: Record<string, { contentType: string; base64: string }>;
  migrations: MigrationEntry[];
}

const data = seaBundle as GeneratedSeaAssets;
const embeddedAssets = new Map<string, EmbeddedAsset>();

for (const [routePath, entry] of Object.entries(data.assets)) {
  embeddedAssets.set(routePath, {
    contentType: entry.contentType,
    body: Buffer.from(entry.base64, "base64"),
  });
}

startServer({
  embeddedAssets,
  migrations: data.migrations,
  isStandaloneExe: true,
});
