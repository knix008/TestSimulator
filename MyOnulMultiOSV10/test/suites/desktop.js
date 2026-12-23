import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import path from "node:path";
import { WINDOW_MIN } from "../../src/ui/window-spec.js";
import { AREA_IDS } from "../../src/today/sites.js";
import { TEST_TARGET, buildDebug, launch, memoryOf, root, waitFor } from "../e2e/harness.js";

/** The Rust test programs and what they cover. */
const RUST = { onul_core: "Rust: reading the sites", myonul_lib: "Rust: desktop program", myonul_web: "Rust: web server", xtask: "Rust: project tool" };

/** Builds the Rust tests, and lists each one under the program it belongs to. */
export function registerRust(h) {
  const builds = [["src-tauri/Cargo.toml", ["--workspace"], TEST_TARGET], ["xtask/Cargo.toml", ["--release"], path.join(TEST_TARGET, "xtask")]];
  const programs = builds.flatMap(([manifest, extra, target]) =>
    execFileSync("cargo", ["test", "--no-run", "--message-format", "json", "--quiet", "--manifest-path", path.join(root, manifest), "--target-dir", target, ...extra], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "inherit"] })
      .split("\n")
      .filter((line) => line.includes('"executable":"'))
      .map((line) => JSON.parse(line))
      .filter((message) => message.profile?.test)
      .map((message) => ({ name: message.target.name.replaceAll("-", "_"), file: message.executable })),
  );
  const readable = (name) => name.replace(/^(?:tests::)?/, "").replace(/::tests::/, ": ").replaceAll("_", " ");
  for (const [name, title] of Object.entries(RUST)) {
    const program = programs.find((entry) => entry.name === name);
    if (!program) throw new Error(`no test program for ${name}`);
    const tests = [...execFileSync(program.file, ["--list"], { encoding: "utf8" }).matchAll(/^(.+): test$/gm)].map((match) => match[1]);
    h.category(title);
    // One at a time, so each line that arrives is the time of one test.
    h.stream(tests.map(readable), (report, start) =>
      new Promise((resolve) => {
        const child = spawn(program.file, ["--test-threads=1"], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
        const failed = [];
        const seen = new Set();
        let text = "";
        let at = Date.now();
        start(readable(tests[0]));
        child.stdout.setEncoding("utf8").on("data", (part) => {
          text += part;
          for (const match of text.matchAll(/^test (.+) \.\.\. (ok|FAILED)$/gm)) {
            if (seen.has(match[1])) continue;
            seen.add(match[1]);
            const ms = Date.now() - at;
            at = Date.now();
            // What a failed test said comes at the end of the output; it is reported there.
            if (match[2] === "ok") report(readable(match[1]), ms);
            else failed.push([match[1], ms]);
          }
        });
        child.on("close", () => {
          for (const [test, ms] of failed) report(readable(test), ms, new Error(text.split(`---- ${test} stdout ----`)[1]?.split("\n---- ")[0].trim() || "failed"));
          for (const test of tests.filter((entry) => !seen.has(entry))) report(readable(test), 0, new Error("did not run: the test program ended early"));
          resolve();
        });
      }),
    );
  }
}

const app = "window.__myonul";

/** Opens a dialog from the main window and waits until it is drawn. */
async function dialog(run, main, command) {
  void main.eval(`void ${app}.${command}`);
  const page = await run.page("popup-host");
  await waitFor(() => page.eval("Boolean(document.querySelector('.popup'))"), { what: "the dialog" });
  return page;
}

const press = (page, action) => page.eval(`document.querySelector('[data-action="${action}"]').click()`).catch(() => {});

export function registerDesktop(h) {
  h.category("Desktop (Tauri)");
  let run = null;
  let main = null;

  h.test("the program builds and starts with every card", async () => {
    // Node's WebSocket needs Node's own Event, not the one jsdom put in its place.
    globalThis.Event = globalThis.__nodeEvent;
    buildDebug();
    run = await launch({ settings: { windowSize: { width: 1000, height: 720 } } });
    main = await run.page("src/index.html");
    await waitFor(() => main.eval(`${app}?.placementReady`), { what: "the app" });
    assert.deepEqual(await main.eval("[...document.querySelectorAll('[data-gui=card]')].map((el) => el.dataset.section)"), AREA_IDS);
    assert.equal(await main.eval("document.title"), "MyOnul V1.0.0");
  });

  h.test("no row of cards is partly empty and nothing spills over", async () => {
    for (const width of [1000, 700, WINDOW_MIN.width]) {
      await main.eval(`${app}.platform.resizeWindowTo({ width: ${width}, height: 720 })`);
      await waitFor(() => main.eval(`innerWidth === ${width}`), { what: `a width of ${width}` });
      await new Promise((resolve) => setTimeout(resolve, 200));
      const report = await main.eval(`(() => {
        const content = document.querySelector('#content');
        const board = content.querySelector('.overview').getBoundingClientRect();
        const rows = {};
        for (const el of content.querySelectorAll('[data-gui=card]')) { const r = el.getBoundingClientRect(); (rows[Math.round(r.top)] ??= []).push(r); }
        const cut = [...document.querySelectorAll('.shell-top button')].filter((b) => { const r = b.getBoundingClientRect(); return r.right > innerWidth || r.left < 0 || r.width < 28; }).length;
        return { sideways: content.scrollWidth - content.clientWidth, short: Object.values(rows).filter((row) => Math.abs(row[row.length - 1].right - board.right) > 2).length, cut };
      })()`);
      assert.deepEqual(report, { sideways: 0, short: 0, cut: 0 }, `at ${width}`);
    }
  });

  h.test("cards placed by hand follow the window's width, and stand again where they were", async () => {
    const size = async (width) => {
      await main.eval(`${app}.platform.resizeWindowTo({ width: ${width}, height: 720 })`);
      await waitFor(() => main.eval(`innerWidth === ${width}`), { what: `a width of ${width}` });
      await new Promise((resolve) => setTimeout(resolve, 200));
      return main.eval(`(() => {
        const content = document.querySelector('#content');
        const cards = [...content.querySelectorAll('[data-gui=card]')].map((el) => { const r = el.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]; });
        const over = cards.some((a, i) => cards.some((b, j) => i < j && a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]));
        const board = content.querySelector('.overview').getBoundingClientRect();
        const rows = {};
        for (const card of cards) (rows[card[1]] ??= []).push(card);
        return { cards, over, sideways: content.scrollWidth - content.clientWidth, across: Math.max(...Object.values(rows).map((row) => row.length)), short: Object.values(rows).filter((row) => Math.abs(Math.max(...row.map((c) => c[2])) - board.right) > 2).length };
      })()`);
    };
    await size(1100);
    // Drag the third card a little, so that every card is placed by hand.
    await main.eval(`(() => { const grip = document.querySelector('[data-section=top] [data-gui=overview-move]'); const r = grip.getBoundingClientRect(); const fire = (el, type, x, y) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y })); fire(grip, 'pointerdown', r.left, r.top); fire(document, 'pointermove', r.left - 30, r.top + 20); fire(document, 'pointerup', r.left - 30, r.top + 20); })()`);
    await waitFor(() => main.eval("Boolean(document.querySelector('.overview.is-free'))"), { what: "placed cards" });
    const placed = await size(1100);
    const across = {};
    for (const width of [1500, 700, 400]) {
      const now = await size(width);
      assert.deepEqual([now.over, now.sideways, now.short], [false, 0, 0], `at ${width}`);
      across[width] = now.across;
    }
    assert.deepEqual(across, { 1500: 4, 700: 2, 400: 1 });
    assert.deepEqual((await size(1100)).cards, placed.cards, "back at the old width");
    await main.eval(`${app}.run('reset-card-layout')`);
  });

  h.test("the first reading ends, and the status line says how it went", async () => {
    await waitFor(() => main.eval(`${app}.lastRead > 0 && !${app}.progress`), { timeout: 60000, what: "the first reading" });
    assert.match(await main.eval("document.querySelector('[data-gui=status-text]').textContent"), /갱신/);
    assert.equal(await main.eval(`${app}.lastError || null`), null);
  });

  h.test("a card draws a few headlines, and the rest as it is scrolled", async () => {
    const area = await main.eval(`(${app}.entries.top?.items || []).length > 30 ? 'top' : ''`);
    // Without a network there is nothing to scroll.
    if (!area) return;
    const count = () => main.eval(`document.querySelectorAll('[data-section=${area}] .news-row').length`);
    const total = await main.eval(`${app}.entries.${area}.items.length`);
    assert.ok((await count()) < 30, "only what the card needs");
    await waitFor(async () => {
      await main.eval(`(() => { const rows = document.querySelector('[data-section=${area}] .news-rows'); rows.scrollTop = rows.scrollHeight; })()`);
      return (await count()) === total;
    }, { what: "every headline" });
  });

  h.test("only the cards near the window are drawn, and the others when they come near", async () => {
    const drawn = () => main.eval("[...document.querySelectorAll('[data-gui=card]')].filter((el) => el.querySelector('[data-gui=panel]').childElementCount).map((el) => el.dataset.section)");
    const first = await drawn();
    assert.ok(first.includes("top") && !first.includes("trivia") && first.length < AREA_IDS.length, first.join());
    await main.eval("document.querySelector('#content').scrollTop = 1e6");
    await waitFor(async () => (await drawn()).includes("trivia"), { what: "the last card" });
    assert.ok(!(await drawn()).includes("top"), "the first ones gave their room back");
    await main.eval("document.querySelector('#content').scrollTop = 0");
    await waitFor(async () => (await drawn()).includes("top"), { what: "the first cards again" });
    assert.ok((await main.eval("document.querySelectorAll('[data-section=top] .news-row').length")) > 0);
  });

  h.test("reading again does not pile up memory", async () => {
    const settled = async () => {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      return memoryOf(run.child.pid)?.privateMB ?? 0;
    };
    const before = await settled();
    for (let round = 0; round < 2; round += 1) {
      await main.eval(`${app}.load(['politics', 'economy'], { force: true })`);
    }
    const after = await settled();
    assert.ok(after < before + 60, `${before} MB before, ${after} MB after`);
    assert.ok(after < 400, `${after} MB`);
  });

  h.test("only known sites are read, and only web links are opened", async () => {
    for (const url of ["file:///C:/Windows/System32/calc.exe", "calc.exe"]) await assert.rejects(main.invoke("open_external", { url }), undefined, url);
    // A page names sites, never addresses; one the catalog does not know is not read.
    const entry = await main.eval(`(async () => ${app}.platform.loadArea({ area: 'top', key: 'x', options: { sites: ['https://example.com/', 'nobody'] } }))()`);
    assert.deepEqual([entry.items, entry.sites], [[], []]);
  });

  h.test("Settings: every page fits, a change shows behind it, the close button keeps it", async () => {
    const page = await dialog(run, main, "showSettings('areas')");
    const pages = await page.eval(`[...document.querySelectorAll('.popup-tab')].map((tab) => { tab.click(); const body = document.querySelector('.popup-body').getBoundingClientRect(); const last = [...document.querySelectorAll('.popup-panel')].find((p) => !p.hidden).lastElementChild.getBoundingClientRect(); return [tab.dataset.tab, last.bottom <= body.bottom + 0.5 && last.right <= innerWidth, innerHeight]; })`);
    assert.equal(pages.length, 5);
    assert.ok(pages.every(([, fits, height]) => fits && height === pages[0][2]), JSON.stringify(pages));
    await page.eval("document.querySelector('[data-field=area-books]').click()");
    await waitFor(() => main.eval("!document.querySelector('[data-section=books]')"), { what: "the card to go" });
    await press(page, "close");
    await waitFor(() => main.eval(`!${app}.settingsSession`), { what: "Settings to close" });
    await waitFor(async () => (await main.invoke("read_settings"))?.defaultBoard?.hidden?.join() === "books", { what: "the choice to be saved" });
  });

  h.test("Settings: areas, sites and city are read and shown before OK, and Cancel puts them back", async () => {
    const page = await dialog(run, main, "showSettings('areas')");
    const click = (field) => page.eval(`document.querySelector('[data-field="${field}"]').click()`);
    // The books were switched off by the test before this one.
    await click("area-books");
    await waitFor(() => main.eval(`Boolean(document.querySelector('[data-section=books]')) && ${app}.signatures.books === ${app}.signature('books')`), { timeout: 30000, what: "the books to be read" });
    await click("site-economy-daum");
    await page.eval("(() => { const city = document.querySelector('[data-field=city]'); city.value = 'busan'; city.dispatchEvent(new Event('change', { bubbles: true })); })()");
    await waitFor(() => main.eval(`${app}.settings.city === 'busan' && !${app}.progress && ['economy', 'weather'].every((area) => ${app}.signatures[area] === ${app}.signature(area))`), { timeout: 30000, what: "the new choices to be read" });
    assert.equal(await main.eval(`${app}.entries.economy.items.some((item) => item.site === 'daum')`), false);
    assert.equal(await main.eval(`Boolean(${app}.settingsSession)`), true, "Settings is still open");
    await press(page, "cancel");
    await waitFor(() => main.eval(`!${app}.settingsSession && !document.querySelector('[data-section=books]')`), { what: "everything to be put back" });
    assert.deepEqual(await main.eval(`[${app}.settings.city, ${app}.board.hidden, ${app}.progress, ['economy', 'weather'].every((area) => ${app}.signatures[area] === ${app}.signature(area))]`), ["seoul", ["books"], null, true]);
  });

  h.test("an area's own window draws, scrolls and closes", async () => {
    const page = await dialog(run, main, "run('popout:date')");
    assert.equal(await page.eval("Boolean(document.querySelector('.date-day'))"), true);
    assert.deepEqual(await page.eval("(() => { const p = document.querySelector('.popup').getBoundingClientRect(); return [p.width === innerWidth, p.height === innerHeight, document.documentElement.scrollHeight <= innerHeight]; })()"), [true, true, true]);
    await press(page, "close");
    await waitFor(() => main.eval(`!${app}.panelIsOpen('date')`), { what: "the window to close" });
  });

  h.test("the print window shows a page of the briefing with nothing cut off", async () => {
    const page = await dialog(run, main, "openPrint()");
    const report = await page.eval("(() => { const s = document.querySelector('.sheet-body'); const l = document.querySelector('.preview-setup'); return { over: s.scrollHeight - s.clientHeight, setup: l.scrollHeight - l.clientHeight, lines: s.querySelectorAll('.line').length }; })()");
    assert.ok(report.over <= 1 && report.setup <= 1 && report.lines >= 4, JSON.stringify(report));
    await press(page, "cancel");
  });

  h.test("the menu window is wide enough for its longest line", async () => {
    await main.eval("document.querySelector('[data-section=date]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 60, clientY: 80, screenX: 300, screenY: 200 }))");
    const page = await run.page("menu-host");
    await waitFor(() => page.eval("Boolean(document.querySelector('.menu-popup'))"), { what: "the menu" });
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(await page.eval("[...document.querySelectorAll('.menu-label')].filter((el) => el.scrollWidth > el.clientWidth).length"), 0);
    await page.eval("void window.__TAURI_INTERNALS__.invoke('menu_command', { id: '' })").catch(() => {});
  });

  h.test("a hidden window gives its web view back, stays filled, and returns as it was", async () => {
    await run.quit();
    run = await launch({ env: { MYONUL_REST_MS: "1500" }, settings: { windowSize: { width: 900, height: 640 }, defaultBoard: { hidden: ["books"], off: {}, layout: null } } });
    main = await run.page("src/index.html");
    await waitFor(() => main.eval(`${app}?.lastRead > 0 && !${app}.progress`), { timeout: 60000, what: "the first reading" });
    const shown = await main.eval("[...document.querySelectorAll('[data-section=politics] .news-title')].slice(0, 5).map((el) => el.textContent)");
    const before = memoryOf(run.child.pid);
    await main.invoke("window_control", { action: "hide" });
    await waitFor(async () => !(await run.targets().catch(() => [])).length, { what: "the web view to go" });
    await waitFor(() => (memoryOf(run.child.pid)?.processes ?? 1) === 1, { timeout: 15000, every: 500, what: "the WebView2 processes to end" });
    const resting = memoryOf(run.child.pid);
    assert.equal(run.exited, null, "the program itself goes on");
    if (resting) assert.ok(resting.privateMB < 60 && resting.privateMB < before.privateMB / 3, `${before.privateMB} MB shown, ${resting.privateMB} MB resting`);
    // A second start brings the window back.
    run.startAgain();
    main = await run.page("src/index.html");
    await waitFor(() => main.eval(`${app}?.placementReady`), { what: "the app" });
    assert.deepEqual(await main.eval("[innerWidth, innerHeight, Boolean(document.querySelector('[data-section=books]'))]"), [900, 640, false]);
    assert.deepEqual(await main.eval("[...document.querySelectorAll('[data-section=politics] .news-title')].slice(0, 5).map((el) => el.textContent)"), shown);
    assert.equal(await main.eval(`${app}.progress`), null, "nothing had to be read again");
    assert.equal(await main.eval(`${app}.lastError || null`), null);
  });

  h.test("the window's size and the hidden area are there at the next start", async () => {
    await main.eval(`${app}.platform.resizeWindowTo({ width: 880, height: 640 })`);
    await waitFor(() => main.eval("innerWidth === 880"), { what: "the new size" });
    await new Promise((resolve) => setTimeout(resolve, 600));
    await waitFor(async () => (await main.invoke("read_settings"))?.defaultBoard?.hidden?.join() === "books", { what: "the settings" });
    const dir = run.configDir;
    await run.quit({ keep: true });
    run = await launch({ dir });
    main = await run.page("src/index.html");
    await waitFor(() => main.eval(`${app}?.placementReady`), { what: "the app" });
    assert.deepEqual(await main.eval("[innerWidth, innerHeight, Boolean(document.querySelector('[data-section=books]'))]"), [880, 640, false]);
    await run.quit();
    run = null;
  });

  h.test("nothing is left running", async () => {
    await run?.quit();
    run = null;
  });
}
