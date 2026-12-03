// Builds the web version into release/web-<os>/:
//   myfacetalk-web[.exe]   the server (keeps the phone line open, serves the page on this computer)
//   web/                  the page
// `--run` starts it afterwards (npm run web).
import { execSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sh = (cmd) => execSync(cmd, { cwd: root, stdio: "inherit", shell: true });

sh("npx vite build");
sh("cargo build -p phone-web --release");
const exe = process.platform === "win32" ? "myfacetalk-web.exe" : "myfacetalk-web";
const out = path.join(root, "release", `web-${process.platform}`);
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
fs.copyFileSync(path.join(root, "target", "release", exe), path.join(out, exe));
fs.cpSync(path.join(root, "dist"), path.join(out, "web"), { recursive: true });
// Desktop-only windows (the web version shows both inside its page).
for (const page of ["incoming.html", "settings.html"]) fs.rmSync(path.join(out, "web", page), { force: true });
console.log(`web version in ${path.relative(root, out)}`);

if (process.argv.includes("--run")) {
  spawn(path.join(out, exe), process.argv.slice(process.argv.indexOf("--run") + 1), { cwd: out, stdio: "inherit" });
}
