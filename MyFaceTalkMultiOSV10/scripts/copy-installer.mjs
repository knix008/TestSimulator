// Copies the installers `tauri build` made (target/release/bundle/...) into the project's root folder.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bundle = path.join(root, "target", "release", "bundle");
const out = root;
const wanted = /\.(exe|msi|dmg|deb|rpm|AppImage)$/;
let copied = 0;
function walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (wanted.test(entry.name)) {
      fs.copyFileSync(full, path.join(out, entry.name));
      console.log(`${entry.name} (${(fs.statSync(full).size / 1048576).toFixed(1)} MB) → project root`);
      copied += 1;
    }
  }
}
walk(bundle);
if (!copied) console.log("no installers found in target/release/bundle");
