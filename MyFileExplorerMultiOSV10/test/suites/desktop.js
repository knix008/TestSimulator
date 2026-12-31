import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { build, launch, makeLab, root, sleep, until } from "../harness.js";

const LAB = {
  "alpha/inner/deep note.txt": "deep",
  "beta/readme.md": "read me",
  "file 2.txt": "two",
  "file 10.txt": "ten",
  "picture.png": fs.readFileSync(path.join(root, "assets", "icon.png")),
  "zebra.pdf": "x".repeat(3000),
};

/** Whether the process shows an explorer window. The window library keeps a "visible" one of
    its own that nobody sees, so size and title count too. */
const LOOK = `Add-Type -TypeDefinition @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class Look {
  delegate bool Each(IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr w, out uint p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr w, StringBuilder s, int n);
  public static int Count(uint pid) {
    int n = 0;
    EnumWindows((w, l) => { uint p; GetWindowThreadProcessId(w, out p); var s = new StringBuilder(99); GetWindowText(w, s, 99);
      if (p == pid && IsWindowVisible(w) && s.ToString().StartsWith("MyFileExplorer")) n++; return true; }, IntPtr.Zero);
    return n;
  }
}
'@
`;
const onScreen = (pid) => execFileSync("powershell", ["-NoProfile", "-Command", `${LOOK}[Look]::Count(${pid})`], { encoding: "utf8" }).trim() !== "0";

/** Made at once, or the virus scanner makes this take half a minute. */
async function makeMany(count) {
  const lab = makeLab({});
  const names = Array.from({ length: count }, (_, i) => path.join(lab, `n${i}.txt`));
  await Promise.all(Array.from({ length: 32 }, async () => {
    for (let name = names.pop(); name; name = names.pop()) await fs.promises.writeFile(name, "");
  }));
  return lab;
}

export default async function desktop({ test }) {
  const [exe, many] = await Promise.all([build(), makeMany(20000)]);
  const lab = makeLab(LAB);
  const at = (...parts) => path.join(lab, ...parts);
  const has = (...parts) => fs.existsSync(at(...parts));
  let app = await launch(exe, { windows: [{ tabs: [lab], width: 900, height: 560 }], index: [lab] });
  try {
    let page = await app.page("index.html");
    const names = () => page.eval(() => [...document.querySelectorAll(".item")].sort((a, b) => new DOMMatrix(a.style.transform).f - new DOMMatrix(b.style.transform).f).map((item) => item.querySelector(".name")?.textContent));
    const shows = (list, what = `the list to be ${list.join(", ")}`) => until(async () => JSON.stringify(await names()) === JSON.stringify(list), what);
    const row = (name) => `.item[data-path="${CSS_escape(at(name))}"]`;
    const crumb = () => page.eval(() => document.querySelector(".crumb:last-child").textContent);
    const focusFiles = () => page.eval(() => document.querySelector(".pane").focus());
    const chosen = () => page.eval(() => [...document.querySelectorAll(".item.chosen .name")].map((one) => one.textContent));
    const popup = async () => {
      const made = await app.page("popup.html", { fresh: true });
      await until(() => made.eval(() => Boolean(document.querySelector(".dialog-foot"))), "the dialog to be drawn");
      return made;
    };
    const gone = (one) => until(async () => !(await app.targets()).some((target) => target.id === one.id), "the dialog to close");
    const START = ["alpha", "beta", "file 2.txt", "file 10.txt", "picture.png", "zebra.pdf"];

    await test("a window opens on its folder: folders first, numbers in order", () => shows(START));
    await test("the window is shown, and the page raised no error", async () => {
      if (process.platform === "win32") await until(() => onScreen(app.pid), "the window to be visible");
      assert.deepEqual(page.errors, []);
    });
    await test("the toolbar fits the smallest window without scrolling", async () => {
      const source = fs.readFileSync(path.join(root, "src-tauri/src/settings.rs"), "utf8");
      const [width, height] = source.match(/MIN_SIZE: \(f64, f64\) = \((\d+)\.0, (\d+)\.0\)/).slice(1).map(Number);
      await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
      await sleep(250);
      const cut = await page.eval(() => {
        const bad = [];
        for (const bar of ["#titlebar", "#place", "#toolbar", "#footer"].map((id) => document.querySelector(id))) {
          const frame = bar.getBoundingClientRect();
          if (bar.scrollWidth > bar.clientWidth) bad.push(`${bar.id} scrolls ${bar.scrollWidth} > ${bar.clientWidth}`);
          for (const node of bar.querySelectorAll("button:not([hidden]), input:not([hidden])")) {
            const box = node.getBoundingClientRect();
            if (node.closest(".tabs, .crumbs") || !box.width) continue;
            if (box.left < frame.left || box.right > frame.right + 0.5) bad.push(`${node.title || node.className} is cut off`);
          }
        }
        if (document.documentElement.scrollWidth > innerWidth) bad.push("the page scrolls sideways");
        return bad;
      });
      await page.send("Emulation.clearDeviceMetricsOverride");
      await sleep(200);
      assert.deepEqual(cut, []);
    });
    await test("bar buttons stand in line: equal height, equal centre", async () => {
      const lines = await page.eval(() => ["#titlebar", "#place", "#toolbar"].map((id) => [...document.querySelectorAll(`${id} .tool:not([hidden]), ${id} .address, ${id} .search`)].map((node) => node.getBoundingClientRect()).map((box) => `${box.height}@${box.y}`)));
      for (const line of lines) assert.equal(new Set(line).size, 1, line.join("  "));
    });
    await test("the resize mark is whole: clear of the rounded corner and of the text", async () => {
      const bad = await page.eval(() => {
        const shell = document.querySelector("#shell").getBoundingClientRect();
        const radius = parseFloat(getComputedStyle(document.querySelector("#shell")).borderBottomRightRadius);
        const [cx, cy] = [shell.right - radius, shell.bottom - radius];
        const text = document.querySelector(".free").getBoundingClientRect();
        return [...document.querySelectorAll(".edge-se circle")].map((dot) => dot.getBoundingClientRect()).filter((dot) => {
          const [x, y] = [dot.x + dot.width / 2, dot.y + dot.height / 2];
          const out = x > cx && y > cy && Math.hypot(x - cx, y - cy) + dot.width / 2 > radius - 2;
          return out || dot.right > shell.right - 2 || dot.bottom > shell.bottom - 2 || dot.left < text.right;
        }).length;
      });
      assert.equal(bad, 0);
    });
    await test("drives show how full they are, and free / total space, uncut", async () => {
      const { drives } = await page.invoke("places");
      const rows = await page.eval(() => [...document.querySelectorAll("[data-drive]")].map((node) => ({
        text: node.querySelector(".space")?.textContent,
        percent: node.querySelector(".usage-percent")?.textContent,
        cut: [...node.querySelectorAll(".space, .usage-percent")].some((one) => one.scrollWidth > one.clientWidth + 1 || one.getBoundingClientRect().right > node.getBoundingClientRect().right - 7),
        edges: node.querySelector(".usage-percent")?.getBoundingClientRect().right,
      })));
      assert.equal(rows.length, drives.length);
      drives.forEach((drive, i) => {
        if (!drive.total) return;
        // Others may be writing to the disk meanwhile.
        assert.ok(Math.abs(parseInt(rows[i].percent, 10) - (1 - drive.free / drive.total) * 100) <= 1.5, rows[i].percent);
        assert.match(rows[i].text, /^[\d.]+ [KMGTP]?B \/ [\d.]+ [KMGTP]?B$/);
        assert.equal(rows[i].cut, false, rows[i].text);
      });
      assert.ok(new Set(rows.filter((one) => one.edges).map((one) => one.edges)).size <= 1, "percentages line up");
    });
    await test("a double click opens a folder; back, forward and up return", async () => {
      await page.click(row("alpha"), { clicks: 2 });
      await shows(["inner"]);
      assert.equal(await crumb(), "alpha");
      await page.key("ArrowLeft", { alt: true });
      await shows(START);
      assert.deepEqual(await chosen(), ["alpha"], "the folder one came from is selected");
      await page.key("ArrowRight", { alt: true });
      await shows(["inner"]);
      await page.key("Backspace");
      await shows(START);
    });
    await test("keyboard: arrows, shift, select all, type ahead, escape", async () => {
      await focusFiles();
      await page.key("Home");
      await page.key("ArrowDown", { shift: true });
      assert.deepEqual(await chosen(), ["alpha", "beta"]);
      await page.key("a", { ctrl: true });
      assert.equal((await chosen()).length, 6);
      await page.key("Escape");
      assert.equal((await chosen()).length, 0);
      await page.key("z");
      assert.deepEqual(await chosen(), ["zebra.pdf"]);
    });
    await test("a typed address goes there; a wrong one says so and stays", async () => {
      await page.key("l", { ctrl: true });
      await page.eval((text) => (document.querySelector(".address-input").value = text), at("beta"));
      await page.key("Enter");
      await shows(["readme.md"]);
      await page.key("l", { ctrl: true });
      await page.eval((text) => (document.querySelector(".address-input").value = text), at("nowhere"));
      await page.key("Enter");
      await until(() => page.eval(() => /Not found/.test(document.querySelector("#toast").textContent)), "a message");
      await page.key("Escape");
      await page.key("Backspace");
      await shows(START);
    });
    await test("a new folder is named in place", async () => {
      await page.key("n", { ctrl: true, shift: true });
      await until(() => page.eval(() => document.activeElement.className === "rename"), "the name box");
      await page.type("made here");
      await page.key("Enter");
      await until(() => has("made here"), "the folder on disk");
      await until(async () => (await names()).includes("made here"), "the folder in the list");
    });
    await test("F2 renames; undo takes it back", async () => {
      await page.click(row("zebra.pdf"));
      await page.key("F2");
      await until(() => page.eval(() => document.activeElement.className === "rename"), "the name box");
      assert.equal(await page.eval(() => getSelection().toString() || document.activeElement.value.slice(document.activeElement.selectionStart, document.activeElement.selectionEnd)), "zebra");
      await page.type("horse");
      await page.key("Enter");
      await until(() => has("horse.pdf"), "the new name on disk");
      await page.key("z", { ctrl: true });
      await until(() => has("zebra.pdf") && !has("horse.pdf"), "the old name on disk");
    });
    await test("the toolbar: buttons follow the selection; redo and undo work", async () => {
      const off = () => page.eval(() => [...document.querySelectorAll("#toolbar .tool:disabled")].map((one) => one.dataset.command));
      const press = (id) => page.click(`#toolbar [data-command="${id}"]`);
      await until(async () => (await names()).includes("zebra.pdf") && !(await off()).includes("redo"), "redo to be offered");
      await press("redo");
      await until(() => has("horse.pdf") && !has("zebra.pdf"), "the new name again");
      await until(async () => (await off()).includes("redo"), "redo to be used up");
      await press("undo");
      await until(() => has("zebra.pdf") && !has("horse.pdf"), "the old name again");
      await until(async () => (await names()).includes("zebra.pdf"), "the list to follow");
      await focusFiles();
      await page.key("Escape");
      assert.deepEqual((await off()).filter((id) => id !== "paste"), ["cut", "copy", "rename", "remove"]);
      await page.click(row("zebra.pdf"));
      assert.deepEqual((await off()).filter((id) => id !== "paste"), []);
      await press("selectAll");
      assert.deepEqual((await off()).filter((id) => id !== "paste"), ["rename"]);
      await press("viewGrid");
      assert.equal(await page.eval(() => document.querySelector(".pane").dataset.mode + document.querySelector('[data-command="viewGrid"]').getAttribute("aria-pressed")), "gridtrue");
      await press("viewList");
      await press("favorite");
      await until(() => page.eval(() => document.querySelector('[data-command="favorite"]').getAttribute("aria-pressed") === "true"), "the favorite");
      await press("favorite");
      await until(() => page.eval(() => document.querySelector('[data-command="favorite"]').getAttribute("aria-pressed") === "false"), "it to go");
      await page.key("Escape");
    });
    await test("copy and paste; the same name asks and keeps both", async () => {
      await until(async () => (await names()).includes("zebra.pdf"), "the list to follow");
      await page.click(row("zebra.pdf"));
      await page.key("c", { ctrl: true });
      await sleep(150);
      await page.click(row("beta"));
      await page.key("v", { ctrl: true });
      await until(() => has("beta", "zebra.pdf"), "the copy");
      await sleep(300);
      await page.click(row("beta"));
      await page.key("v", { ctrl: true });
      const asked = await popup();
      await asked.eval(() => document.querySelector('[data-value="keepBoth"]').click());
      await until(() => fs.readdirSync(at("beta")).filter((name) => name.startsWith("zebra")).length === 2, "a second copy");
      await gone(asked);
      assert.ok(has("zebra.pdf"));
    });
    await test("cut and paste moves", async () => {
      await page.click(row("file 10.txt"));
      await page.key("x", { ctrl: true });
      await until(() => page.eval(() => document.querySelector(".item.faint .name")?.textContent === "file 10.txt"), "the cut file to turn faint");
      await page.click(row("beta"));
      await page.key("v", { ctrl: true });
      await until(() => has("beta", "file 10.txt") && !has("file 10.txt"), "the move");
    });
    await test("dragging onto a folder moves; with Ctrl it copies", async () => {
      await until(async () => !(await names()).includes("file 10.txt"), "the list to follow");
      const drop = await page.drag(row("file 2.txt"), row("made here"));
      assert.equal(await page.eval(() => document.querySelector(".item.drop-here .name")?.textContent), "made here");
      await drop();
      await until(() => has("made here", "file 2.txt") && !has("file 2.txt"), "the move");
      await until(async () => !(await names()).includes("file 2.txt"), "the list to follow");
      await (await page.drag(row("picture.png"), row("made here"), 2))();
      await until(() => has("made here", "picture.png") && has("picture.png"), "the copy");
    });
    await test("delete asks, uses the trash, and undo brings it back", async () => {
      await sleep(300);
      await page.click(row("picture.png"));
      await page.key("Delete");
      const asked = await popup();
      assert.match(await asked.eval(() => document.querySelector(".words").textContent), /picture\.png to the trash/);
      await asked.eval(() => document.querySelector(".primary").click());
      await until(() => !has("picture.png"), "the file to go");
      await gone(asked);
      await until(() => page.eval(() => !document.querySelector('[data-command="undo"]').disabled), "undo to be offered");
      if (process.platform === "darwin") return "The trash cannot be read back on this system.";
      await sleep(300);
      await page.key("z", { ctrl: true });
      await until(() => has("picture.png"), "the file to come back");
      await page.key("y", { ctrl: true });
      await until(() => !has("picture.png"), "redo to throw it away again");
      await sleep(300);
      await page.key("z", { ctrl: true });
      await until(() => has("picture.png"), "the file to come back once more");
      return undefined;
    });
    await test("what other programs do in the folder shows up", async () => {
      fs.writeFileSync(at("from outside.txt"), "hi");
      await until(async () => (await names()).includes("from outside.txt"), "the new file");
      fs.rmSync(at("from outside.txt"));
      await until(async () => !(await names()).includes("from outside.txt"), "the file to go");
    });
    await test("the index is ready and counts the names", async () => {
      const [disk] = await until(async () => {
        const status = await page.invoke("index_status");
        return status[0]?.state === "ready" && status;
      }, "the index");
      assert.equal(disk.root, lab);
      assert.ok(disk.count >= 10, String(disk.count));
    });
    await test("search finds at any depth and follows the disk while it is open", async () => {
      await page.click(".search input");
      await page.type("deep");
      await shows(["deep note.txt"]);
      fs.writeFileSync(at("beta", "deep blue.txt"), "");
      await until(async () => (await names()).length === 2, "a file created meanwhile");
      fs.rmSync(at("alpha", "inner", "deep note.txt"));
      await shows(["deep blue.txt"]);
      assert.equal(await page.eval(() => document.querySelector(".status").textContent), "1 found");
      await page.key("Escape");
      await until(async () => (await names()).includes("alpha"), "the folder again");
    });
    await test("search over all disks starts from any folder", async () => {
      await page.click(row("alpha"), { clicks: 2 });
      await shows(["inner"]);
      await page.eval(() => document.querySelector(".scope").click());
      await page.click(".search input");
      await page.type("*.md");
      await shows(["readme.md"]);
      await page.eval(() => document.querySelector(".scope").click());
      await until(async () => (await names()).length === 0, "the folder alone to have none");
      await page.key("Escape");
      await page.key("ArrowLeft", { alt: true });
      await until(async () => (await names()).includes("alpha"), "the first folder");
    });
    await test("turning the index off deletes it, and search still works", async () => {
      const saved = () => fs.readdirSync(path.join(app.dir, "index")).filter((name) => name.endsWith(".idx"));
      await until(() => saved().length === 1, "the saved index");
      await page.invoke("update_settings", { patch: { index: false } });
      await until(() => saved().length === 0, "the saved index to go");
      await page.click(".search input");
      await page.type("readme");
      await shows(["readme.md"]);
      await page.key("Escape");
      await page.invoke("update_settings", { patch: { index: true } });
      await until(async () => (await page.invoke("index_status"))[0]?.state === "ready", "the index again");
    });
    await test("icon view shows a thumbnail of a picture", async () => {
      await page.eval(() => document.querySelector('[data-command="viewGrid"]').click());
      await until(() => page.eval(() => document.querySelector(".icon img")?.src.startsWith("data:image/")), "the thumbnail");
      assert.ok(await page.eval(() => new Set([...document.querySelectorAll(".item")].map((item) => new DOMMatrix(item.style.transform).e)).size > 1), "several columns");
      await page.eval(() => document.querySelector('[data-command="viewList"]').click());
    });
    await test("a right click opens the menu for that item, fully inside its window", async () => {
      await page.click(row("alpha"), { button: "right" });
      const menu = await app.page("menu.html");
      await until(() => menu.eval(() => document.querySelectorAll(".menu-item").length > 5 && document.visibilityState === "visible"), "the menu");
      const state = await menu.eval(() => ({ words: [...document.querySelectorAll(".menu-word")].map((one) => one.textContent), strip: document.querySelectorAll(".strip-btn").length, fits: document.querySelector(".menu-box").offsetHeight <= innerHeight + 1 && document.querySelector(".menu-box").offsetWidth <= innerWidth + 1 }));
      assert.ok(state.words.includes("Open in new tab") && !state.words.includes("Open with…"));
      assert.ok(state.strip >= 4 && state.fits, JSON.stringify(state));
      await menu.eval(() => document.querySelector('[data-id="openTab"]').click());
      await until(() => page.eval(() => document.querySelectorAll(".tab").length === 2), "the new tab");
      await shows(["inner"]);
      await page.key("w", { ctrl: true });
      await until(() => page.eval(() => document.querySelectorAll(".tab").length === 1), "one tab");
    });
    await test("the tray menu offers show, hide, new window, settings, about, exit", async () => {
      const answer = page.invoke("show_menu", { spec: { tray: true }, x: 20, y: 20 });
      const menu = await app.page("menu.html");
      await until(() => menu.eval(() => Boolean(document.querySelector('[data-id="new-window"]'))), "the tray menu");
      assert.deepEqual(await menu.eval(() => [...document.querySelectorAll("[data-id]")].map((one) => one.dataset.id)), ["show", "hide", "new-window", "settings", "about", "exit"]);
      await menu.key("Escape");
      assert.equal(await answer, null);
    });
    await test("many tabs: arrows appear and nothing is pushed out", async () => {
      for (let i = 0; i < 9; i += 1) await page.key("t", { ctrl: true });
      const state = await page.eval(() => ({ tabs: document.querySelectorAll(".tab").length, arrows: !document.querySelector('[data-word="tabsLeft"]').hidden, close: document.querySelector('[data-word="close"]').getBoundingClientRect().right <= innerWidth }));
      assert.deepEqual(state, { tabs: 10, arrows: true, close: true });
      for (let i = 0; i < 9; i += 1) await page.key("w", { ctrl: true });
      await until(async () => (await names()).includes("alpha"), "the first tab");
    });
    await test("settings: a theme is shown at once and taken back on Cancel", async () => {
      const color = () => page.eval(() => document.documentElement.style.getPropertyValue("--bg-solid"));
      const before = await color();
      page.invoke("open_popup", { kind: "settings", spec: {} });
      const box = await popup();
      await box.eval(() => document.querySelector('[data-page="look"]').click());
      await box.eval(() => document.querySelector('[data-theme="light-sand"]').click());
      await until(async () => (await color()) === "#f6f0e6", "the new colour");
      await box.eval(() => [...document.querySelectorAll(".push")].at(-1).click());
      await until(async () => (await color()) === before, "the old colour");
      await gone(box);
    });
    await test("settings: every page fits its window and lines up, in both languages", async () => {
      page.invoke("open_popup", { kind: "settings", spec: {} });
      const box = await popup();
      for (const language of ["ko", "en"]) {
        await box.eval(() => document.querySelector('[data-page="general"]').click());
        await box.eval((value) => document.querySelector(`[data-key="language"][data-value="${value}"]`).click(), language);
        for (const name of ["general", "look", "files", "searchTab"]) {
          await box.eval((name) => document.querySelector(`button[data-page="${name}"]`).click(), name);
          await until(() => box.eval(() => Math.abs(innerHeight - document.querySelector(".dialog").offsetHeight) <= 1), `${name} to fit`);
          const bad = await box.eval(() => {
            const out = [...document.querySelectorAll(".dialog button, .dialog label, .row-word")].filter((node) => node.scrollWidth > node.clientWidth + 1).map((node) => `cut: ${node.textContent}`);
            const feet = [...document.querySelectorAll(".dialog-foot .push")].map((node) => node.getBoundingClientRect());
            if (new Set(feet.map((one) => `${one.y} ${one.height}`)).size > 1) out.push("the buttons are not in line");
            const starts = [...document.querySelectorAll(".row-control")].map((node) => node.getBoundingClientRect().x);
            if (new Set(starts).size > 1) out.push("the controls do not start in one column");
            return out;
          });
          assert.deepEqual(bad, [], `${language} ${name}`);
        }
      }
      await box.eval(() => [...document.querySelectorAll(".push")].at(-1).click());
      await gone(box);
    });
    await test("start with the system: the entry is made and removed", async () => {
      if (process.platform !== "win32") return "Checked on Windows only.";
      const entry = () => {
        try {
          return execFileSync("reg", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run", "/v", `MyFileExplorer-test-${app.pid}`], { encoding: "utf8", stdio: "pipe" });
        } catch {
          return "";
        }
      };
      page.invoke("open_popup", { kind: "settings", spec: {} });
      const box = await popup();
      try {
        await box.eval(() => document.querySelector('[data-key="startAtLogin"]').click());
        await box.eval(() => document.querySelector(".primary").click());
        await gone(box);
        assert.match(entry(), /myfileexplorer\.exe"? --login/i);
      } finally {
        await page.invoke("update_settings", { patch: { startAtLogin: false } });
      }
      assert.equal(entry(), "");
      return undefined;
    });
    await test("a folder of 20,000 files opens quickly and draws only what is seen", async () => {
      await page.key("l", { ctrl: true });
      await page.eval((text) => (document.querySelector(".address-input").value = text), many);
      const began = Date.now();
      await page.key("Enter");
      await until(() => page.eval(() => document.querySelector(".status").textContent.startsWith("20,000 items")), "all of them");
      const took = Date.now() - began;
      assert.ok(took < 4000, `${took} ms`);
      assert.ok((await page.eval(() => document.querySelectorAll(".item").length)) < 60);
      await focusFiles();
      await page.key("End");
      await until(async () => (await names()).at(-1) === "n19999.txt", "the last one");
      await page.key("ArrowLeft", { alt: true });
      await until(async () => (await names()).includes("alpha"), "the first folder");
    });
    await test("a second window opens and closing it leaves the first", async () => {
      await page.key("n", { ctrl: true });
      const second = await app.page("index.html", { fresh: true });
      await until(() => second.eval(() => Boolean(document.querySelector(".item"))), "its list");
      second.eval(() => document.querySelector('[data-word="close"]').click());
      await gone(second);
      assert.ok(!app.ended);
    });
    await test("closing the last window keeps the program in the tray", async () => {
      page.eval(() => document.querySelector('[data-word="close"]').click());
      if (process.platform === "win32") await until(() => !onScreen(app.pid), "the window to hide");
      else await sleep(500);
      assert.ok(!app.ended);
      assert.ok((await app.targets()).some((one) => one.id === page.id), "its page lives on");
    });
    await test("no page raised an error all the while", () => {
      assert.deepEqual([...app.pages.values()].flatMap((one) => one.errors), []);
    });
    await test("after a restart the window, its folder and view are back", async () => {
      await page.invoke("save_slot", { patch: { view: "grid", tabs: [at("beta"), lab], active: 1 } });
      await sleep(600);
      await app.quit();
      assert.ok(app.ended, "the program ended by itself");
      assert.equal(app.log.trim(), "");
      app = await launch(exe, { config: app.dir, index: [lab] });
      page = await app.page("index.html");
      await until(() => page.eval(() => document.querySelectorAll(".tab").length === 2 && document.querySelector(".pane").dataset.mode === "grid" && document.querySelectorAll(".item").length > 3), "tabs and icon view");
    });
    await test("the folder used last is remembered: after a restart and in a new window", async () => {
      await page.invoke("save_slot", { patch: { tabs: [lab], active: 0 } });
      await until(() => page.eval((name) => Boolean([...document.querySelectorAll(".item")].find((one) => one.dataset.path.endsWith(name))), "alpha"), "the folder");
      await page.click(row("alpha"), { clicks: 2 });
      await until(async () => (await crumb()) === "alpha", "the folder to open");
      await page.key("n", { ctrl: true });
      const second = await app.page("index.html", { fresh: true });
      const place = (one) => one.eval(() => document.querySelector(".crumb:last-child")?.textContent);
      await until(async () => (await place(second)) === "alpha", "the new window to open there");
      second.eval(() => document.querySelector('[data-word="close"]').click());
      await gone(second);
      await app.quit();
      app = await launch(exe, { config: app.dir, index: [lab] });
      page = await app.page("index.html");
      await until(async () => (await place(page)) === "alpha", "the same folder after a restart");
    });
    await test("when that folder is gone, the nearest one above it opens", async () => {
      await app.quit();
      const before = at("alpha");
      fs.rmSync(before, { recursive: true });
      app = await launch(exe, { config: app.dir, index: [lab] });
      page = await app.page("index.html");
      await until(async () => (await crumb()) === path.basename(lab), "the folder above");
      assert.deepEqual(page.errors, []);
    });
  } finally {
    await app.quit();
    await app.clean();
    for (const dir of [lab, many]) fs.rmSync(dir, { recursive: true, force: true });
  }
}

const CSS_escape = (text) => text.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
