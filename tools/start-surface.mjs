import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const surface = process.argv[2];
if (!["approval", "dashboard"].includes(surface)) throw new Error("Surface must be approval or dashboard.");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const child = spawn(process.execPath, [path.join(root, "node_modules/next/dist/bin/next"), "start",
  "--hostname", "127.0.0.1", "--port", surface === "approval" ? "3001" : "3002", ...process.argv.slice(3)], {
  cwd: root, stdio: "inherit", windowsHide: true,
  env: { ...process.env, APP_SURFACE: surface, LOCAL_DB_PATH: process.env.LOCAL_DB_PATH || path.join(root, "data/phuckhanh.db") },
});
child.on("exit", (code) => { process.exitCode = code ?? 1; });
child.on("error", (error) => { console.error(error.message); process.exitCode = 1; });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
