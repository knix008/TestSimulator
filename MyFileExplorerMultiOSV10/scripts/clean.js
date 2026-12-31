// npm run clean      everything a build made: installers in the project root, bundles, programs,
//                    staged pages, generated schemas, test reports, Python caches
// npm run clean:all  also the compiler's cache (all of src-tauri/target) and node_modules
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isInstaller } from "./installers.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const all = process.argv.includes("--all");
const list = (dir) => (fs.existsSync(path.join(root, dir)) ? fs.readdirSync(path.join(root, dir), { withFileTypes: true }) : []);

/** The programs and libraries in a build folder, without the compiled parts kept beside them. */
const programs = (dir) => list(dir).filter((one) => one.isFile() && /^(lib)?myfileexplorer/i.test(one.name)).map((one) => `${dir}/${one.name}`);

const target = "src-tauri/target";
const built = all ? [target, "node_modules"] : [`${target}/release/bundle`, ...["release", "debug", "desktop-test/debug"].flatMap((dir) => programs(`${target}/${dir}`))];
const installers = list(".").filter((one) => one.isFile() && isInstaller(one.name)).map((one) => one.name);

let removed = 0;
for (const name of [...installers, "web-dist", "src-tauri/gen", "test-results", "scripts/__pycache__", ...built]) {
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
console.log(removed ? `${removed} removed.` : "Nothing to clean.");
if (all && removed) console.log("Run `npm install` before the next start or build.");
