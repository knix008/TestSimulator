// Runs cargo's tests and puts each into the common table.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const manifest = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../src-tauri/Cargo.toml");

function cargo() {
  return new Promise((resolve, reject) => {
    const child = spawn("cargo", ["test", "--manifest-path", manifest, "--lib", "--color", "never"], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let log = "";
    child.stdout.on("data", (part) => (out += part));
    child.stderr.on("data", (part) => (log += part));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, out, log }));
  });
}

const words = (name) => {
  const parts = name.split("::").filter((part) => part !== "tests" && part !== "files");
  return `${parts.slice(0, -1).join(" ")}: ${parts.at(-1).replaceAll("_", " ")}`;
};

export default async function rust({ test, tests }) {
  const { code, out, log } = await cargo();
  await test("the program builds without warnings", () => {
    if (/^(warning|error)/m.test(log.replace(/^warning: .* generated \d+ warning.*$/gm, ""))) throw new Error(log.split("\n").filter((line) => /^(warning|error)|-->/.test(line)).join("\n"));
  });
  for (const [, name, state] of out.matchAll(/^test (\S+) \.\.\. (ok|FAILED|ignored)/gm)) {
    const failure = out.match(new RegExp(`---- ${name} stdout ----\\n([\\s\\S]*?)\\n\\n`))?.[1];
    tests.push({ name: words(name), ms: null, state: { ok: "pass", FAILED: "fail", ignored: "skip" }[state], error: state === "FAILED" ? failure : undefined, note: state === "ignored" ? "Reads whole disks for minutes; run it by hand (see ARCHITECTURE.md)." : undefined });
  }
  if (code !== 0 && !tests.some((one) => one.state === "fail")) throw new Error(log.slice(-3000));
}
