// npm start        → desktop app with live reload (tauri dev) on a free dev-server port
// npm run start:web → web version: the core (myfacetalk-web) + the Vite dev server, opened in the browser
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freePort } from "./ports.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const web = process.argv.includes("--web");
const run = (cmd, args, env = {}) => spawn(cmd, args, { cwd: root, stdio: "inherit", shell: true, env: { ...process.env, ...env } });

const vitePort = await freePort(1470);
const devUrl = `http://127.0.0.1:${vitePort}`;

if (!web) {
  // The dev-server address goes to tauri as a config file (no shell quoting of JSON).
  const config = path.join(root, "target", "dev-config.json");
  fs.mkdirSync(path.dirname(config), { recursive: true });
  fs.writeFileSync(config, JSON.stringify({ build: { devUrl, beforeDevCommand: `npx vite --host 127.0.0.1 --port ${vitePort} --strictPort` } }));
  console.log(`dev server ${devUrl}`);
  const child = run("npx", ["tauri", "dev", "--config", JSON.stringify(config)]);
  child.on("exit", (code) => process.exit(code ?? 0));
} else {
  const httpPort = await freePort(47580);
  const core = run("cargo", ["run", "-p", "phone-web", "--", "--http-port", String(httpPort), "--static", ".", "--allow-origin", devUrl]);
  const vite = run("npx", ["vite", "--host", "127.0.0.1", "--port", String(vitePort), "--strictPort", "--open"], { MYFACETALK_CORE: `http://127.0.0.1:${httpPort}` });
  const stop = () => {
    core.kill();
    vite.kill();
  };
  core.on("exit", stop);
  vite.on("exit", stop);
  process.on("SIGINT", stop);
}
