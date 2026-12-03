// npm test — every suite in order, live progress, then a summary table and the feature coverage check.
//   1 Build        page (vite), web core, desktop exe for the E2E run (target/e2e)
//   2 Rust         phone-core (MIP/1.0, store, two cores calling each other) and the desktop host
//   3 Unit         page modules: texts, icons, addresses, caller information
//   4 Web E2E      two web cores + headless Edge/Chrome with fake camera: calls, people, messages, settings
//   5 Desktop E2E  the real app (WebView2): tray, incoming window, two copies calling, window behaviour
// Every feature in test/features.mjs must be verified by at least one passing test.
// The report is saved to test/report/summary.json.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { desktopTests } from "./e2e-desktop.mjs";
import { webTests } from "./e2e-web.mjs";
import { FEATURES, rustFeatures } from "./features.mjs";
import { color, fmt, row, runTests } from "./harness.mjs";
import { unitTests } from "./unit.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const STAGES = ["Build", "Rust", "Unit", "Web E2E", "Desktop E2E"];
const stages = [];
const started = performance.now();

function sh(cmd, args, onLine) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: root, shell: true, env: { ...process.env, CARGO_TERM_COLOR: "never" } });
    let out = "";
    let pending = "";
    const feed = (d) => {
      out += d;
      if (!onLine) return;
      pending += d;
      const lines = pending.split(/\r?\n/);
      pending = lines.pop();
      for (const line of lines) onLine(line);
    };
    child.stdout.on("data", feed);
    child.stderr.on("data", feed);
    child.on("exit", (code) => {
      if (onLine && pending) onLine(pending);
      code === 0 ? resolve(out) : reject(Object.assign(new Error(firstError(out) || `${cmd} exited with ${code}`), { out }));
    });
  });
}

function firstError(out) {
  const lines = out.split(/\r?\n/).filter(Boolean);
  return lines.find((l) => /^error|panicked/.test(l.trim())) ?? lines.at(-1);
}

async function stage(name, fn) {
  const n = STAGES.indexOf(name) + 1;
  console.log(`\n${color.bold(color.cyan(`▶ Stage ${n}/${STAGES.length}: ${name}`))}`);
  const t0 = performance.now();
  let results = [];
  let skipped = null;
  try {
    const out = await fn();
    if (out?.skipped) {
      skipped = out.skipped;
      console.log(`  ${color.gray(`○ SKIP  ${skipped}`)}`);
    } else results = out;
  } catch (error) {
    results = [{ suite: name, name: `${name} could not run`, ok: false, ms: 0, reason: String(error.message).split("\n")[0], features: [] }];
    console.log(row(1, 1, false, results[0].name, 0));
    console.log(`         ${color.red(`↳ ${results[0].reason}`)}`);
  }
  const ms = performance.now() - t0;
  const failed = results.filter((r) => !r.ok).length;
  console.log(color.gray(`  ${results.length - failed}/${results.length} passed in ${fmt(ms)}`));
  stages.push({ name, results, skipped, ms });
}

// ---- stages ----------------------------------------------------------------------------------------

await stage("Build", () =>
  runTests(
    "build",
    [
      ["page (vite build)", () => sh("npx", ["vite", "build"])],
      ["web core (cargo build -p phone-web)", () => sh("cargo", ["build", "-p", "phone-web"])],
      ["Rust tests (cargo test --no-run)", () => sh("cargo", ["test", "-p", "phone-core", "-p", "myfacetalk", "--no-run"])],
      ...(process.platform === "win32" && !process.env.MYFACETALK_E2E_EXE
        ? [["desktop exe for E2E (target/e2e)", () => sh("cargo", ["build", "-p", "myfacetalk", "--features", "tauri/custom-protocol", "--target-dir", "target/e2e"])]]
        : []),
    ],
    { stopOnFail: true },
  ),
);

await stage("Rust", async () => {
  // One test at a time, streamed: each result row appears as it finishes, with its own time.
  const results = [];
  let total = 0;
  let index = 0;
  let last = performance.now();
  const failures = new Map();
  let current = null;
  const onLine = (line) => {
    const count = /^running (\d+) tests?$/.exec(line.trim());
    if (count) {
      total += Number(count[1]);
      last = performance.now();
      return;
    }
    const m = /^test (\S+) \.\.\. (ok|FAILED|ignored)/.exec(line);
    if (m) {
      const now = performance.now();
      const ok = m[2] !== "FAILED";
      index += 1;
      const name = m[1].replace(/::/g, " › ").replace(/_/g, " ");
      results.push({ suite: "rust", name, raw: m[1], ok, ms: now - last, features: rustFeatures(m[1]) });
      console.log(row(index, Math.max(total, index), ok, name, now - last));
      last = now;
      return;
    }
    const block = /^---- (\S+) stdout ----$/.exec(line);
    if (block) current = block[1];
    else if (current && /panicked|assert|left:|right:/.test(line) && !failures.has(current)) failures.set(current, line.trim());
  };
  try {
    await sh("cargo", ["test", "-p", "phone-core", "-p", "myfacetalk", "--", "--test-threads=1"], onLine);
  } catch (error) {
    if (!results.length) throw error;
  }
  for (const r of results) if (!r.ok) r.reason = failures.get(r.raw) ?? "failed";
  for (const r of results.filter((x) => !x.ok)) console.log(`  ${color.red(`↳ ${r.name}: ${r.reason}`)}`);
  if (!results.length) throw new Error("no Rust test output");
  return results;
});

await stage("Unit", () => runTests("unit", unitTests));
await stage("Web E2E", async () => {
  const out = await webTests();
  return out.skipped ? out : out.results;
});
await stage("Desktop E2E", async () => {
  const out = await desktopTests();
  return out.skipped ? out : out.results;
});

// ---- summary ---------------------------------------------------------------------------------------
const pad = (text, width) => String(text).padEnd(width);
const lpad = (text, width) => String(text).padStart(width);
console.log(`\n${color.bold("Summary")}`);
console.log(color.gray(`  ${pad("Stage", 14)}${lpad("Tests", 7)}${lpad("Passed", 8)}${lpad("Failed", 8)}${lpad("Time", 10)}  Status`));
let passed = 0;
let failed = 0;
for (const s of stages) {
  const p = s.results.filter((r) => r.ok).length;
  const f = s.results.length - p;
  passed += p;
  failed += f;
  const status = s.skipped ? color.gray(`SKIP  ${s.skipped}`) : f ? color.red("FAIL") : color.green("PASS");
  const line = `  ${pad(s.name, 14)}${lpad(s.results.length, 7)}${lpad(p, 8)}${lpad(f, 8)}${lpad(fmt(s.ms), 10)}  `;
  console.log((f ? color.red : s.skipped ? color.gray : (x) => x)(line) + status);
}

// Feature coverage: every feature needs a passing test.
const covered = new Map(Object.keys(FEATURES).map((f) => [f, 0]));
const unknown = new Set();
for (const s of stages) {
  for (const r of s.results) {
    for (const f of r.features ?? []) {
      if (!covered.has(f)) unknown.add(f);
      else if (r.ok) covered.set(f, covered.get(f) + 1);
    }
  }
}
const missing = [...covered].filter(([, n]) => n === 0).map(([f]) => f);
const featureOk = !missing.length && !unknown.size;
console.log(color.gray(`  ${"-".repeat(57)}`));
const total = passed + failed;
console.log(`  ${pad("Total", 14)}${lpad(total, 7)}${lpad(passed, 8)}${lpad(failed, 8)}${lpad(fmt(performance.now() - started), 10)}  ${failed ? color.red("FAIL") : color.green("PASS")}`);
console.log(
  `  ${pad("Features", 14)}${lpad(covered.size, 7)}${lpad(covered.size - missing.length, 8)}${lpad(missing.length, 8)}${lpad("", 10)}  ${featureOk ? color.green("PASS") : color.red("FAIL")}  ${color.gray("(features verified by passing tests)")}`,
);

const failures = stages.flatMap((s) => s.results.filter((r) => !r.ok).map((r) => ({ stage: s.name, ...r })));
if (failures.length) {
  console.log(`\n${color.red(color.bold("Failures"))}`);
  for (const f of failures) console.log(`  ${color.red("✘")} ${f.stage} › ${f.name}\n    ${f.reason ?? ""}`);
}
if (missing.length) {
  console.log(`\n${color.red(color.bold("Features without a passing test"))}`);
  for (const f of missing) console.log(`  ${color.red("✘")} ${pad(f, 24)} ${FEATURES[f]}`);
}
if (unknown.size) console.log(`\n${color.red("Tests name unknown features:")} ${[...unknown].join(", ")}`);

fs.mkdirSync(path.join(root, "test", "report"), { recursive: true });
fs.writeFileSync(
  path.join(root, "test", "report", "summary.json"),
  JSON.stringify({ at: new Date().toISOString(), passed, failed, features: Object.fromEntries(covered), missing, stages }, null, 2),
);
console.log(color.gray(`\nreport: test/report/summary.json, screenshots in test/report/`));
process.exit(failed || !featureOk ? 1 : 0);
