// npm run clean      staged pages, generated schemas, test reports, Python caches
// npm run clean:all  also src-tauri/target (Rust builds) and node_modules
// Installers in the project root are finished work and stay.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const all = process.argv.includes("--all");
const targets = ["web-dist", "src-tauri/gen", "test-results", "scripts/__pycache__", ...(all ? ["src-tauri/target", "node_modules"] : [])];

let removed = 0;
for (const name of targets) {
  const file = path.join(root, name);
  if (!fs.existsSync(file)) continue;
  try {
    fs.rmSync(file, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    console.log(`removed  ${name}`);
    removed += 1;
  } catch (error) {
    // Most often the program is still running from src-tauri/target.
    console.error(`in use   ${name}: ${error.message}`);
    process.exitCode = 1;
  }
}
console.log(removed ? `${removed} of ${targets.length} places cleaned.` : "Nothing to clean.");
if (all && removed) console.log("Run `npm install` before the next start or build.");
