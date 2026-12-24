import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pidPath = path.join(rootDir, "data", "server.pid");

function readPid() {
  if (!fs.existsSync(pidPath)) return null;
  const raw = fs.readFileSync(pidPath, "utf8").trim();
  const pid = Number.parseInt(raw, 10);
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

function stopPid(pid) {
  if (process.platform === "win32") {
    const res = spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
    });
    return res.status === 0;
  }

  try {
    process.kill(pid, "SIGTERM");
    return true;
  } catch (err) {
    if (err && err.code === "ESRCH") return false;
    throw err;
  }
}

const pid = readPid();
let stopped = false;

if (pid !== null) {
  stopped = stopPid(pid);
  try {
    fs.unlinkSync(pidPath);
  } catch {
    // ignore missing file
  }
}

if (stopped) {
  console.log("Citation Checker stopped.");
} else {
  console.log("Citation Checker is not running.");
}
