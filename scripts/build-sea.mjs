import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDir = path.join(rootDir, "dist");
const publicDir = path.join(rootDir, "public");
const migrationsDir = path.join(rootDir, "migrations");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

function run(cmd, args, label) {
  console.log(`> ${label}`);
  const result = spawnSync(cmd, args, {
    cwd: rootDir,
    stdio: "inherit",
    shell: process.platform === "win32" && cmd.endsWith(".cmd"),
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${label} failed with exit code ${result.status}`);
  }
}

function getOutputFilename() {
  if (process.platform === "win32") {
    return `citation-checker-windows-${process.arch}.exe`;
  }
  if (process.platform === "darwin") {
    return `citation-checker-macos-${process.arch}`;
  }
  return `citation-checker-linux-${process.arch}`;
}

fs.mkdirSync(distDir, { recursive: true });

// 1. Embed public/ assets and migrations/*.sql
const assets = {};
for (const file of fs.readdirSync(publicDir).sort((a, b) => a.localeCompare(b))) {
  const fullPath = path.join(publicDir, file);
  if (!fs.statSync(fullPath).isFile()) continue;
  const ext = path.extname(file).toLowerCase();
  assets[`/${file}`] = {
    contentType: MIME_TYPES[ext] ?? "application/octet-stream",
    base64: fs.readFileSync(fullPath).toString("base64"),
  };
}

const migrations = fs
  .readdirSync(migrationsDir)
  .filter((file) => file.endsWith(".sql"))
  .sort((a, b) => a.localeCompare(b))
  .map((file) => ({
    name: file,
    sql: fs.readFileSync(path.join(migrationsDir, file), "utf8"),
  }));

const generatedAssetsPath = path.join(distDir, "sea-assets.generated.json");
fs.writeFileSync(generatedAssetsPath, JSON.stringify({ assets, migrations }), "utf8");

// 2. Bundle to a single CommonJS file for Node SEA
const bundlePath = path.join(distDir, "sea-bundle.cjs");
console.log("> Bundling with esbuild");
await build({
  entryPoints: [path.join(rootDir, "src", "sea-entry.ts")],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  outfile: bundlePath,
  minify: false,
});

// 3. Build SEA preparation blob
const seaBlobPath = path.join(distDir, "sea-prep.blob");
const seaConfigPath = path.join(distDir, "sea-config.json");
fs.writeFileSync(
  seaConfigPath,
  JSON.stringify(
    {
      main: bundlePath,
      output: seaBlobPath,
      disableExperimentalSEAWarning: true,
      useSnapshot: false,
      useCodeCache: false,
    },
    null,
    2
  ),
  "utf8"
);

run(process.execPath, ["--experimental-sea-config", seaConfigPath], "Generating Node SEA blob");

// 4. Copy current Node binary and inject the blob with postject
const outputName = getOutputFilename();
const outputPath = path.join(distDir, outputName);
fs.copyFileSync(process.execPath, outputPath);

if (process.platform === "darwin") {
  run("codesign", ["--remove-signature", outputPath], "Removing existing macOS signature");
}

const postjectBin = path.join(
  rootDir,
  "node_modules",
  ".bin",
  process.platform === "win32" ? "postject.cmd" : "postject"
);
const postjectArgs = [
  outputPath,
  "NODE_SEA_BLOB",
  seaBlobPath,
  "--sentinel-fuse",
  "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2",
];
if (process.platform === "darwin") {
  postjectArgs.push("--macho-segment-name", "NODE_SEA");
}

run(postjectBin, postjectArgs, "Injecting SEA blob with postject");

if (process.platform === "darwin") {
  run("codesign", ["--sign", "-", outputPath], "Ad-hoc signing macOS binary");
} else if (process.platform !== "win32") {
  fs.chmodSync(outputPath, 0o755);
}

const sizeMb = (fs.statSync(outputPath).size / (1024 * 1024)).toFixed(1);
console.log(`\nBuilt standalone executable: ${path.relative(rootDir, outputPath)} (${sizeMb} MB)`);
