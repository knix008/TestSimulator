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

// npm run start:2  → a second copy next to the first for trying calls on one PC: built into target/instance-2
//                    (the first copy's running exe cannot be overwritten — "Access is denied"), with its own
//                    data folder, WebView2 profile and peer port 47555, titled "MyFaceTalk (2)".
const instanceArg = process.argv.find((a) => a.startsWith("--instance="));
const instance = instanceArg ? Number(instanceArg.slice("--instance=".length)) : 1;
if (!Number.isInteger(instance) || instance < 1 || instance > 9) {
  console.error("--instance must be 1 to 9");
  process.exit(1);
}

const vitePort = await freePort(1470);
const devUrl = `http://127.0.0.1:${vitePort}`;

if (!web) {
  // The dev-server address goes to tauri as a config file (no shell quoting of JSON).
  const targetDir = instance > 1 ? path.join(root, "target", `instance-${instance}`) : path.join(root, "target");
  const config = path.join(targetDir, "dev-config.json");
  fs.mkdirSync(path.dirname(config), { recursive: true });
  fs.writeFileSync(config, JSON.stringify({ build: { devUrl, beforeDevCommand: `npx vite --host 127.0.0.1 --port ${vitePort} --strictPort` } }));
  console.log(`dev server ${devUrl}${instance > 1 ? ` — instance ${instance} (peer port ${47554 + instance - 1})` : ""}`);
  const env = instance > 1 ? { CARGO_TARGET_DIR: targetDir, MYFACETALK_INSTANCE: String(instance) } : {};
  const child = run("npx", ["tauri", "dev", "--config", JSON.stringify(config)], env);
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
