// Unit tests for the page's plain modules (no browser needed).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assert, equal, runTests, standalone } from "./harness.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
globalThis.navigator ??= { language: "ko-KR", languages: ["ko-KR"] };
globalThis.document ??= { documentElement: {} };
globalThis.addEventListener ??= () => {}; // ui.js listens on the window when loaded

const { STRINGS, setLanguage, t } = await import("../src/i18n.js");
const { ICONS } = await import("../src/icons.js");
const util = await import("../src/util.js");
const { callerInfo, findContact } = await import("../src/incoming-card.js").catch(() => ({}));

const sources = fs.readdirSync(path.join(root, "src")).filter((f) => f.endsWith(".js")).map((f) => [f, fs.readFileSync(path.join(root, "src", f), "utf8")]);

const UNIT_FEATURES = {
  "every text exists in Korean, English and Japanese": ["i18n.complete"],
  "every text key used by the pages is defined": ["i18n.complete"],
  "every icon the pages use exists and is coloured": ["icons.colour"],
  "every tray menu item has its colour icon files": ["icons.colour", "tray.menu"],
  "caller information: contact first, the caller's profile for the rest, else nothing": ["incoming.info", "incoming.unknown"],
};

const unitList = [
  [
    "every text exists in Korean, English and Japanese",
    () => {
      const ko = Object.keys(STRINGS.ko);
      for (const lang of ["en", "ja"]) {
        const other = Object.keys(STRINGS[lang]);
        equal(ko.filter((k) => !other.includes(k)), [], `missing in ${lang}`);
        equal(other.filter((k) => !ko.includes(k)), [], `missing in ko (from ${lang})`);
      }
      for (const lang of ["ko", "en", "ja"]) for (const k of ko) assert(STRINGS[lang][k].trim(), `${lang}.${k} is empty`);
    },
  ],
  [
    "every text key used by the pages is defined",
    () => {
      const used = new Set();
      for (const [, text] of sources) for (const m of text.matchAll(/\bt\("([A-Za-z_]+)"/g)) used.add(m[1]);
      const results = ["answered", "missed", "rejected", "declined", "busy", "dnd", "unreachable", "noanswer", "cancelled", "failed", "blocked", "hangup"];
      for (const r of results) used.add(`result_${r}`);
      for (const id of ["general", "network", "devices", "about"]) used.add(id);
      for (const s of ["chime", "classic", "digital", "marimba", "melody", "pulse", "soft", "bell"]) used.add(`ring_${s}`);
      const missing = [...used].filter((k) => !(k in STRINGS.ko));
      equal(missing, [], "undefined text keys");
    },
  ],
  [
    "placeholders are filled",
    () => {
      setLanguage("en");
      equal(t("deleteContactConfirm", { name: "Kim" }), "Delete the contact 'Kim'? (Undo brings it back)", "en text");
      setLanguage("ko");
      equal(t("duration", { m: 2, s: 5 }), "2분 5초", "ko text");
    },
  ],
  [
    "every icon the pages use exists and is coloured",
    () => {
      const used = new Set();
      for (const [, text] of sources) {
        for (const m of text.matchAll(/\bicon\("([A-Za-z]+)"/g)) used.add(m[1]);
        for (const m of text.matchAll(/\b(?:icon|iconName):\s*"([A-Za-z]+)"/g)) used.add(m[1]);
      }
      const missing = [...used].filter((n) => !ICONS[n]);
      equal(missing, [], "undefined icons");
      for (const [name, svg] of Object.entries(ICONS)) {
        const colours = new Set([...svg.matchAll(/(?:fill|stroke)="(#[0-9a-fA-F]{3,6})"/g)].map((m) => m[1].toLowerCase()));
        assert(colours.size >= 1 && [...colours].some((c) => !["#000", "#000000", "#fff", "#ffffff"].includes(c)), `icon ${name} has no colour`);
      }
    },
  ],
  [
    "every tray menu item has its colour icon files",
    () => {
      const tray = fs.readFileSync(path.join(root, "src-tauri", "src", "tray.rs"), "utf8");
      const names = new Set([...tray.matchAll(/menu_icon!\("([a-z-]+)"\)/g)].map((m) => m[1]));
      for (const m of tray.matchAll(/icons\/tray\/([a-z-]+)-32\.png/g)) names.add(m[1]);
      assert(names.size >= 8, `found ${names.size} tray icons`);
      for (const n of names) for (const size of [16, 32]) assert(fs.existsSync(path.join(root, "src-tauri", "icons", "tray", `${n}-${size}.png`)), `${n}-${size}.png missing`);
      const items = [...tray.matchAll(/item\(app, "([a-z]+)"/g)].map((m) => m[1]);
      for (const id of ["open", "call", "profile", "settings", "about", "quit"]) assert(items.includes(id), `tray item ${id}`);
      assert(tray.includes('quit: "종료"'), "Korean tray 'Quit' is 종료");
    },
  ],
  [
    "peer keys match the core's",
    () => {
      equal(util.peerKey(" 192.168.0.5 ", 47554), "192.168.0.5:47554", "ipv4");
      equal(util.peerKey("::ffff:10.0.0.1", 1), "10.0.0.1:1", "mapped");
      equal(util.peerKey("[FE80::1]", 2), "[fe80::1]:2", "ipv6");
      equal(util.parseKey("[fe80::1]:2"), { host: "fe80::1", port: 2 }, "parse v6");
      equal(util.parseKey("10.0.0.1:47554"), { host: "10.0.0.1", port: 47554 }, "parse v4");
    },
  ],
  [
    "typed addresses are understood",
    () => {
      equal(util.parseAddress("192.168.0.20"), { host: "192.168.0.20", port: 47554 }, "plain");
      equal(util.parseAddress("192.168.0.20:5000"), { host: "192.168.0.20", port: 5000 }, "with port");
      equal(util.parseAddress("[fe80::1]:5000"), { host: "fe80::1", port: 5000 }, "v6");
      equal(util.parseAddress("pc-01", 6000), { host: "pc-01", port: 6000 }, "name");
      equal(util.parseAddress(""), null, "empty");
      equal(util.parseAddress("a b"), null, "space");
      equal(util.parseAddress("1.2.3.4:99999"), null, "port range");
    },
  ],
  [
    "avatars, timers, sorting",
    () => {
      equal(util.initials("홍길동"), "길동", "korean");
      equal(util.initials("Jane Doe"), "JD", "two words");
      equal(util.initials(""), "", "none");
      equal(util.timer(3725), "1:02:05", "hours");
      equal(util.timer(42), "00:42", "seconds");
      const list = util.sortContacts([{ name: "나", host: "b" }, { name: "", host: "a" }, { name: "가", host: "c", favorite: true }], "ko").map((c) => c.host);
      equal(list, ["c", "b", "a"], "favourites, names, then addresses");
      assert(util.esc(`<img onerror="x">`) === "&lt;img onerror=&quot;x&quot;&gt;", "escape");
    },
  ],
  [
    "caller information: contact first, the caller's profile for the rest, else nothing",
    () => {
      assert(callerInfo, "incoming-card.js loads");
      const contacts = [{ id: "c1", host: "192.168.0.7", port: 47554, name: "Kim (team)", phone: "", photo: "" }];
      const call = { host: "192.168.0.7", port: 47554, key: "192.168.0.7:47554", contactId: "c1", peer: { name: "Kim", phone: "010" } };
      const info = callerInfo(call, contacts);
      equal([info.card.name, info.card.phone, info.known], ["Kim (team)", "010", true], "merged");
      const stranger = callerInfo({ host: "10.0.0.9", port: 47554, key: "10.0.0.9:47554", peer: {} }, contacts);
      equal(stranger.known, false, "unknown caller has only the address");
      equal(findContact(contacts, { host: "192.168.0.7", key: "192.168.0.7:50000" })?.id, "c1", "only contact at that address");
    },
  ],
];

export const unitTests = unitList.map(([n, f]) => [n, f, UNIT_FEATURES[n] ?? []]);

if (import.meta.url === pathToFileURL(process.argv[1]).href) standalone(await runTests("unit", unitTests));
