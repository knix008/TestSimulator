import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compare, date, folderOf, nameOf, size, stem } from "../../src/core/format.js";
import { hasWord, t } from "../../src/core/i18n.js";
import { DARK_THEMES, LIGHT_THEMES, themeColors, themeVars } from "../../src/core/themes.js";
import * as menus from "../../src/explorer/menus.js";
import { TOOLS, toolState } from "../../src/explorer/tools.js";
import { hasColor, hasLine } from "../../src/ui/icons.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const under = (dir) => fs.readdirSync(path.join(root, dir), { recursive: true }).map((name) => path.join(dir, name)).filter((name) => fs.statSync(path.join(root, name)).isFile());

const folder = { dir: true, path: "/a" };
const file = { dir: false, path: "/b" };
const base = { os: "windows", favorite: false, searching: false, canPaste: true };
const ALL = {
  "one folder": menus.forItems({ ...base, entries: [folder], searching: true }),
  "one file": menus.forItems({ ...base, entries: [file], searching: true }),
  "several items": menus.forItems({ ...base, entries: [folder, file] }),
  "empty space": menus.forFolder({ canPaste: true, canUndo: true, canRedo: true, showHidden: true, favorite: false, empty: false }),
  "a place": menus.forPlace({ favorite: true, drive: false }),
  "a drive": menus.forPlace({ favorite: false, drive: true }),
  "a tab": menus.forTab({ many: true }),
  "the program": menus.forProgram(),
  "the tray": menus.forTray(),
  "a drop": menus.forDrop(),
};
const commands = (menu) => [...menu.strip, ...menu.items].filter((item) => item !== "-");
const ids = (menu) => commands(menu).map((item) => item.id);
const TRAY = { show: "showWindows", hide: "hideWindows", "new-window": "newWindow" };

export default async function pages({ test }) {
  await test("sizes are short and never show four digits with a decimal", () => {
    assert.deepEqual([0, 1023, 1024, 1536, 102349, 1048576, 5e12].map(size), ["0 B", "1023 B", "1.0 KB", "1.5 KB", "100 KB", "1.0 MB", "4.5 TB"]);
  });
  await test("dates are written year first with two digits each", () => {
    assert.match(date(Date.UTC(2026, 0, 2, 3, 4)), /^20\d\d-\d\d-\d\d \d\d:\d\d$/);
    assert.equal(date(0), "");
  });
  await test("paths of both kinds of system are taken apart", () => {
    assert.deepEqual(["C:\\a\\b.txt", "C:\\a", "/home/x", "/home"].map(folderOf), ["C:\\a", "C:\\", "/home", "/"]);
    assert.deepEqual(["C:\\a\\b.txt", "C:\\", "/home/x/", "/"].map(nameOf), ["b.txt", "C:", "x", "/"]);
    assert.deepEqual([stem("a.tar.gz"), stem(".profile"), stem("v1.2", true)], ["a.tar", ".profile", "v1.2"]);
  });
  await test("search results sort by number, folders first", () => {
    const list = [{ name: "b10" }, { name: "b2" }, { name: "z", dir: true }].map((one) => ({ dir: false, size: 0, ...one }));
    assert.deepEqual([...list].sort(compare({ sort: "name", foldersFirst: true })).map((one) => one.name), ["z", "b2", "b10"]);
    assert.deepEqual([...list].sort(compare({ sort: "name", descending: true })).map((one) => one.name), ["z", "b10", "b2"]);
  });
  for (const [name, menu] of Object.entries(ALL)) {
    await test(`menu for ${name}: every command has words and its own icon`, () => {
      const icons = commands(menu).map((item) => item.icon);
      assert.deepEqual(icons.filter((icon) => !hasColor(icon)), [], "no such icon");
      assert.deepEqual(icons.filter((icon, i) => icons.indexOf(icon) !== i), [], "the same icon twice");
      assert.deepEqual(ids(menu).filter((id) => !hasWord(TRAY[id] ?? id)), [], "no words");
      assert.ok(menu.items[0] !== "-" && menu.items.at(-1) !== "-");
    });
  }
  await test("menus offer only what fits their target", () => {
    assert.ok(!ids(ALL["one file"]).includes("openTab") && !ids(ALL["one file"]).includes("paste"));
    assert.ok(ids(ALL["one folder"]).includes("paste") && !ids(ALL["one folder"]).includes("openWith"));
    assert.ok(!ids(ALL["several items"]).includes("rename"));
    assert.ok(!ids(ALL["a drive"]).some((id) => /Favorite/.test(id)));
    assert.ok(!ids(menus.forItems({ ...base, os: "linux", entries: [file] })).includes("openWith"));
    assert.ok(!ids(menus.forFolder({ canPaste: false, canUndo: false, empty: true })).some((id) => ["paste", "undo", "selectAll"].includes(id)));
  });
  await test("every word used in the pages exists in both languages", () => {
    const source = under("src").filter((name) => name.endsWith(".js") && !name.endsWith("i18n.js")).map(read).join("\n");
    const used = [...source.matchAll(/\bt\("([\w-]+)"/g), ...source.matchAll(/\btool\("\w+", "(\w+)"/g), ...source.matchAll(/\bbutton\("\w+", "(\w+)"/g)].map((match) => match[1]);
    assert.ok(used.length > 80);
    assert.deepEqual([...new Set(used)].filter((key) => !hasWord(key)), []);
    const pairs = [...read("src/core/i18n.js").matchAll(/^ {2}"?([\w-]+)"?: \[\s*"(.*?)",\s*"(.*?)",?\s*\]/gm)];
    assert.ok(pairs.length > 180);
    const holes = (text) => [...text.matchAll(/\{\w+\}/g)].map(String).sort().join();
    assert.deepEqual(pairs.filter(([, , ko, en]) => holes(ko) !== holes(en)).map((pair) => pair[1]), []);
  });
  await test("every error and file kind Rust can name has words, and every kind an icon", () => {
    const rust = under("src-tauri/src").map(read).join("\n");
    const codes = [...rust.matchAll(/fail\("(\w+)"/g)].map((match) => match[1]);
    assert.deepEqual([...new Set(codes)].filter((code) => !hasWord(`error-${code}`)), []);
    const kinds = [...read("src-tauri/src/files/listing.rs").matchAll(/=> "(\w+)",$/gm)].map((match) => match[1]);
    assert.ok(kinds.length > 12);
    assert.deepEqual(kinds.filter((kind) => !hasWord(`kind-${kind}`) || !hasColor(kind)), []);
  });
  await test("the toolbar: every button has a name and an icon of its own", () => {
    const tools = TOOLS.flat();
    assert.deepEqual(tools.filter(([id, icon]) => !hasColor(icon) || !(hasWord(id) || id === "favorite")), []);
    assert.equal(new Set(tools.map(([, icon]) => icon)).size, tools.length);
    const known = new Set(tools.map(([id]) => id));
    const { off, on } = toolState({});
    assert.deepEqual([...Object.keys(off), ...Object.keys(on)].filter((id) => !known.has(id)), []);
  });
  await test("every line icon asked for is drawn", () => {
    const source = under("src").filter((name) => name.endsWith(".js")).map(read).join("\n");
    const used = [...source.matchAll(/\bline\("(\w+)"\)/g), ...source.matchAll(/\btool\("(\w+)"/g)].map((match) => match[1]);
    assert.deepEqual(used.filter((name) => !hasLine(name)), []);
  });
  await test("text is readable on all 40 themes", () => {
    const light = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const contrast = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
    const themes = [...LIGHT_THEMES, ...DARK_THEMES];
    assert.equal(themes.length, 40);
    assert.deepEqual(themes.filter((theme) => contrast(theme.text, theme.bg) < 7 || contrast(theme.muted, theme.bg) < 3.5).map((theme) => theme.id), []);
    assert.match(themeVars(themeColors("custom", { mode: "light", bg: "#ffffff" }), 100)["--bg"], /0\.25\)$/);
  });
  await test("commands the pages call are registered in Rust, and none is left over", () => {
    const called = new Set([...under("src").filter((name) => name.endsWith(".js")).map(read).join("\n").matchAll(/invoke\("(\w+)"/g)].map((match) => match[1]));
    const known = new Set([...read("src-tauri/src/lib.rs").matchAll(/commands::(\w+),$/gm)].map((match) => match[1]));
    assert.deepEqual([...called].filter((name) => !known.has(name)), [], "not registered");
    assert.deepEqual([...known].filter((name) => !called.has(name)), [], "never called");
  });
  await test("the installer script uses this program's own names", () => {
    const conf = JSON.parse(read("src-tauri/tauri.conf.json"));
    const hooks = read("src-tauri/windows/hooks.nsh");
    assert.ok(hooks.includes(`MFE_IDENTIFIER "${conf.identifier}"`) && hooks.includes(`Uninstall\\${conf.productName}"`));
    assert.ok(hooks.includes(`\\${read("src-tauri/Cargo.toml").match(/^name = "(.+)"/m)[1]}.exe`));
    assert.ok(!/RMDir \/r "\$(INSTDIR|R8)/.test(hooks), "never deletes a folder the reader chose");
  });
  await test("one version number everywhere", () => {
    const version = JSON.parse(read("package.json")).version;
    assert.equal(JSON.parse(read("src-tauri/tauri.conf.json")).version, version);
    assert.equal(read("src-tauri/Cargo.toml").match(/^version = "(.+)"/m)[1], version);
    assert.ok(t("about"));
  });
}
