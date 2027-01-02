// npm run test:debugger: debugs a sample in the real desktop app, through the DevTools protocol, in
// a data folder of its own. Screenshots go to test-results/debugger/.
//   --exe <path>   the exe to test (default: the debug build of npm run build:e2e)
//   --home <path>  a data folder to use and keep: with the compiler, LVGL and what was built in it, a
//                  second run takes seconds. Without it the app's installed ones are copied (never
//                  used in place), and what is missing is downloaded by the app under test.
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { connect, waitForTarget } from "../scripts/cdp.mjs";
import { freePort } from "../scripts/free-port.mjs";
import { PROGRAM_ICON, PROGRAM_ICON_FILE } from "../src/lvgl/programIcon.js";
import { createReporter } from "./reporter.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const argument = (name) => {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] : null;
};
// --part settings | debugging: one of the two, which can run at the same time in homes of their own.
const part = argument("--part");
const windows = process.platform === "win32";
const exe = argument("--exe") ?? path.join(root, "src-tauri", "target", "e2e", "debug", windows ? "MyLVGLStudio.exe" : "MyLVGLStudio");
const shots = path.join(root, "test-results", "debugger", part ?? "");
fs.rmSync(shots, { recursive: true, force: true });
fs.mkdirSync(shots, { recursive: true });
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "mls-debugger-"));
const home = path.resolve(argument("--home") ?? path.join(temporary, "home"));
fs.mkdirSync(home, { recursive: true });
if (windows) {
  const copy = (from, name) => {
    if (fs.existsSync(from) && !fs.existsSync(path.join(home, name))) fs.cpSync(from, path.join(home, name), { recursive: true });
  };
  copy(path.join(process.env.LOCALAPPDATA, "MyLVGLStudio", "toolchain"), "toolchain");
  copy(path.join(process.env.APPDATA, "MyLVGLStudio", "lvgl"), "lvgl");
}
fs.writeFileSync(path.join(home, "settings.json"), JSON.stringify({ language: argument("--language") ?? "en", general: { askTutorial: false, autoInstallTools: false } }));
// A copy of the sample: the test saves and edits it.
const project = path.join(temporary, "Motor Control 모터");
// Copied first and named then: Node's recursive copy garbles a name that is not ASCII.
fs.cpSync(path.join(root, "samples", "MotorControl"), path.join(temporary, "project"), { recursive: true });
fs.renameSync(path.join(temporary, "project"), project);
const source = fs.readFileSync(path.join(project, "src", "app", "app.c"), "utf8").split(/\r?\n/);
const line = (text) => source.findIndex((item) => item.includes(text)) + 1;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const port = await freePort(part === "settings" ? 9490 : 9460);
const app = spawn(exe, [path.join(project, "MotorControl.mylvgl")], {
  stdio: "ignore",
  env: { ...process.env, MLS_SETTINGS_DIR: home, MLS_INLINE_DIALOGS: "1", WEBVIEW2_USER_DATA_FOLDER: path.join(temporary, "webview"), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
});
const page = await connect(await waitForTarget(port, (item) => /index\.html|tauri\.localhost/.test(item.url), 40000));
await page.send("Page.enable");
await page.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
await page.until("window.__mls && window.__mls.engine && window.__mls.canvas", 20000);

const { category, test, summary } = createReporter({
  title: `My LVGL Studio debugger tests: ${path.relative(root, exe)}`,
  reportFile: path.join(root, "test-results", `debugger-report${part ? `-${part}` : ""}.json`),
  onFailure: async (number) => {
    try {
      fs.writeFileSync(path.join(shots, `failed-${number}.png`), await page.screenshot());
    } catch { /* the window is gone */ }
  },
});
/** With --pictures (and --language ko): the editor's window as a picture of the guides in doc/images. */
const picture = async (name) => {
  if (!process.argv.includes("--pictures")) return;
  const clip = await js("(() => { const r = document.querySelector('.editor-window').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height, scale: 1 }; })()");
  fs.writeFileSync(path.join(root, "doc", "images", `${name}.png`), Buffer.from((await page.send("Page.captureScreenshot", { format: "png", clip })).data, "base64"));
};
const js = (expression) => page.evaluate(expression);
const shot = async (name) => fs.writeFileSync(path.join(shots, `${name}.png`), await page.screenshot());
const state = () => js("(() => { const s = window.__mls.debug().state; return s && { status: s.status, reason: s.reason, location: s.location, frames: s.frames, frame: s.frame, locals: s.locals.map(({ name, value, error }) => ({ name, value, error })), watches: s.watches.map(({ name, value, error }) => ({ name, value, error })), registers: s.registers.length, points: s.points, notice: s.notice }; })()");
const text = (selector) => js(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? null`);
const at = async (selector) => {
  const point = await js(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: "nearest" }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  assert.ok(point, `no element ${selector}`);
  return point;
};
const mouse = (type, { x, y }, extra = {}) => page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, ...extra });
const clickAt = async (point, extra) => {
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point, buttons: 0 });
  await mouse("mousePressed", point, extra);
  await mouse("mouseReleased", point, extra);
  await sleep(80);
};
const click = async (selector, extra) => clickAt(await at(selector), extra);
const CODES = { F5: 116, F9: 120, F10: 121, F11: 122, Enter: 13 };
const [CTRL, SHIFT] = [2, 8];
const key = async (name, modifiers = 0) => {
  // Enter carries its character: without it a form is not sent.
  for (const type of [name === "Enter" ? "keyDown" : "rawKeyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, ...(name === "Enter" && type === "keyDown" ? { text: "\r" } : {}), key: name, code: name, modifiers, windowsVirtualKeyCode: CODES[name] });
  await sleep(30);
};
const type = async (selector, value) => {
  await click(selector);
  await js("document.activeElement.select()");
  await page.send("Input.insertText", { text: value });
  await key("Enter");
};
/** A stop that came after `action`, with its values read. */
const stop = async (action, kind, ms = 15000) => {
  await js("window.__last = window.__mls.debug().session()?.before ?? null; void 0");
  await action();
  try {
    await page.until(`(() => { const d = window.__mls.debug(); return d.state?.status === "stopped" && d.session().before !== window.__last && d.state.reason?.kind === ${JSON.stringify(kind)} && d.session().status === "stopped"; })()`, ms);
  } catch {
    assert.fail(`no stop (${kind}): ${JSON.stringify(await state())?.slice(0, 900)}; ${await js("Array.from(document.querySelectorAll('[data-editor-output] .log-line')).slice(-8).map((e) => e.textContent).join(' | ')")}`);
  }
  await sleep(200);
  return state();
};
/** Puts the cursor at the start of a line (1-based), in view: lines out of view are not in the page. */
const goTo = async (number) => {
  await js(`document.querySelector("[data-editor-pane]").mlsEditor.select(${number > 1 ? source.slice(0, number - 1).join("\n").length + 1 : 0})`);
  await sleep(150);
};
/** The middle of the breakpoint margin beside a line of the editor. */
const margin = (number) => js(`(() => {
  const pane = document.querySelector("[data-editor-pane]");
  const numbers = Array.from(pane.querySelectorAll(".cm-lineNumbers .cm-gutterElement")).find((e) => e.textContent === "${number}" && e.getBoundingClientRect().height > 0);
  const r = numbers.getBoundingClientRect(); const g = pane.querySelector(".cm-debug-gutter").getBoundingClientRect();
  return { x: g.left + g.width / 2, y: r.top + r.height / 2 };
})()`);
const execLine = () => js(`(() => { const e = document.querySelector(".cm-exec-line"); return e && { text: e.textContent.trim(), caller: e.classList.contains("cm-exec-caller") }; })()`);

/** The pixels of the 48 px picture of an icon file, which are in a program built with it as they are. */
const iconPixels = (icon) => {
  const at = Array.from({ length: icon.readUInt16LE(4) }, (_, i) => 6 + i * 16).find((entry) => icon[entry] === 48);
  return icon.subarray(icon.readUInt32LE(at + 12), icon.readUInt32LE(at + 12) + icon.readUInt32LE(at + 8));
};
const programHas = (icon) => fs.readFileSync(path.join(home, "native", "9.6.0", "build-debug", "app.exe")).includes(iconPixels(icon));
const defaultIcon = Buffer.from(PROGRAM_ICON, "base64");
const debuggerRow = () => js(`(() => { const row = document.querySelector('[data-again-row=gdb]'); const again = row?.querySelector('[data-again]'); const remove = row?.querySelector('[data-remove]'); return row && { words: row.textContent, again: again.textContent.trim(), busy: again.disabled, remove: !remove.disabled }; })()`);
/** Presses a button of the debugger's row, agrees, and waits for a download to end and the settings to show it. */
const inSettings = async (button, there) => {
  await click(`[data-again-row=gdb] [${button}]`);
  await page.until("document.querySelector('[data-dialog=confirm]')", 2000);
  await shot(`0-ask-${button.replace(/\W+/g, "-")}-${there ? "get" : "gone"}`);
  await click("[data-command=confirm-yes]");
  await sleep(300);
  // A download closes the settings and shows its progress, which goes away at the end.
  await page.until("!document.querySelector('#tools-progress, [data-tools-progress], [data-dialog=confirm]')", 180000);
  await openDownloads();
  await page.until(`(() => { const remove = document.querySelector('[data-again-row=gdb] [data-remove]'); const again = document.querySelector('[data-again-row=gdb] [data-again]'); return again && !again.disabled && remove.disabled === ${!there}; })()`, 120000);
};
const openDownloads = async () => {
  if (!(await js("!!document.querySelector('[data-dialog=preferences]')"))) await click('[data-command="preferences"]');
  await page.until("document.querySelector('[data-pref-tab=downloads]')", 3000);
  await click("[data-pref-tab=downloads]");
  await page.until("document.querySelector('[data-again-row=gdb]')", 8000);
};
const debuggerFile = path.join(home, "toolchain", "gdb", "bin", "gdb.exe");

try {
  if (windows && part !== "debugging") {
    category("The debugger in the settings");
    await test("It is installed from the Downloads page", async () => {
      await openDownloads();
      if ((await debuggerRow()).remove) await inSettings("data-remove", false);
      assert.match((await debuggerRow()).again, /^(Download|받기)$/);
      assert.match((await debuggerRow()).words, /not installed|설치되어 있지 않습니다/i);
      assert.equal(fs.existsSync(debuggerFile), false);
      await inSettings("data-again", true);
      assert.ok(fs.existsSync(debuggerFile));
      await shot("0-settings-installed");
    });
    await test("It is installed again over itself, and what was broken works", async () => {
      fs.writeFileSync(debuggerFile, "broken");
      assert.match((await debuggerRow()).again, /^(Reinstall|다시 설치)$/);
      await inSettings("data-again", true);
      assert.ok(fs.statSync(debuggerFile).size > 1000000);
    });
    await test("It is deleted; the compiler stays", async () => {
      await inSettings("data-remove", false);
      assert.equal(fs.existsSync(path.join(home, "toolchain", "gdb")), false);
      assert.ok(fs.existsSync(path.join(home, "toolchain", "mingw64", "bin", "gcc.exe")));
      await shot("0-settings-deleted");
    });
    await test("The buttons of the page are in line", async () => {
      const edges = await js("Array.from(document.querySelectorAll('[data-dialog=preferences] .pref-package')).map((row) => { const b = Array.from(row.querySelectorAll('button')).at(-1).getBoundingClientRect(); return Math.round(b.right); })");
      assert.equal(new Set(edges).size, 1, edges.join());
    });
    await click('[data-command="preferences-close"]');
  }

  if (part !== "settings") {
  category("Breakpoints in the editor");
  await test("The editor opens with a breakpoint margin, and a press there sets one", async () => {
    await js("window.__mls.command('codeEditor')");
    await page.until(`document.querySelector('[data-editor-pane="src/app/app.c"] .cm-content') && document.querySelector("[data-editor-pane]").mlsEditor.text().includes("app_init") && document.querySelector("[data-editor-status]")?.dataset.editorStatus !== "nodir"`, 10000);
    await sleep(500);
    await goTo(line("motor_step(&motor"));
    await clickAt(await margin(line("motor_step(&motor")));
    assert.deepEqual(await js("window.__mls.debug().points.map((p) => p.file + ':' + p.line)"), [`src/app/app.c:${line("motor_step(&motor")}`]);
    assert.equal(await js("document.querySelectorAll('.cm-debug-mark.point-on').length"), 1);
  });
  await test("It moves with its line when lines are added above, and back with undo", async () => {
    await goTo(1);
    await page.send("Input.insertText", { text: "\n\n" });
    await page.until(`window.__mls.debug().points[0].line === ${line("motor_step(&motor") + 2}`, 2000);
    await click('[data-editor-command="undo"]');
    await page.until(`window.__mls.debug().points[0].line === ${line("motor_step(&motor")}`, 2000);
  });
  await test("F9 sets and removes one at the cursor; the list shows them", async () => {
    await goTo(1);
    await key("F9");
    await click('[data-editor-bottom="points"]');
    assert.equal(await js("document.querySelectorAll('[data-debug-point]').length"), 2);
    await goTo(1);
    await key("F9");
    assert.equal(await js("document.querySelectorAll('[data-debug-point]').length"), 1);
  });
  await test("There is no debug toolbar while nothing is debugged", async () => {
    assert.equal(await js("!!document.querySelector('[data-debug-toolbar]')"), false);
    await shot("1-breakpoint");
  });

  category("Debugging");
  await test("F5 gets the debugger if it is missing, builds, and stops at the breakpoint", async () => {
    assert.equal(await js("window.__mls.debug().points.length"), 1, "needs the breakpoint of the steps before");
    const started = await stop(() => key("F5"), "breakpoint", 90000);
    assert.deepEqual(started.location, { file: "src/app/app.c", line: line("motor_step(&motor") });
    assert.equal(started.frames[0].func, "tick");
    assert.ok(started.frames.some((frame) => frame.func === "main" && frame.file === "src/main.c"), JSON.stringify(started.frames));
    assert.equal((await execLine()).text, source[line("motor_step(&motor") - 1].trim());
    assert.ok(await js("!!document.querySelector('[data-debug-toolbar]')"));
    assert.equal(await js("document.querySelector('[data-editor-pane]').mlsEditor.readOnly()"), true);
    await shot("2-stopped");
  });
  await test("The state stands right of its icon, in line with the toolbar's buttons", async () => {
    const place = await js(`(() => { const box = (e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, middle: r.top + r.height / 2 }; }; const bar = document.querySelector("[data-debug-toolbar]"); const state = bar.querySelector("[data-debug-reason]"); return { icon: box(state.querySelector("svg")), words: box(state.querySelector("span")), button: box(bar.querySelector("button")) }; })()`);
    assert.ok(place.words.left >= place.icon.right, JSON.stringify(place));
    for (const name of ["icon", "words"]) assert.ok(Math.abs(place[name].middle - place.button.middle) <= 1, `${name}: ${JSON.stringify(place)}`);
  });
  if (windows) {
    await test("The program has the default icon, as no other is in the project", () => {
      assert.ok(programHas(defaultIcon));
    });
  }
  await test("The variables are listed with their values", async () => {
    const { locals } = await state();
    assert.deepEqual(locals.map((item) => item.name).sort(), ["running", "target", "user"]);
    assert.match(await text('[data-debug-panel=locals] [data-debug-value="target"]'), /^target\d+/);
  });
  await test("F11 goes into the function in its own file, Shift+F11 comes out of it", async () => {
    let now = await stop(() => key("F11"), "step");
    assert.equal(now.location.file, "src/app/motor.c");
    assert.equal(now.frames[0].func, "motor_step");
    await shot("3-step-into");
    await click("[data-editor-bottom=stack]");
    await picture("editor-debug");
    now = await stop(() => key("F11", SHIFT), "step");
    assert.equal(now.frames[0].func, "tick");
  });
  await test("The keys work with the focus on nothing", async () => {
    await js("document.activeElement.blur()");
    await stop(() => key("F10"), "step");
    await stop(() => key("F5"), "breakpoint");
  });
  await test("F10 goes to the next line, F5 to the breakpoint again", async () => {
    const now = await stop(() => key("F10"), "step");
    assert.equal(now.location.line, line("vm_motor_set_speed"));
    await stop(() => key("F5"), "breakpoint");
  });
  await test("Ctrl+F10 runs to the cursor", async () => {
    await goTo(line("vm_motor_set_load"));
    const now = await stop(() => key("F10", CTRL), "cursor");
    assert.equal(now.location.line, line("vm_motor_set_load"));
  });
  await test("The next statement moves back without running anything", async () => {
    await goTo(line("int32_t target"));
    await key("F10", CTRL | SHIFT);
    await page.until(`window.__mls.debug().state.location?.line === ${line("int32_t target")}`, 3000);
  });
  await test("A watch is added; a structure in it opens; what changed is marked", async () => {
    await click("[data-debug-tab=watch]");
    await type("[data-debug-watch]", "motor");
    await page.until("window.__mls.debug().state.watches[0]?.count > 0", 3000);
    await click('[data-debug-panel=watch] [data-debug-value="motor"] .debug-twist');
    await page.until("document.querySelector('[data-debug-panel=watch] [data-debug-value=speed]')", 3000);
    await shot("4-watch");
  });
  await test("A value is changed by a double-click on it", async () => {
    const point = await at('[data-debug-panel=watch] [data-debug-value="speed"] .debug-value');
    await clickAt(point);
    await clickAt(point, { clickCount: 2 });
    await page.until("document.querySelector('[data-debug-edit=speed]')", 2000);
    await page.send("Input.insertText", { text: "1234" });
    await key("Enter");
    await page.until("document.querySelector('[data-debug-panel=watch] [data-debug-value=speed] .debug-value')?.textContent === '1234'", 3000);
  });
  await test("A tip shows the value under the mouse", async () => {
    await js(`(() => { const s = document.querySelector("[data-editor-pane]"); return s.mlsEditor.caretLine(); })()`);
    const point = await js(`(() => {
      const row = Array.from(document.querySelectorAll(".cm-line")).find((e) => e.textContent.includes("vm_motor_set_speed(motor.speed)"));
      const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT); let node; let last;
      while ((node = walker.nextNode())) if (node.textContent.includes("speed")) last = node;
      const range = document.createRange(); const from = last.textContent.lastIndexOf("speed"); range.setStart(last, from); range.setEnd(last, from + 5);
      const r = range.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x - 60, y: point.y + 40, buttons: 0 });
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point, buttons: 0 });
    await page.until("document.querySelector('[data-value-tip]')", 4000);
    assert.match(await text("[data-value-tip]"), /^motor\.speed = 1234/);
    await shot("5-tip");
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 20, y: 20, buttons: 0 });
  });
  await test("Registers, memory and machine code are shown", async () => {
    await click("[data-debug-tab=registers]");
    await page.until("document.querySelectorAll('[data-debug-register]').length > 15", 4000);
    await shot("6-registers");
    await picture("editor-registers");
    await click("[data-debug-tab=memory]");
    await type("[data-debug-address]", "&motor");
    await page.until("document.querySelectorAll('.debug-memory').length === 16", 4000);
    await shot("7-memory");
    await click("[data-debug-tab=disassembly]");
    await page.until("document.querySelector('.debug-instruction.current')", 4000);
    await shot("8-disassembly");
  });
  await test("Stepping by instruction moves one machine instruction", async () => {
    await click('[data-editor-command="byInstruction"]');
    const pc = () => js("window.__mls.debug().state.disassembly?.pc");
    const before = await pc();
    await stop(() => key("F10"), "step");
    assert.notEqual(await pc(), before);
    await click('[data-editor-command="byInstruction"]');
  });
  await test("A frame of the call stack shows where its call is", async () => {
    await click("[data-editor-bottom=stack]");
    const level = (await state()).frames.findIndex((frame) => frame.func === "main");
    await click(`[data-debug-frame="${level}"]`);
    await page.until(`document.querySelector('[data-editor-pane="src/main.c"]')`, 4000);
    await sleep(200);
    assert.deepEqual(await execLine(), { text: "lv_timer_handler();", caller: true });
    await shot("9-caller");
  });
  await test("LVGL's own code opens when the program stops in it", async () => {
    await click("[data-editor-bottom=points]");
    await type("[data-debug-function]", "lv_label_set_text");
    const now = await stop(() => key("F5"), "breakpoint").then((first) => (first.frames[0].func === "lv_label_set_text" ? first : stop(() => key("F5"), "breakpoint")));
    assert.match(now.location.file, /^lvgl\/src\/widgets\/label\/lv_label\.c$/);
    await page.until("document.querySelector('.cm-exec-line')", 4000);
    await shot("10-lvgl");
    await click('[data-debug-point="lv_label_set_text"] [data-debug-point-remove]');
  });
  await test("The immediate window calls a function of the program", async () => {
    await click("[data-editor-bottom=immediate]");
    await type("[data-debug-immediate]", "vm_motor_get_target()");
    await page.until("document.querySelector('.debug-say.output')", 4000);
    assert.match(await text(".debug-say.output"), /^\d+$/);
    await shot("11-immediate");
  });
  await test("A condition is set in the list, and decides when it stops", async () => {
    await click("[data-editor-bottom=points]");
    await click("[data-debug-point-edit]");
    await type("[data-debug-point-field=condition]", "motor.speed == 77");
    await sleep(300);
    await key("F5");
    await page.until("window.__mls.debug().state.status === 'running'", 4000);
    await sleep(500);
    assert.equal((await state()).status, "running");
  });
  await test("Break all stops the running program; its own code is shown", async () => {
    const now = await stop(() => click('[data-editor-command="pause"]'), "pause");
    assert.ok(now.location?.file, JSON.stringify(now.frames));
    await shot("12-paused");
    await js("window.__mls.debug().enableAll(true); window.__mls.debug().update(window.__mls.debug().points[0].id, { condition: '' })");
  });
  await test("Restart begins again and stops at the breakpoint", async () => {
    const now = await stop(() => key("F5", CTRL | SHIFT), "breakpoint");
    assert.equal(now.location.line, line("motor_step(&motor"));
  });
  await test("A narrow window cuts off no button and no tab, in both languages", async () => {
    for (const language of ["ko", "en"]) {
      await js(`window.__mls.setLanguage?.(${JSON.stringify(language)})`);
      await sleep(200);
      const width = await js("Number(document.querySelector('[data-min-width]').dataset.minWidth)");
      await page.send("Emulation.setDeviceMetricsOverride", { width: width + 60, height: 760, deviceScaleFactor: 1, mobile: false });
      await sleep(400);
      // The open tab has its name: each in turn, as each takes another width.
      for (const tab of await js("Array.from(document.querySelectorAll('[data-editor-bottom]')).map((b) => b.dataset.editorBottom)")) {
        await js(`document.querySelector('[data-editor-bottom="${tab}"]').click()`);
        await sleep(60);
        const cut = await js(`Array.from(document.querySelectorAll(".editor-window .editor-toolbar button, .editor-window .bottom-tabs button")).filter((b) => { const r = b.getBoundingClientRect(); const p = b.closest(".editor-toolbar, .bottom-tabs").getBoundingClientRect(); return r.right > p.right + 0.5 || r.left < p.left - 0.5; }).map((b) => b.title)`);
        assert.deepEqual(cut, [], `${tab}: cut off at ${width}px`);
      }
      const rows = await js(`Array.from(document.querySelectorAll(".editor-window .editor-toolbar, .editor-window .bottom-tabs")).filter((row) => new Set(Array.from(row.querySelectorAll("button")).map((b) => { const r = b.getBoundingClientRect(); return Math.round(r.top + r.height / 2); })).size > 1).length`);
      assert.equal(rows, 0, "buttons of one row are not on one line");
      await shot(`13-narrow-${language}`);
    }
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
  });
  await test("Shift+F5 ends it: the program is gone and the code can be edited", async () => {
    const names = () => js("Array.from(document.querySelectorAll('[data-editor-command]')).filter((b) => !b.disabled).map((b) => b.dataset.editorCommand)");
    await key("F5", SHIFT);
    await page.until("!window.__mls.debug().active && !document.querySelector('[data-debug-toolbar]')", 10000);
    await page.until("document.querySelector('[data-editor-native]').dataset.editorNative === 'idle'", 5000);
    assert.ok((await names()).includes("debug"));
    assert.equal(await js("document.querySelectorAll('.cm-exec-line').length"), 0);
    await shot("14-ended");
  });
  await test("F10 starts in main; the program's own end is told with its code", async () => {
    await js("window.__mls.debug().clear()");
    await click('[data-editor-tab="src/app/app.c"]');
    const now = await stop(() => key("F10"), "entry", 120000);
    assert.equal(now.frames[0].func, "main");
    await js("window.__mls.debug().session().immediate('(void)exit(7)')");
    await page.until("!window.__mls.debug().active", 15000);
    await click("[data-editor-bottom=build]");
    assert.match(await text("[data-editor-output=build]"), /code 7|코드 7/);
  });
  if (windows) {
    await test("An icon of the project's own takes the place of the default one", async () => {
      const own = Buffer.from(defaultIcon);
      iconPixels(own).fill(0x5a, 40, 400);
      fs.mkdirSync(path.join(project, "assets"), { recursive: true });
      fs.writeFileSync(path.join(project, PROGRAM_ICON_FILE), own);
      await page.until("document.querySelector('[data-editor-native]').dataset.editorNative === 'idle'", 5000);
      await stop(() => key("F10"), "entry", 60000);
      assert.ok(programHas(own), "the program has another icon");
      assert.ok(!programHas(defaultIcon));
      await key("F5", SHIFT);
      await page.until("!window.__mls.debug().active", 10000);
    });
  }
  }
} finally {
  page.close();
  app.kill();
  await sleep(1200);
  fs.rmSync(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
process.exit(summary());
