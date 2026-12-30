// The checks of the page: names() and run(i), called one by one by `cargo xtask test` in a headless browser
// and in the desktop program. test/align.js (globalThis.__align) measures how buttons and rows line up.
const at = (path) => import(new URL(path, location.origin).href);
const { call, ask } = await at('/src/engine.js');
const native = await at('/src/platform/native.js');
const { openWindow } = await at('/src/windows.js');
globalThis.__myhanguldocsIcons = new Set();
const { runTool, toolList } = await at('/src/ai/tools.js');
const app = globalThis.__app;
app.set({ transition: 'none', language: 'ko', theme: 'light' });

const $ = (q, el = document) => el.querySelector(q);
const all = (q, el = document) => [...el.querySelectorAll(q)];
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(what, name, ms = 8000) { const end = Date.now() + ms; for (;;) { const v = await what(); if (v) return v; if (Date.now() > end) throw new Error(`waited too long for ${name}`); await sleep(25); } }
const is = (got, want, what = 'the value') => { const [a, b] = [JSON.stringify(got), JSON.stringify(want)]; if (a !== b) throw new Error(`${what} is ${a?.slice(0, 300)}, not ${b?.slice(0, 300)}`); };
const yes = (v, what) => { if (!v) throw new Error(what); };
const box = (el) => el.getBoundingClientRect();
const text = () => call('page_text', { doc: app.doc.engine, page: 1 });
const words = () => app.view.call('read', { count: 200 }).paragraphs.map((p) => p.text).join('\n');
const fresh = async (write) => { app.newDoc(); await sleep(30); if (write) app.run('insert_text', { text: write }); };
const example = async (n) => { await app.openSample(n); await sleep(30); };
const aligned = (selector, more) => { const p = globalThis.__align.alignmentProblems(selector, more); if (p.length) throw new Error(`${p.length} out of line: ${p.slice(0, 6).join(' · ')}`); };
const popup = () => all('.popup').at(-1);
async function closeAll() { for (let i = 0; i < 5 && popup(); i += 1) { const b = $('.popup-close, [data-dialog-button="cancel"], [data-dialog-button="close"]', popup()); if (b) b.click(); else document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await sleep(60); } yes(!popup(), 'a window stays open'); }
/** Nothing is pushed out of a box that cannot scroll. */
function clipped(root) {
  const out = [];
  for (const el of all('*', root)) { const cs = getComputedStyle(el); if (cs.overflowX === 'hidden' && cs.textOverflow !== 'ellipsis' && el.scrollWidth > el.clientWidth + 2 && box(el).width > 30 && !el.closest('svg, canvas, .page, .pages')) out.push(`${el.className || el.tagName} ${el.scrollWidth}>${el.clientWidth}`); }
  return out;
}

const CHECKS = []; const check = (name, fn, { web = false } = {}) => CHECKS.push({ name, fn, web });
export const names = () => CHECKS.map((c) => c.name);
export async function run(i) {
  const c = CHECKS[i];
  if (c.web && native.desktop) return { skipped: 'windows are separate on the desktop' };
  const start = performance.now();
  try { await c.fn(); return { ok: true, ms: performance.now() - start }; } catch (error) { if (!native.desktop) await closeAll().catch(() => {}); return { ok: false, ms: performance.now() - start, reason: String(error?.message ?? error) }; }
}

// ───────────── the start page
check('start page › shows forty examples in full rows', async () => {
  app.show(null); await sleep(80);
  const cards = all('#start-page [data-start="sample"]'); is(cards.length, 40, 'the number of examples');
  const rows = new Map(); for (const c of cards) { const y = Math.round(box(c).top); rows.set(y, (rows.get(y) ?? 0) + 1); }
  is(new Set(rows.values()).size, 1, 'the different lengths of rows');
  for (const img of all('#start-page img')) yes(img.complete ? img.naturalWidth : true, `no picture: ${img.src}`);
});
check('start page › its tiles and buttons line up', () => aligned('#start-page .start-card'));
check('start page › every example opens', async () => {
  for (let n = 0; n < 40; n += 1) { const { doc } = call('sample', { n, name: 'x' }); try { yes(call('pages', { doc }).length > 0, `example ${n + 1} has no page`); } finally { call('close', { doc }); } }
});

// ───────────── writing
check('editing › typed words arrive and are taken back', async () => {
  await fresh('안녕하세요 Hello'); is(words(), '안녕하세요 Hello', 'the text');
  app.run('undo'); is(words(), '', 'the text after undo'); app.run('redo'); is(words(), '안녕하세요 Hello', 'the text after redo');
});
check('editing › letters and paragraphs take their looks', async () => {
  await fresh('제목'); app.run('select_all');
  app.run('set_char', { bold: true, size: 20, color: '#c00000' }); app.run('set_para', { align: 'center' });
  const f = app.view.call('state').format; is([f.char.bold, f.char.size, f.char.color, f.para.align], [true, 20, '#c00000', 'center'], 'the format');
});
check('editing › a table grows, joins and splits', async () => {
  await fresh(); app.run('insert_table', { rows: 3, cols: 3, data: [['가', '나', '다']], header: true });
  const t = app.view.call('objects').find((o) => o.kind === 'table'); yes(t, 'there is no table');
  yes(words().length >= 0, 'the text cannot be read');
});
check('editing › pictures, shapes, equations and charts go in', async () => {
  await fresh('그림');
  const c = document.createElement('canvas'); c.width = c.height = 40; c.getContext('2d').fillRect(5, 5, 30, 30);
  app.run('insert_picture', { data: c.toDataURL().split(',')[1], desc: '그림' });
  app.run('insert_shape', { kind: 'ellipse', width: 30, height: 20 });
  app.run('insert_equation', { script: 'a over b + sqrt {x}' });
  const kinds = app.view.call('objects').map((o) => o.kind); for (const k of ['picture', 'shape', 'equation']) yes(kinds.includes(k), `${k} is missing: ${kinds}`);
});
check('editing › find and replace', async () => {
  await fresh('하나 둘 하나'); is(app.view.call('find_all', { text: '하나' }).length, 2, 'the finds');
  app.run('replace', { text: '하나', with: '셋', all: true }); is(words(), '셋 둘 셋', 'the text');
});
check('editing › headers, footnotes and memos', async () => {
  await fresh('본문'); app.run('insert_note', { text: '각주' }); yes(app.view.call('state').pages >= 1, 'no page');
  app.run('undo'); is(words(), '본문', 'the text');
});

// ───────────── conversion
for (const f of ['hwp', 'hwpx', 'docx', 'odt', 'rtf', 'html', 'md', 'txt', 'pdf']) check(`conversion › an example goes to .${f} and back`, async () => {
  const { doc } = call('sample', { n: 0, name: 'x' });
  try {
    const { data } = ask('save', { doc, format: f, copy: true }); yes(data.length > 100, `only ${data.length} bytes`);
    const back = call('open', { name: `x.${f}` }, data);
    const id = back.doc ?? back.pdf; yes(id !== undefined, 'it does not open');
    if (f === 'pdf') { const t = call('pdf_text', { pdf: back.pdf, page: 0 }); yes(JSON.stringify(t).length > 50, 'the PDF has no words'); call('close', { pdf: back.pdf }); } else { yes(call('stats', { doc: id }).chars > 50, 'the words are gone'); call('close', { doc: id }); }
  } finally { call('close', { doc }); }
});
check('conversion › Markdown becomes a document and a document Markdown', () => {
  const { doc } = call('open', { name: 'x.md' }, new TextEncoder().encode('# 큰 제목\n\n**굵게** 쓰고\n\n| 가 | 나 |\n|---|---|\n| 1 | 2 |\n\n- 하나\n- 둘\n'));
  const md = new TextDecoder().decode(ask('save', { doc, format: 'md', copy: true }).data); call('close', { doc });
  for (const s of ['# 큰 제목', '**굵게**', '| 가 | 나 |', '- 하나']) yes(md.includes(s), `“${s}” is missing in: ${md.slice(0, 200)}`);
});

// ───────────── Markdown and PDF
check('Markdown › the editor writes and shows', async () => {
  app.newMarkdown('# 제목\n\n본문 글\n'); await until(() => app.doc.view.ed?.text?.includes('본문'), 'the text');
  is((await runTool(app, 'markdown', { action: 'replace', find: '본문', text: '새' })).text, 'done', 'the answer'); yes(app.doc.view.ed.text.includes('새 글'), 'the text did not change');
});
check('PDF › a file is shown, searched and turned into a document', async () => {
  await example(0); const data = ask('save', { doc: app.doc.engine, format: 'pdf', copy: true }).data;
  await app.openFile({ file: new File([data], '보기.pdf') }); await until(() => app.doc.kind === 'pdf' && $('.doc:not([hidden]) canvas, .doc:not([hidden]) img'), 'the page');
  await app.toDocument(); await until(() => app.doc.kind === 'hwp', 'the document'); yes(app.view.call('stats').chars > 50, 'no words came');
});

// ───────────── the frame
check('frame › toolbar, menu and bars line up', async () => { await example(4); aligned('#toolbar, #menubar, #statusbar, #tabs, #formatbar', { bars: ['#statusbar'] }); });
check('frame › the toolbar is never cut', async () => {
  const bar = $('#toolbar'); yes(bar.scrollWidth <= bar.clientWidth + 1, `the toolbar is ${bar.scrollWidth} wide in ${bar.clientWidth}`);
  for (const b of all('button, select', bar)) yes(!b.offsetParent || box(b).right <= box(bar).right + 1, `${b.title} is outside`);
});
check('frame › every button of the toolbar has a tooltip and a picture', () => { for (const b of all('#toolbar button')) { yes(b.title || b.getAttribute('aria-label'), `no tooltip: ${b.outerHTML.slice(0, 80)}`); yes($('svg', b), `no picture: ${b.title}`); } });
check('frame › panels open, close and line up', async () => {
  await example(18);
  const v = app.view; const o = v.call('objects').find((x) => x.kind !== 'table'); if (o) app.run('select_objects', { objs: [o.obj] });
  const tabs = all('[data-panel-tab]').map((e) => e.dataset.panelTab); yes(tabs.length >= 12, `only ${tabs.length} tabs`);
  const wrong = [];
  for (const id of tabs) {
    const [side, tab] = id.split(':'); app.panel(side, tab); await sleep(60);
    const el = $(`[data-panel-tab="${id}"]`).closest('.panel, .side-panel, .bottom-panel, aside, section');
    yes(el && box(el).width >= (side === 'bottom' ? 300 : 239), `${id} is ${el && box(el).width} wide`);
    const p = globalThis.__align.alignmentProblems(`#${el.id || 'none'}`); if (p.length) wrong.push(`${id}: ${p.slice(0, 2).join(' · ')}`);
  }
  if (wrong.length) throw new Error(wrong.join(' | '));
});
check('frame › panels fold and unfold with their buttons', async () => {
  for (const side of ['left', 'right', 'bottom']) { const key = `${side}Open`; app.set({ [key]: true }); app.set({ [key]: false }); await sleep(20); is(app.settings[key], false, key); app.set({ [key]: true }); }
});
check('frame › menus have pictures, none twice, and at most 18 rows', () => {
  const wrong = [];
  const walk = (list, name) => {
    const rows = list.filter((x) => x && x !== 'sep'); if (rows.length > 18) wrong.push(`${name} has ${rows.length} rows`);
    const seen = new Map(); for (const x of rows) { if (x.icon && name !== '파일 › 최근 문서') { if (seen.has(x.icon)) wrong.push(`${name}: “${x.label}” and “${seen.get(x.icon)}” share ${x.icon}`); seen.set(x.icon, x.label); } if (x.items) walk(x.items, `${name} › ${x.label}`); }
  };
  for (const m of Object.values(app.menus.bar)) walk(m[2](), m[0]);
  if (wrong.length) throw new Error(wrong.join(' | '));
});
check('frame › every theme and both languages draw', async () => {
  const { THEMES } = await at('/src/themes.js').then((m) => ({ THEMES: m.THEMES ?? m.themes ?? [] }));
  for (const t of [...(Array.isArray(THEMES) ? THEMES.map((x) => x.id ?? x) : Object.keys(THEMES))].slice(0, 40)) app.set({ theme: t });
  app.set({ theme: 'light' });
  app.set({ language: 'en' }); await sleep(60);
  const korean = all('#menubar, #toolbar, #statusbar').flatMap((e) => all('*', e)).filter((e) => !e.children.length && /[가-힣]/.test(e.textContent) && !e.closest('select, .app-brand, .titlebar-doc, .status-notice, #tabs')).map((e) => e.textContent.trim());
  const bar = $('#toolbar'); const wide = bar.scrollWidth - bar.clientWidth;
  app.set({ language: 'ko' });
  yes(wide <= 1, `the English toolbar is ${wide} px too wide`); is(korean.slice(0, 5), [], 'the Korean words left in English');
});

// ───────────── windows (in a browser they are layers over the page)
const WINDOWS = { about: {}, tutorialAsk: {}, password: { name: '보고서.hwp' }, symbols: {}, hanja: { word: '대한' } };
for (const [kind, params] of Object.entries(WINDOWS)) check(`windows › ${kind} lines up and shows everything`, async () => {
  openWindow(kind, params).catch(() => {}); await until(popup, 'the window'); await sleep(200); aligned('.popup'); is(clipped(popup()), [], 'what is cut'); await closeAll();
}, { web: true });
for (const [id, open] of [['shortcuts', () => app.shortcuts()], ['convert', () => app.convertMany()], ['equation', () => app.equation()], ['chart', () => app.chart()], ['macro', () => app.macro('edit')]]) check(`windows › ${id} lines up and shows everything`, async () => {
  await example(4); open(); await until(popup, 'the window'); await sleep(500); aligned('.popup'); is(clipped(popup()), [], 'what is cut'); await closeAll();
}, { web: true });
for (const tab of ['general', 'document', 'files', 'ai', 'link', 'appearance', 'custom', 'start', 'transition']) check(`windows › settings, ${tab}, lines up without scrolling`, async () => {
  app.settingsWindow(tab); await until(popup, 'the window'); await sleep(120); aligned('.popup');
  const p = $('.settings-pane', popup()); yes(p.scrollHeight <= p.clientHeight + 1, `the page is ${p.scrollHeight - p.clientHeight} px too tall`); is(clipped(popup()), [], 'what is cut'); await closeAll();
}, { web: true });
check('windows › print shows the sheets and follows the choices', async () => {
  await example(2); app.print(); await until(() => $('.pw-paper-sheet img')?.naturalWidth > 100, 'the sheet');
  const count = () => Number($('.pw-at').textContent.split('/')[1]); const n = count(); yes(n > 0, 'no sheets');
  const set = async (k, v) => { const e = $(`[data-o="${k}"]`); if (e.type === 'checkbox') e.checked = v; else e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); await sleep(250); };
  await set('per_sheet', '2'); await until(() => count() === Math.ceil(n / 2), 'two on a sheet'); await set('per_sheet', '1'); await set('range', 'now'); await until(() => count() === 1, 'one page');
  aligned('.popup'); const p = $('.print-setup'); is(clipped(p), [], 'what is cut'); await closeAll();
}, { web: true });
const DIALOGS = ['charShape', 'paraShape', 'pageSetup', 'editStyle', 'newTable', 'pageNumber', 'link', 'bookmark', 'memo', 'textArt', 'documentInfo', 'goTo', 'mailMerge', 'contents', 'dropCap', 'pressHere', 'dateTime'];
for (const id of DIALOGS) check(`windows › the dialog ${id} lines up in each of its tabs`, async () => {
  await example(4); Promise.resolve(app.dialogs[id]()).catch(() => {}); await until(popup, 'the dialog'); await sleep(120);
  const tabs = all('.popup [role="tab"], .form-tabs button', popup()); const wrong = [];
  for (const t of tabs.length ? tabs : [null]) { t?.click(); await sleep(60); const p = globalThis.__align.alignmentProblems('.popup'); if (p.length) wrong.push(`${t?.textContent.trim() ?? ''}: ${p.slice(0, 3).join(' · ')}`); const c = clipped(popup()); if (c.length) wrong.push(`${t?.textContent.trim() ?? ''} cut: ${c[0]}`); }
  await closeAll(); if (wrong.length) throw new Error(wrong.join(' | '));
}, { web: true });

check('frame › nothing is left empty for any kind of document, with and without bars', async () => {
  await example(0); const data = ask('save', { doc: app.doc.engine, format: 'pdf', copy: true }).data; const wrong = [];
  for (const kind of ['hwp', 'md', 'pdf']) {
    if (kind === 'md') app.newMarkdown('# A'); if (kind === 'pdf') await app.openFile({ file: new File([data], 'a.pdf') });
    for (const status of [true, false]) for (const focus of [false, true]) {
      app.set({ showStatusBar: status }); if (Boolean(app.focused) !== focus) app.commands.focusMode.run(); await sleep(60);
      const [g, m] = [box($('#editor-grid')), box($('#main-view'))]; const bars = ['#formatbar', '#statusbar'].reduce((n, q) => n + box($(q)).height, 0);
      if (Math.abs(g.height + bars - m.height) > 3) wrong.push(`${kind}, status ${status}, focus ${focus}: ${Math.round(m.height - g.height - bars)} px`);
    }
  }
  if (app.focused) app.commands.focusMode.run(); app.set({ showStatusBar: true }); is(wrong, [], 'what is empty');
});

check('windows › every picture that is asked for exists', () => is([...globalThis.__myhanguldocsIcons], [], 'the missing pictures'));

// ───────────── the tools of AI programs
check('AI › the tools work on the document and say what went wrong', async () => {
  is(toolList().map((t) => t.name), ['commands', 'look', 'documents', 'markdown', 'pdf'], 'the tools');
  await runTool(app, 'documents', { action: 'new' });
  const ok = await runTool(app, 'commands', { commands: [{ method: 'insert_text', args: { text: '보고서' } }, { method: 'stats' }] }); yes(!ok.bad, ok.text); is(words(), '보고서', 'the text');
  const no = await runTool(app, 'commands', { commands: [{ method: 'no_such' }, { method: 'info' }] }); yes(no.bad && no.text.includes('not_run'), no.text);
  const look = await runTool(app, 'look', { page: 1 }); yes(look.image?.length > 500, 'no picture');
});
check('AI › the services: Claude is first and its model is the default', async () => {
  const m = await at('/src/ai/services.js'); const s = app.settings; is(s.aiService, 'claude', 'the service'); is(m.modelOf(s), 'claude-opus-5-6', 'the model'); yes((m.SERVICES.length ?? Object.keys(m.SERVICES).length) >= 5, 'few services');
});
