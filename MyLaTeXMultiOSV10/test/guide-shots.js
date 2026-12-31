// The pictures of the user's guide and the tutorial: `cargo xtask shots` opens the program in a headless
// browser, once in Korean and once in English, runs each scene here and photographs the window, or the part
// a scene returns, into doc/images/<language>/<name>.png.
const at = (path) => import(new URL(path, location.origin).href);
const { openWindow } = await at('/src/windows.js');
const app = globalThis.__app;
const $ = (q, el = document) => el.querySelector(q);
const all = (q, el = document) => [...el.querySelectorAll(q)];
const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });
const ko = () => app.settings.language !== 'en';
const say = (a, b) => (ko() ? a : b);
async function until(what) { for (let i = 0; i < 400; i += 1) { const v = what(); if (v) return v; await sleep(25); } throw new Error(`nothing came: ${what}`); }
const popup = () => all('.popup').at(-1);
function part(el, pad = 10) { const r = el.getBoundingClientRect(); const x = Math.max(0, r.left - pad); const y = Math.max(0, r.top - pad); return { x, y, width: Math.min(innerWidth, r.right + pad) - x, height: Math.min(innerHeight, r.bottom + pad) - y }; }

/** The program as every picture begins: no window, the panels open. */
async function tidy() {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  for (let i = 0; i < 5 && popup(); i += 1) { $('.popup-close, [data-dialog-button="cancel"], [data-dialog-button="close"]', popup())?.click(); await sleep(80); }
  $('.menu-layer')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); $('#shot-frame')?.remove();
  app.set({ leftOpen: true, leftTab: 'outline', rightOpen: true, rightTab: 'item', bottomOpen: false, previewOn: true, previewPlace: 'beside', buildOn: 'off' });
}
/** One of the examples as a project, typeset; each made once. */
const made = new Map();
async function example(id = 'article') {
  let d = made.get(id);
  if (!d) { const s = app.samples.samples.find((x) => x.id === id); const l = ko() ? 'ko' : 'en'; d = await app.newProject('', { sample: id, name: s.name?.[l] ?? s[l] ?? id, language: l, title: '', author: '' }); await until(() => !d.view.readOnly); made.set(id, d); app.show(d); await app.build({ quiet: true }); }
  app.show(d); app.view.undoAll?.(); await until(() => $('#preview-pane .page canvas, #preview-pane .page img')); await sleep(500); return app.view;
}
/** Puts the caret on some words of the text (behind `past` letters of them) and shows their line. */
async function stand(words, past = 1, length = 0) { const v = app.view; const i = v.text().indexOf(words); if (i < 0) throw new Error(`no ${words}`); v.cm.dispatch({ selection: { anchor: i + past, head: i + past + length }, scrollIntoView: true }); v.focus(); await sleep(350); }
const pop = async (open, wait = 450) => { Promise.resolve(open()).catch(() => {}); await until(popup); await sleep(wait); return part(popup(), 0); };
const panel = (side) => part($(`#${side}-panel`), 0);
const SCENES = [
  ['start', async () => { app.show(null); await sleep(900); }],
  ['window', async () => { await example(); await stand('\\section'); }],
  ['templates', async () => { await example(); return pop(() => app.newProject('article'), 900); }],
  ['outline', async () => { await example('thesis'); await sleep(200); return panel('left'); }],
  ['tools', async () => { await example(); app.set({ leftTab: 'insert' }); await sleep(400); return panel('left'); }],
  ['formulas-tab', async () => { await example(); app.panel('left', 'math'); await sleep(400); return panel('left'); }],
  ['properties', async () => { await example(); await stand('\\section', 10); const r = panel('right'); return { ...r, height: Math.min(r.height, 560) }; }],
  ['context', async () => { await example(); await stand('\\begin{equation}', 24); const c = app.view.cm.coordsAtPos(app.view.cm.state.selection.main.head); $('.doc:not([hidden]) .cm-content').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: c.left + 1, clientY: c.top + 6 })); await until(() => $('.menu-layer')); await sleep(300); }],
  ['problems', async () => { await example(); const v = app.view; const t = v.text(); const i = t.indexOf('\\section'); v.edits([{ from: i, to: i, insert: '\\undefinedcommand\n\n' }]); await app.build({ quiet: true }); app.panel('bottom', 'problems'); await sleep(500); const r = null; made.get('article').after = () => { v.edits([{ from: i, to: i + 19, insert: '' }]); return app.build({ quiet: true }); }; return r; }],
  ['formula', async () => { await example(); return pop(() => openWindow('formula', { tex: 'x=\\frac{-b\\pm\\sqrt{b^{2}-4ac}}{2a}', kind: 'display', given: false }), 900); }],
  ['table', async () => { await example(); return pop(() => app.table()); }],
  ['picture', async () => { await example('labreport'); await stand('\\begin{figure}', 20); }],
  ['fonts', async () => { await example(); return pop(() => app.fonts(), 1500); }],
  ['symbols', async () => { await example(); return pop(() => app.symbols()); }],
  ['source', async () => { await example(); return pop(() => app.source()); }],
  ['sources', async () => { await example(); app.panel('right', 'sources'); await sleep(400); const r = panel('right'); return { ...r, height: Math.min(r.height, 520) }; }],
  ['preview-window', async () => {
    await example(); const pdf = app.pdfNow(); const { data } = { data: pdf.bytes };
    const f = document.createElement('iframe'); f.id = 'shot-frame'; f.src = `${location.pathname}?view=preview&quiet`; f.style.cssText = 'position:fixed;left:200px;top:40px;width:820px;height:820px;border:1px solid #888;border-radius:8px;z-index:9999;background:#fff'; document.body.append(f);
    const line = new BroadcastChannel('mylatex-preview'); await until(() => f.contentDocument?.querySelector('.guide-statusbar')?.children.length); await sleep(400); line.postMessage({ t: 'pdf', bytes: data, pages: pdf.pages, name: app.project.name, main: 'main.tex' }); await sleep(1600); line.close(); return part(f, 0);
  }],
  ['progress', async () => { await example(); const m = await at('/src/progress.js'); m.begin(say('PNG 그림으로 내보내는 중', 'Exporting as PNG pictures'), 'main.tex'); m.counted(3, 8, say('3쪽', 'Page 3')); await until(() => $('.progress-card')?.getAttribute('aria-hidden') === 'false'); await sleep(500); made.get('article').after = async () => { m.end(); }; }],
  ['export', async () => { await example(); const b = $('#menubar').querySelector('[data-menu="file"]') ?? all('#menubar button')[0]; b.click(); await until(() => $('.menu-layer')); await sleep(250); const e = all('.menu-layer .menu-item').find((x) => /내보내기|Export/.test(x.textContent)); for (const t of ['pointerenter', 'mouseenter', 'pointerover', 'mouseover', 'pointermove', 'mousemove']) e.dispatchEvent(new MouseEvent(t, { bubbles: true })); await sleep(700); return { x: 0, y: 0, width: 760, height: 620 }; }],
  ['print', async () => { await example(); const r = await pop(() => app.print(), 300); await until(() => $('.pw-paper-sheet img')?.naturalWidth > 100); await sleep(400); return r; }],
  ['closing', async () => { await example(); return pop(() => app.confirm({ title: say('저장하지 않은 내용', 'Not saved'), message: say('"main.tex"의 바뀐 내용을 저장할까요?', 'Save the changes in "main.tex"?'), detail: say('저장하지 않으면 바뀐 내용이 없어집니다.', 'Without saving they are lost.'), icon: 'save', yes: say('저장', 'Save'), no: say('저장 안 함', "Don't save"), extra: { label: say('취소', 'Cancel'), icon: 'close' } })); }],
  ['packages', async () => { await example(); const { ask } = await at('/src/platform/backend.js'); if (!(await ask('packages')).known) await ask('package_refresh', {}); await ask('package_install', { name: 'epigraph' }).catch(() => {}); await pop(() => app.settingsWindow('packages'), 1500); $('.pk-view [data-view="all"]').click(); await sleep(300); const q = $('.pk-find input, .popup input[type="search"], .settings-pane input[type="text"]'); q.value = 'epi'; q.dispatchEvent(new Event('input', { bubbles: true })); await sleep(900); return part(popup(), 0); }],
  ['engine', async () => { await example(); return pop(() => app.settingsWindow('engine')); }],
  ['settings', async () => { await example(); return pop(() => app.settingsWindow('general')); }],
  ['ai-settings', async () => { await example(); return pop(() => app.settingsWindow('ai')); }],
  ['ai', async () => { await example(); app.panel('right', 'ai'); await sleep(500); const r = panel('right'); return r; }],
  ['shortcuts', async () => { await example(); return pop(() => app.shortcuts()); }],
  ['tutorial', async () => { await example(); Promise.resolve(app.tutorial()).catch(() => {}); await sleep(1200); }],
];

export const names = () => SCENES.map(([name]) => [name]);
export async function run(i) { const d = made.get('article'); if (d?.after) { const f = d.after; d.after = null; app.show(d); await f(); } await tidy(); return (await SCENES[i][1]()) ?? null; }
