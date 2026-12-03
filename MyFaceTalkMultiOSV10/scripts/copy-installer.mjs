// Copies the installers `tauri build` made (target/release/bundle/...) into release/.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bundle = path.join(root, "target", "release", "bundle");
const out = path.join(root, "release");
fs.mkdirSync(out, { recursive: true });
const wanted = /\.(exe|msi|dmg|deb|rpm|AppImage)$/;
let copied = 0;
function walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (wanted.test(entry.name)) {
      fs.copyFileSync(full, path.join(out, entry.name));
      console.log(`release/${entry.name}`);
      copied += 1;
    }
  }
}
walk(bundle);
if (!copied) console.log("no installers found in target/release/bundle");
