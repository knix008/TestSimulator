// Builds mysysmon-web: one small program that serves the pages and reads this computer.
// The pages are staged first, because the server carries them inside its own executable.
// The result is copied to the project root.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stage } from "./stage-web.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
stage();
const cargo = spawnSync("cargo", ["build", "--release", "-p", "sysmon-web", "--manifest-path", path.join(root, "src-tauri", "Cargo.toml")], {
  cwd: root,
  stdio: "inherit",
  shell: process.platform === "win32",
});
if (cargo.status !== 0) process.exit(cargo.status ?? 1);
const name = process.platform === "win32" ? "mysysmon-web.exe" : "mysysmon-web";
const built = path.join(root, "src-tauri", "target", "release", name);
fs.copyFileSync(built, path.join(root, name));
console.log(`${name}: ${fs.statSync(built).size.toLocaleString("en-US")} bytes, copied to the project root`);
