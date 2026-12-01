import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import nextEnv from "@next/env";
import { startContentRequestWorker } from "./content-request-worker.mjs";

const surface = process.argv[2];
if (!["approval", "dashboard"].includes(surface)) throw new Error("Surface must be approval or dashboard.");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
nextEnv.loadEnvConfig(root);
const port = surface === "approval" ? "3001" : "3002";
const child = spawn(process.execPath, [path.join(root, "node_modules/next/dist/bin/next"), "start",
  "--hostname", "127.0.0.1", "--port", port, ...process.argv.slice(3)], {
  cwd: root, stdio: "inherit", windowsHide: true,
  env: { ...process.env, APP_SURFACE: surface, LOCAL_DB_PATH: process.env.LOCAL_DB_PATH || path.join(root, "data/phuckhanh.db") },
});
const stopWorker = surface === "dashboard" ? startContentRequestWorker({ origin: "http://127.0.0.1:" + port, key: process.env.JAVIS_SYNC_API_KEY }) : () => {};
child.on("exit", (code) => { stopWorker(); process.exitCode = code ?? 1; });
child.on("error", (error) => { stopWorker(); console.error(error.message); process.exitCode = 1; });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
