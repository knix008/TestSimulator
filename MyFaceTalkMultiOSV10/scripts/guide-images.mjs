// npm run guide:images — draws the pictures of the user's guide (doc/images/*.png) from the real app.
//
// Two copies of the desktop app (Windows, WebView2) run side by side with sample people, a fake camera
// and microphone, their own data folders and ports. Each screen of the guide is put on screen and captured.
// Needs `npx vite build` and the E2E exe (cargo build -p myfacetalk --features tauri/custom-protocol
// --target-dir target/e2e); `npm run guide:images` builds both first.

import { execSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Page, sleep, waitForTargets } from "../test/cdp.mjs";
import { freePort } from "./ports.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "doc", "images");
const exe = process.env.MYFACETALK_E2E_EXE || path.join(root, "target", "e2e", "debug", "myfacetalk.exe");
if (process.platform !== "win32") {
  console.error("guide images are drawn from the Windows app (WebView2)");
  process.exit(1);
}
if (!process.argv.includes("--no-build")) {
  execSync("npx vite build", { cwd: root, stdio: "inherit", shell: true });
  execSync("cargo build -p myfacetalk --features tauri/custom-protocol --target-dir target/e2e", { cwd: root, stdio: "inherit", shell: true });
}
fs.mkdirSync(out, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "myfacetalk-guide-"));
const apps = [];

async function launch(name) {
  const debug = await freePort(9500 + apps.length * 40);
  const peer = await freePort(47560 + apps.length * 20);
  const proc = spawn(exe, [], {
    cwd: tmp,
    stdio: "ignore",
    env: {
      ...process.env,
      MYFACETALK_E2E: "1",
      MYFACETALK_DATA_DIR: path.join(tmp, `data-${name}`),
      MYFACETALK_PEER_PORT: String(peer),
      WEBVIEW2_USER_DATA_FOLDER: path.join(tmp, `webview-${name}`),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${debug} --use-fake-ui-for-media-stream --use-fake-device-for-media-stream`,
    },
  });
  const [m] = await waitForTargets(debug, (t) => t.url.includes("index.html") || /tauri\.localhost\/?$/.test(t.url), 40000);
  const main = await new Page(m).open();
  await main.waitFor("window.__myfacetalk?.S.ready && window.__myfacetalk.S.online", { timeout: 20000 });
  const [i] = await waitForTargets(debug, (t) => t.url.includes("incoming"), 10000);
  const incoming = await new Page(i).open();
  await incoming.waitFor("window.__myfacetalkIncoming?.client.open");
  const app = { name, proc, main, incoming, peer, debug };
  apps.push(app);
  return app;
}

const op = (page, name, args = {}) => page.eval(`window.__myfacetalk.client.op(${JSON.stringify(name)}, ${JSON.stringify(args)})`);
const shot = async (page, file, selector, pad = 0) => {
  let params = { format: "png" };
  if (selector) {
    const r = await page.eval(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; })()`);
    params = { format: "png", clip: { x: Math.max(0, r.x - pad), y: Math.max(0, r.y - pad), width: r.width + pad * 2, height: r.height + pad * 2, scale: 1 } };
  }
  const res = await page.send("Page.captureScreenshot", params);
  fs.writeFileSync(path.join(out, file), Buffer.from(res.result.data, "base64"));
  console.log(`  doc/images/${file}`);
};
const closeDialogs = (page) => page.eval("document.querySelectorAll('.modal-back').forEach((b) => b.remove())");

try {
  console.log("starting two copies of the app…");
  const me = await launch("me");
  const peer = await launch("peer");
  for (const a of [me, peer]) await op(a.main, "settings.save", { settings: { theme: "light", language: "ko", ringtone: false } });
  await op(me.main, "profile.save", { profile: { name: "김지민", department: "개발팀", position: "선임연구원", phone: "010-2345-6789", email: "jimin.kim@company.local", memo: "본관 3층 개발실" } });
  await op(peer.main, "profile.save", { profile: { name: "이서준", department: "영업팀", position: "과장", phone: "010-9876-5432", email: "seojun.lee@company.local", memo: "내선 2105" } });
  const samples = [
    { host: "127.0.0.1", port: peer.peer, name: "이서준", department: "영업팀", position: "과장", phone: "010-9876-5432", email: "seojun.lee@company.local", memo: "내선 2105", favorite: true },
    { host: "192.168.0.31", name: "박하늘", department: "디자인팀", position: "책임", phone: "010-3141-5926" },
    { host: "192.168.0.42", name: "최유진", department: "인사팀", position: "대리", email: "yujin.choi@company.local" },
    { host: "192.168.0.57", name: "정민호", department: "품질팀", position: "사원" },
    { host: "192.168.0.88" },
  ];
  for (const c of samples) await op(me.main, "contact.save", { contact: c });
  const key = `127.0.0.1:${peer.peer}`;
  await op(peer.main, "message.send", { host: "127.0.0.1", port: me.peer, text: "지민 씨, 오후 회의 자료 받으셨어요?" });
  await sleep(200);
  await op(me.main, "message.send", { host: "127.0.0.1", port: peer.peer, text: "네, 방금 확인했습니다. 잠깐 영상으로 이야기할까요?" });
  await sleep(200);
  await op(peer.main, "message.send", { host: "127.0.0.1", port: me.peer, text: "좋아요, 지금 걸게요!" });
  await me.main.eval("window.focus()");
  await sleep(500);

  console.log("capturing…");
  // Main window: conversations, then a conversation.
  await shot(me.main, "main-window.png");
  await me.main.eval(`document.querySelector('.sidebar .row[data-key="${key}"]')?.click()`);
  await me.main.waitFor("document.querySelector('.conv-head')");
  await sleep(300);
  await shot(me.main, "conversation.png");
  await me.main.eval("document.querySelector('.conv-actions [data-act=info]').click()");
  await sleep(300);
  await shot(me.main, "details.png");
  await me.main.eval("document.querySelector('.conv-actions [data-act=info]').click()");

  // Contacts tab, context menu.
  await me.main.eval("document.querySelector('.sidebar .tab[data-tab=contacts]').click()");
  await me.main.waitFor("document.querySelectorAll('.sidebar .row').length >= 5");
  await sleep(300);
  await shot(me.main, "contacts.png");
  await me.main.eval(`(() => { const r = document.querySelector('.sidebar .row[data-key="${key}"]'); const b = r.getBoundingClientRect(); r.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: b.left + 120, clientY: b.top + 30 })); })()`);
  await sleep(200);
  await shot(me.main, "context-menu.png", ".menu", 6);
  await me.main.eval("document.querySelector('.menu')?.remove()");

  // Dialogs.
  await me.main.eval("document.querySelector('.toolbar [data-act=newContact]').click()");
  await me.main.waitFor("document.querySelector('.modal input[name=host]')");
  await me.main.eval(`(() => {
    const set = (n, v) => (document.querySelector('.modal [name=' + n + ']').value = v);
    set('host', '192.168.0.64'); set('name', '한도윤'); set('phone', '010-5555-1234'); set('department', '연구소'); set('position', '수석'); set('email', 'doyun.han@company.local'); set('memo', '화요일 오전 재택');
    document.querySelector('.modal input[name=name]').dispatchEvent(new Event('input'));
  })()`);
  await sleep(200);
  await shot(me.main, "contact-dialog.png", ".modal", 0);
  await closeDialogs(me.main);
  await me.main.eval("document.querySelector('.toolbar [data-act=profile]').click()");
  await me.main.waitFor("document.querySelector('.modal input[name=name]')");
  await sleep(200);
  await shot(me.main, "profile-dialog.png", ".modal");
  await closeDialogs(me.main);
  await me.main.eval("document.querySelector('.toolbar [data-act=newCall]').click()");
  await me.main.waitFor("document.querySelector('.modal input[name=host]')");
  await me.main.eval("document.querySelector('.modal input[name=host]').value = '192.168.0.31'");
  await shot(me.main, "dial-dialog.png", ".modal");
  await closeDialogs(me.main);
  // Settings is its own window on the desktop: one picture per tab, the whole window.
  await me.main.eval("document.querySelector('.toolbar [data-act=settings]').click()");
  const [st] = await waitForTargets(me.debug, (t) => t.url.includes("settings.html"), 10000);
  const settings = await new Page(st).open();
  await settings.waitFor("document.querySelector('.settings-page')?.children.length > 0");
  for (const tab of ["general", "network", "devices"]) {
    await settings.eval(`document.querySelector('.stab[data-tab=${tab}]').click()`);
    await sleep(200);
    if (tab === "devices") {
      await settings.waitFor("document.querySelector('.settings-page .device-test .btn')", { timeout: 15000 });
      await settings.eval("document.querySelector('.settings-page .device-test .btn').click()");
      await settings.waitFor("document.querySelector('.device-test video').videoWidth > 0", { timeout: 15000 });
      await sleep(800);
    }
    await shot(settings, `settings-${tab}.png`);
  }
  await settings.eval("document.querySelector('.settings-page .device-test .btn')?.click()");
  await settings.eval("document.querySelector('.modal-foot .close-btn').click()").catch(() => {});
  settings.close();
  // Theme and language drop-downs.
  await me.main.eval("document.querySelectorAll('.toolbar .tb-select .select-btn')[1].click()");
  await sleep(200);
  await shot(me.main, "language-menu.png", ".toolbar .tb-fixed", 0);
  const list = await me.main.eval("(() => { const r = document.querySelectorAll('.toolbar .tb-select')[1].querySelector('.select-list').getBoundingClientRect(); const b = document.querySelector('.toolbar .tb-fixed').getBoundingClientRect(); return { x: Math.min(r.left, b.left) - 6, y: b.top - 4, width: Math.max(r.right, b.right) - Math.min(r.left, b.left) + 12, height: r.bottom - b.top + 10 }; })()");
  fs.writeFileSync(path.join(out, "language-menu.png"), Buffer.from((await me.main.send("Page.captureScreenshot", { format: "png", clip: { ...list, scale: 1 } })).result.data, "base64"));
  await me.main.eval("document.querySelectorAll('.select.open').forEach((s) => s.classList.remove('open'))");

  // Incoming call: the caller is a registered contact, then a stranger (only the address).
  await op(peer.main, "call.start", { host: "127.0.0.1", port: me.peer, video: true });
  await me.incoming.waitFor("document.querySelector('.incoming-card .inc-name')");
  await sleep(400);
  await shot(me.incoming, "incoming-window.png");
  await me.incoming.eval("document.querySelector('.incoming-card [data-act=video]').click()");
  for (const a of [me, peer]) await a.main.waitFor("window.__myfacetalk.S.call?.state === 'active'", { timeout: 20000 });
  await me.main.waitFor("document.querySelector('.callview video.remote').videoWidth > 0", { timeout: 20000 });
  await sleep(1200);
  await shot(me.main, "video-call.png");
  await me.main.eval("document.querySelector('.callview [data-act=chat]').click()");
  await sleep(500);
  await shot(me.main, "video-call-chat.png");
  await me.main.eval("document.querySelector('.callview [data-act=chat]').click()");
  await me.main.eval("document.querySelector('.callview [data-act=hangup]').click()");
  await me.main.waitFor("!window.__myfacetalk.S.call", { timeout: 6000 });
  await op(peer.main, "settings.save", { settings: { theme: "light" } });
  await op(me.main, "contact.delete", { id: (await me.main.eval(`window.__myfacetalk.S.contacts.find((c) => c.port === ${peer.peer}).id`)) });
  await op(peer.main, "profile.save", { profile: {} });
  await op(peer.main, "call.start", { host: "127.0.0.1", port: me.peer, video: false });
  await me.incoming.waitFor("document.querySelector('.incoming-card.address-only')");
  await sleep(400);
  await shot(me.incoming, "incoming-unknown.png");
  await me.incoming.eval("document.querySelector('.incoming-card [data-act=decline]').click()");
  await sleep(800);
  await me.main.eval("document.querySelector('.sidebar .tab[data-tab=recent]').click()");
  await sleep(300);
  await shot(me.main, "recent-calls.png");

  // Tray: the icons (their states) and its menu, drawn as the system shows it.
  const tray = (n) => `data:image/png;base64,${fs.readFileSync(path.join(root, "src-tauri", "icons", "tray", `${n}-32.png`)).toString("base64")}`;
  const items = [["open", "MyFaceTalk 열기"], ["call", "새 통화…"], ["profile", "내 정보…"], ["settings", "설정…"], "-", ["bell-off", "방해 금지 켜기"], ["about", "MyFaceTalk 정보"], "-", ["quit", "종료"]];
  const menu = items.map((it) => (it === "-" ? `<div class="sep"></div>` : `<div class="it"><img src="${tray(it[0])}"><span>${it[1]}</span></div>`)).join("");
  const states = [["tray-idle", "대기 중"], ["tray-ring", "전화가 옴"], ["tray-dnd", "방해 금지"], ["tray-unread", "부재중·새 메시지"]].map(([n, l]) => `<div class="st"><img src="${tray(n)}"><span>${l}</span></div>`).join("");
  const html = `<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:14px;font:14px "Segoe UI","Malgun Gothic";background:#fff;display:flex;gap:28px;align-items:flex-start}
    .menu{background:#f9f9f9;border:1px solid #d6d6d6;border-radius:8px;padding:4px;box-shadow:0 6px 18px rgba(0,0,0,.18);width:230px}
    .it{display:flex;align-items:center;gap:10px;padding:6px 10px;border-radius:4px}.it img{width:16px;height:16px}.it:first-child{background:#e5eefc}
    .sep{height:1px;background:#ddd;margin:4px 8px}.states{display:grid;gap:10px}.st{display:flex;align-items:center;gap:10px}.st img{width:24px;height:24px}</style>
    <div class="menu" id="m">${menu}</div><div class="states" id="s">${states}</div>`;
  await me.main.eval(`document.open(); document.write(${JSON.stringify(html)}); document.close();`);
  await sleep(300);
  const box = await me.main.eval("(() => { const a = document.getElementById('m').getBoundingClientRect(); const b = document.getElementById('s').getBoundingClientRect(); return { x: 0, y: 0, width: Math.ceil(b.right + 14), height: Math.ceil(Math.max(a.bottom, b.bottom) + 14) }; })()");
  fs.writeFileSync(path.join(out, "tray-menu.png"), Buffer.from((await me.main.send("Page.captureScreenshot", { format: "png", clip: { ...box, scale: 1 } })).result.data, "base64"));
  console.log("  doc/images/tray-menu.png");
  console.log("done");
} finally {
  for (const a of apps) {
    a.main.close();
    a.incoming.close();
    a.proc.kill();
  }
  await sleep(800);
  fs.rmSync(tmp, { recursive: true, force: true });
}
