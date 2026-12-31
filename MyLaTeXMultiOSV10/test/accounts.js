// The checks of a server with accounts: names() and run(i), one after the other by `cargo xtask test` in one page.
// The first account is made, a project is shared, a second user reads and then writes in it, and is removed again.
const at = (path) => import(new URL(path, location.origin).href);
const { ask } = await at('/src/platform/backend.js');
const app = () => globalThis.__app;
const $ = (q, el = document) => el.querySelector(q);
const all = (q, el = document) => [...el.querySelectorAll(q)];
const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });
async function until(what, name, ms = 15000) { const end = Date.now() + ms; for (;;) { const v = await what(); if (v) return v; if (Date.now() > end) throw new Error(`waited too long for ${name}`); await sleep(25); } }
const is = (got, want, what) => { const [a, b] = [JSON.stringify(got), JSON.stringify(want)]; if (a !== b) throw new Error(`${what} is ${a}, not ${b}`); };
const yes = (v, what) => { if (!v) throw new Error(what); };
const popup = () => all('.popup').at(-1);
const press = (id) => $(`[data-dialog-button="${id}"]`, popup()).click();
const put = (q, value) => { const e = $(q, popup()); if (!e) throw new Error(`no ${q}`); e.value = value; for (const t of ['input', 'change']) e.dispatchEvent(new Event(t, { bubbles: true })); };
const aligned = (what) => { const p = globalThis.__align.alignmentProblems('.popup'); if (p.length) throw new Error(`${what}: ${p.slice(0, 5).join(' · ')}`); };
const told = () => $('.account-told', popup()).textContent;
const PASS = 'first password'; const code = () => globalThis.__serverCode;
let root = ''; let link = '';
async function inBoth(what) { for (const l of ['en', 'ko']) { app().set({ language: l }); await what(l); } }

const CHECKS = [
  ['the first account is made with the code of the server', async () => {
    await until(() => $('.signin'), 'the window'); aligned('the window'); put('[data-in="name"]', 'boss'); put('[data-in="password"]', PASS); put('[data-in="again"]', 'something else'); put('[data-in="code"]', code()); press('ok'); await until(told, 'the complaint about two passwords');
    put('[data-in="again"]', PASS); put('[data-in="code"]', 'wrong'); press('ok'); await until(() => /코드|code/i.test(told()), 'the complaint about the code'); put('[data-in="code"]', code()); press('ok'); await until(() => app().ready, 'the program', 20000); is(app().server.user.name, 'boss', 'the user'); is(app().server.user.admin, true, 'the administrator');
  }],
  ['the start page renames and copies documents', async () => {
    const d = await app().newProject('', { sample: 'blank', name: 'Paper', language: 'en', title: '', author: '' }); root = app().project.root; await until(() => !d.view.readOnly, 'the editor'); await app().learnProjects(); app().show(null); await sleep(150);
    const button = (what) => until(() => $(`#start-page [data-start="project-${what}"][data-value="${root}"], #start-page [data-start="project-${what}"]`), `the button ${what}`); (await button('rename')).click(); await until(popup, 'the question'); put('[data-field="name"]', 'Thesis'); press('ok'); await until(() => app().webProjects.some((p) => p.name === 'Thesis'), 'the new name');
    (await button('copy')).click(); await until(popup, 'the question'); put('[data-field="name"]', 'Second'); press('ok'); await until(() => app().webProjects.length === 2, 'the copy'); const copy = app().webProjects.find((p) => p.name === 'Second'); await ask('project_delete', { root: copy.root }); await app().learnProjects(); is(app().webProjects.length, 1, 'the documents');
  }],
  ['the administrator adds and changes users in the account window', async () => {
    yes(app().act('account'), 'the command cannot be used'); await until(popup, 'the window'); aligned('the window'); put('[data-user-name]', 'kim'); put('[data-user-pass]', 'kims password'); $('[data-user-add]', popup()).click(); await until(() => all('.share-row', popup()).length === 2, 'the new user'); aligned('with two users');
    const a = $('[data-admin]', popup()); a.checked = true; a.dispatchEvent(new Event('change', { bubbles: true })); await until(async () => (await ask('users')).users.every((u) => u.admin), 'the second administrator'); const b = await until(() => $('[data-admin]:checked', popup()), 'the switch'); b.checked = false; b.dispatchEvent(new Event('change', { bubbles: true })); await until(async () => (await ask('users')).users.filter((u) => u.admin).length === 1, 'the end of it');
    const o = $('[data-open-server]', popup()); o.checked = true; o.dispatchEvent(new Event('change', { bubbles: true })); await until(async () => (await ask('users')).open, 'open for new accounts'); await sleep(100); press('close'); await until(() => !popup(), 'the end'); await inBoth(async (l) => { app().act('account'); await until(popup, 'the window'); await sleep(80); aligned(l); press('close'); await until(() => !popup(), 'the end'); });
  }],
  ['a document is shared with a user and by a link', async () => {
    await app().openWeb(root, 'Thesis'); await until(() => app().doc && !app().onStart, 'the document'); yes(app().act('share'), 'the command cannot be used'); await until(popup, 'the window'); aligned('the window'); put('[data-who]', 'nobody'); $('[data-add]', popup()).click(); await until(told, 'the complaint'); put('[data-who]', 'kim'); put('[data-role]', 'view'); $('[data-add]', popup()).click(); await until(() => $('[data-member]', popup()), 'the reader');
    $('[data-link="edit"]', popup()).click(); link = await until(() => $('.share-link input[readonly]', popup())?.value, 'the link'); yes(/\?join=.{20,}/.test(link), link); aligned('with a link'); press('close'); await until(() => !popup(), 'the end'); await inBoth(async (l) => { app().act('share'); await until(popup, 'the window'); await sleep(80); aligned(l); press('close'); await until(() => !popup(), 'the end'); });
  }],
  ['a reader cannot write, who has the link can, and both see it', async () => {
    const text = app().view.text(); const call = async (method, v, bytes, cookie) => { const j = new TextEncoder().encode(JSON.stringify({ m: method, v })); const n = new Uint8Array(4); new DataView(n.buffer).setUint32(0, j.length, true); void cookie; const r = await fetch('/api/call', { method: 'POST', headers: { 'x-mylatex': '1' }, body: new Blob([n, j, bytes ?? new Uint8Array()]) }); const b = new Uint8Array(await r.arrayBuffer()); const size = new DataView(b.buffer).getUint32(0, true); const a = JSON.parse(new TextDecoder().decode(b.slice(4, 4 + size))); if ('error' in a) throw new Error(a.error); return a.ok; };
    await call('login', { name: 'kim', password: 'kims password' }); let stopped = ''; try { await call('write', { root, path: 'main.tex' }, new TextEncoder().encode('x')); } catch (e) { stopped = e.message; } yes(/only read/.test(stopped), `a reader could write: ${stopped}`);
    await call('join', { token: new URL(link).searchParams.get('join') }); await call('write', { root, path: 'main.tex' }, new TextEncoder().encode(text.replace('\\begin{document}', '\\begin{document}\nWritten by Kim.'))); await call('login', { name: 'boss', password: PASS }); await until(() => app().view.text().includes('Written by Kim.'), 'the words of the other in the open document');
  }],
  ['the document is typeset on the server', async () => { const r = await app().build({ quiet: true }); yes(r?.ok, JSON.stringify(r?.notes)); yes(app().pdfNow()?.pages, 'no pages'); }],
];
export const names = () => CHECKS.map(([name]) => `accounts › ${name}`);
export async function run(i) { const start = performance.now(); try { await CHECKS[i][1](); return { ok: true, ms: performance.now() - start }; } catch (error) { return { ok: false, ms: performance.now() - start, reason: String(error?.message ?? error).slice(0, 600) }; } }
