// node scripts/build.js nsis|deb,appimage|dmg: builds the installer for this system and
// leaves exactly one, the newest, in the project root.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bundles = process.argv[2];
const cli = path.join(root, "node_modules", "@tauri-apps", "cli", "tauri.js");
const began = Date.now();
const build = spawnSync(process.execPath, [cli, "build", "--bundles", bundles], { cwd: root, stdio: "inherit" });
if (build.status !== 0) process.exit(build.status ?? 1);

const target = process.env.CARGO_TARGET_DIR ? path.resolve(root, process.env.CARGO_TARGET_DIR) : path.join(root, "src-tauri", "target");
const isInstaller = (name) => /^MyFileExplorer_.*\.(exe|dmg|deb|AppImage)$/.test(name);
const made = bundles
  .split(",")
  .flatMap((kind) => fs.readdirSync(path.join(target, "release", "bundle", kind)).map((name) => path.join(target, "release", "bundle", kind, name)))
  .filter((file) => isInstaller(path.basename(file)) && fs.statSync(file).mtimeMs >= began - 2000);
if (!made.length) throw new Error("The build left no installer");
for (const name of fs.readdirSync(root)) if (isInstaller(name)) fs.rmSync(path.join(root, name));
for (const file of made) {
  fs.copyFileSync(file, path.join(root, path.basename(file)));
  console.log(path.join(root, path.basename(file)));
}
