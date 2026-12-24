import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.join(rootDir, "data");
const pidPath = path.join(dataDir, "server.pid");
const logPath = path.join(dataDir, "server.log");
const tsxCli = path.join(rootDir, "node_modules", "tsx", "dist", "cli.mjs");
const serverEntry = path.join(rootDir, "src", "server.ts");

function readPort() {
  const fromEnv = process.env.PORT?.trim();
  if (fromEnv) {
    const parsed = Number.parseInt(fromEnv, 10);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535) return parsed;
  }

  const envFile = path.join(rootDir, ".env");
  if (fs.existsSync(envFile)) {
    for (const rawLine of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const match = line.match(/^(?:export\s+)?PORT\s*=\s*["']?(\d{1,5})["']?$/);
      if (match) {
        const parsed = Number.parseInt(match[1], 10);
        if (parsed >= 1 && parsed <= 65535) return parsed;
      }
    }
  }

  return 3000;
}

async function isHealthy(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(1500),
    });
    return res.ok;
  } catch {
    return false;
  }
}

function openBrowser(url) {
  if (process.env.NO_OPEN === "1") return;
  try {
    if (process.platform === "win32") {
      spawn("cmd", ["/c", "start", "", url], {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      }).unref();
    } else if (process.platform === "darwin") {
      spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
    } else {
      spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
    }
  } catch {
    console.log(`Open ${url} in your browser.`);
  }
}

function printLogTail() {
  try {
    if (!fs.existsSync(logPath)) return;
    const text = fs.readFileSync(logPath, "utf8").trim();
    if (text) {
      console.error("\n--- data/server.log ---");
      console.error(text.slice(-2000));
      console.error("-----------------------");
    }
  } catch {
    // ignore log read errors
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const port = readPort();
const url = `http://localhost:${port}`;

if (await isHealthy(port)) {
  console.log(`Citation Checker is already running at ${url}`);
  openBrowser(url);
  process.exit(0);
}

if (!fs.existsSync(tsxCli)) {
  console.error("[ERROR] Dependencies are missing. Run 'npm install' and try again.");
  process.exit(1);
}

fs.mkdirSync(dataDir, { recursive: true });
const logFd = fs.openSync(logPath, "w");

let childExited = false;
let exitCode = null;

const child = spawn(process.execPath, [tsxCli, serverEntry], {
  cwd: rootDir,
  detached: true,
  windowsHide: true,
  stdio: ["ignore", logFd, logFd],
  env: {
    ...process.env,
    PID_FILE: pidPath,
    OPEN_BROWSER: "0",
  },
});

fs.closeSync(logFd);

child.once("exit", (code) => {
  childExited = true;
  exitCode = code;
});

child.unref();

const maxAttempts = 80; // 20s
for (let i = 0; i < maxAttempts; i++) {
  if (await isHealthy(port)) {
    console.log(`Citation Checker is running at ${url}`);
    openBrowser(url);
    process.exit(0);
  }
  if (childExited) {
    console.error(`[ERROR] Citation Checker exited before starting (code ${exitCode ?? "unknown"}).`);
    printLogTail();
    process.exit(1);
  }
  await sleep(250);
}

console.error(`[ERROR] Citation Checker did not respond on ${url} within 20 seconds.`);
printLogTail();
process.exit(1);
