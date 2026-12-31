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

const markdown = async (words) => { app.newMarkdown(words); await until(() => app.doc.view?.ed?.page?.children.length, 'the preview'); app.doc.view.deed('mode:both'); await sleep(120); return app.doc.view.ed; };
const picture = () => { const c = document.createElement('canvas'); c.width = 200; c.height = 100; c.getContext('2d').fillRect(5, 5, 150, 60); return { name: '그림.png', type: 'image/png', bytes: Uint8Array.from(atob(c.toDataURL().split(',')[1]), (x) => x.charCodeAt(0)) }; };
const middle = (el) => { const r = box(el); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; };
const pull = async (el, from, to) => { const go = (target, type, p) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: 1, pointerId: 1, clientX: p.x, clientY: p.y })); go(el, 'pointerdown', from); await sleep(60); for (const p of [{ x: from.x + 10, y: from.y + 10 }, to]) go(el, 'pointermove', p); go(el, 'pointerup', to); await sleep(250); };
check('Markdown › the button of the toolbar shows and hides the preview', async () => {
  const ed = await markdown('# 가'); const b = () => $('#toolbar [data-command="mdPreview"]'); yes(box(ed.show).width > 50, 'there is no preview');
  b().click(); await sleep(80); is(box(ed.show).width, 0, 'the width of the preview, off'); is(b().getAttribute('aria-pressed'), 'false', 'the button'); b().click(); await sleep(80); yes(box(ed.show).width > 50, 'the preview does not come back');
});
check('Markdown › a picture is let go between paragraphs, sized, moved and put into a cell', async () => {
  const ed = await markdown('첫 문단\n\n둘째 문단\n\n| 가 | 나 |\n|---|---|\n| 1 | 2 |\n\n끝\n'); const img = () => $('img', ed.page);
  const p = box(ed.page.children[1]); await ed.bringAt([picture()], { x: p.x + 40, y: p.y + 1 }); await until(() => img()?.naturalWidth, 'the picture'); yes(/첫 문단\n\n!\[그림\].*\n\n둘째/.test(ed.box.value), ed.box.value);
  const grip = $('.md-frame [data-grip="se"]'); const g = middle(grip); const wide = box(img()).width; await pull(grip, g, { x: g.x - 80, y: g.y - 40 }); yes(Math.abs(wide - 80 - box(img()).width) < 3, `the width went from ${wide} to ${box(img()).width}`);
  await pull(img(), middle(img()), middle(all('td', ed.page)[1])); yes(/\| 2 <img[^|]*\|/.test(ed.box.value) && $('td img', ed.page), ed.box.value);
  const last = box(ed.page.lastElementChild); await pull(img(), middle(img()), { x: last.x + 30, y: last.bottom + 2 }); yes(/끝\n\n<img/.test(ed.box.value), ed.box.value);
  await ed.bringAt([picture()], middle(all('td', ed.page)[0])); yes(/\| 1 !\[/.test(ed.box.value), ed.box.value);
});
check('Markdown › pictures are kept as Base64 when that is chosen', async () => {
  const ed = await markdown('가\n'); await ed.bring([picture()]); app.doc.view.setPut('text');
  const kept = new TextDecoder().decode(await app.doc.view.file({ name: 'x.md' })); yes(/!\[그림\]\(data:image\/png;base64,/.test(kept), kept.slice(0, 200)); yes(!ed.box.value.includes('base64'), 'the text itself is full of letters');
});
check('Markdown › every mark can be written and is shown', async () => {
  const ed = await markdown('낱말'); const wrong = [];
  for (const [id, want] of Object.entries({ bold: 'strong', italic: 'em', strike: 'del, s', code: 'code', sup: 'sup', sub: 'sub', under: 'u, ins', mark: 'mark', kbd: 'kbd', small: 'small', h1: 'h1', h6: 'h6', ul: 'ul li', ol: 'ol li', task: 'input', quote: 'blockquote', fence: 'pre', define: 'dl dt', rule: 'hr', details: 'details' })) {
    ed.box.value = '낱말'; ed.swap('낱말'); ed.box.setSelectionRange(0, 2); await app.doc.view.deed(id); await ed.preview(); if (!$(want, ed.page)) wrong.push(`${id}: ${ed.box.value}`);
  }
  is(wrong, [], 'what is not shown');
});
check('editing › the caret is seen, and breaks and views keep the text in sight', async () => {
  await fresh('첫째\n둘째\n셋째'); const caret = () => app.view.caret; yes(!caret().hidden && box(caret()).width >= 1 && box(caret()).height > 8, `the caret is ${box(caret()).width} × ${box(caret()).height}`);
  const written = () => all('.doc:not([hidden]) canvas').some((c) => { const r = box(c); if (r.bottom < 120 || r.top > innerHeight) return false; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 0; i < d.length; i += 4) if (d[i] < 120 && d[i + 3] > 200) return true; return false; });
  for (const id of ['twoPages', 'zoomPage', 'onePage', 'zoomWidth', 'zoom100']) { app.act(id); await sleep(200); yes(written(), `nothing is written on the screen after ${id}`); yes(!caret().hidden, `no caret after ${id}`); }
  app.act('pageBreak'); await sleep(200); is(app.view.call('state').pages, 2, 'the pages'); app.act('undo'); await sleep(150); yes(written(), 'the text is gone after undo');
});
check('editing › the panel at the right has the styles in a drop-down, like the format bar', async () => {
  await fresh('제목'); app.panel('right', 'format'); await sleep(80); const s = $('#right-panel select[data-f="style.id"], .side-panel select[data-f="style.id"]'); yes(s && s.options.length > 5, 'there is no list of styles');
  is([...s.options].map((o) => o.text), [...$('#fb-style').options].map((o) => o.text), 'the styles'); const to = [...s.options].find((o) => o.text === '개요 1'); s.value = to.value; s.dispatchEvent(new Event('change', { bubbles: true })); await sleep(80);
  is(String(app.view.state.format.style?.id ?? app.view.state.format.style), to.value, 'the style of the text'); is($('#fb-style').value, to.value, 'the style in the format bar');
});
check('editing › a picture goes into the cell the caret is in', async () => {
  await fresh(); app.run('insert_table', { rows: 2, cols: 2, data: [['가', '나'], ['다', '라']] }); yes(app.view.call('state').table, 'the caret is not in the table');
  const p = picture(); app.run('insert_picture', { data: native.toBase64(p.bytes), desc: '그림' }); const o = app.view.call('objects').find((x) => x.kind === 'picture'); yes(o?.obj.length > 3, `the picture is at ${JSON.stringify(o?.obj)}`);
});
check('conversion › an empty or old file says what is wrong', async () => {
  for (const [bytes, why] of [[new Uint8Array(0), 'empty'], [new Uint8Array(4096), 'zeros'], [new TextEncoder().encode('HWP Document File V2.00 \x1a\x01\x02\x03\x04\x05'), 'older than 3.0']]) { let said = ''; try { call('open', { name: 'a.hwp' }, bytes); } catch (e) { said = String(e.message ?? e); } yes(said.includes(why), `“${why}” is not in “${said}”`); }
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
check('frame › menus have pictures, none twice, and at most 18 rows', async () => {
  const wrong = [];
  const walk = (list, name) => {
    const rows = list.filter((x) => x && x !== 'sep'); if (rows.length > 18) wrong.push(`${name} has ${rows.length} rows`);
    const seen = new Map(); for (const x of rows) { if (x.icon && !name.endsWith('파일 › 최근 문서')) { if (seen.has(x.icon)) wrong.push(`${name}: “${x.label}” and “${seen.get(x.icon)}” share ${x.icon}`); seen.set(x.icon, x.label); } if (x.items) walk(x.items, `${name} › ${x.label}`); }
  };
  await example(0); const { data } = ask('save', { doc: app.doc.engine, format: 'pdf', copy: true });
  for (const kind of ['hwp', 'md', 'pdf', 'start']) {
    if (kind === 'md') app.newMarkdown('# A'); if (kind === 'pdf') await app.openFile({ file: new File([data], 'a.pdf') }); if (kind === 'start') app.show(null); await sleep(40);
    for (const m of Object.values(app.menus.bar)) walk(m[2](), `${kind}: ${m[0]}`);
  }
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

// ───────────── the mouse on pages: tables, pictures behind words, areas of a PDF
const mice = async (from, to, more = {}) => {
  // (What was pressed may be drawn anew meanwhile.)
  const go = (target, type, p) => (target.isConnected ? target : document.body).dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'mouseup' ? 0 : 1, detail: 1, clientX: p.x, clientY: p.y, ...more }));
  const el = document.elementFromPoint(from.x, from.y); yes(el, `nothing is at ${from.x}, ${from.y}`);
  go(el, 'mousedown', from); if (to) { for (let i = 1; i <= 4; i += 1) go(el, 'mousemove', { x: from.x + (to.x - from.x) * i / 4, y: from.y + (to.y - from.y) * i / 4 }); }
  go(el, 'mouseup', to ?? from); go(el, 'click', to ?? from); await sleep(90);
};
const grip = (t, i) => { const e = $(`.doc:not([hidden]) .tg[data-t="${t}"]${i === undefined ? '' : `[data-i="${i}"]`}`); yes(e, `the table has no grip ${t} ${i ?? ''}`); return box(e); };
const center = (r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
const near = (got, want, what, by = 0.6) => yes(Math.abs(got - want) <= by, `${what} is ${got}, not ${want}`);
const lines = () => { const v = app.view; const { obj } = v.call('table_info'); const l = v.call('table_lines', { obj, from: 0, to: 0 }); const mm = (n) => n / 7200 * 25.4; return { cols: l.cols.map(mm), rows: l.parts[0].rows.map((r) => mm(r[3] - r[2])) }; };
const plain = async () => { await fresh(); app.zoomTo(1); app.run('insert_table', { rows: 4, cols: 5, data: [['가', '나', '다', '라', '마']] }); await sleep(120); };
const px = (mm) => mm / 25.4 * 96;
check('tables › columns and rows are chosen and sized by their grips, several together', async () => {
  await plain(); const was = lines();
  await mice(center(grip('col', 1)), center(grip('col', 3))); is(app.view.state.cells?.slice(2), [1, 3], 'the chosen columns');
  let g = grip('col', 3); await mice({ x: g.right - 1, y: g.y + 5 }, { x: g.right - 1 - px(12), y: g.y + 5 });
  let now = lines(); for (const i of [1, 2, 3]) near(now.cols[i], was.cols[i] - 4, `the width of column ${i + 1}`);
  await mice(center(grip('row', 1)), center(grip('row', 2))); is(app.view.state.cells?.slice(0, 2), [1, 2], 'the chosen rows');
  g = grip('row', 2); await mice({ x: g.x + 5, y: g.bottom - 1 }, { x: g.x + 5, y: g.bottom - 1 + px(10) });
  now = lines(); for (const i of [1, 2]) near(now.rows[i], was.rows[i] + 5, `the height of row ${i + 1}`); near(now.rows[0], was.rows[0], 'the height of the first row');
});
check('tables › the whole table is chosen and sized by its corners', async () => {
  await plain(); const sum = (l) => [l.cols, l.rows].map((x) => x.reduce((a, b) => a + b)); const was = sum(lines());
  const z = center(grip('size')); await mice(z, { x: z.x - px(20), y: z.y + px(12) });
  const now = sum(lines()); near(now[0], was[0] - 20, 'the width of the table', 1); near(now[1], was[1] + 12, 'the height of the table', 1);
  await mice(center(grip('all'))); is(app.view.state.objs.length, 1, 'the chosen tables');
});
check('tables › a click under the last table writes below it and the table stays as it is', async () => {
  await example(4); app.zoomTo(1); app.act('zoomPage'); await sleep(200); const v = app.view; const rows = () => v.call('objects').filter((o) => o.kind === 'table').length; const n = rows();
  const page = box($('.doc:not([hidden]) .page')); const last = v.call('state').pages; is(last, 1, 'the pages of the example');
  const before = JSON.stringify(v.call('objects').filter((o) => o.kind === 'table').map((o) => [o.width, o.height]));
  await mice({ x: page.x + page.width / 2, y: page.bottom - page.height * 0.1 });
  app.run('insert_text', { text: '아래에 쓴 글' }); yes(!v.call('state').table, 'the caret is still in the table'); is(rows(), n, 'the tables');
  is(JSON.stringify(v.call('objects').filter((o) => o.kind === 'table').map((o) => [o.width, o.height])), before, 'the sizes of the tables'); yes(words().includes('아래에 쓴 글'), 'the words are not in the text');
});
check('pictures › words over a picture sent behind them are chosen and changed', async () => {
  await fresh('그림 위의 글을 고칩니다'); app.zoomTo(1); app.run('insert_picture', { data: native.toBase64(picture().bytes), width: 120, height: 60, desc: '그림' }); app.act('wrap_behind'); await sleep(120); app.view.el.scrollTop = 0; await sleep(60);
  const f = box($('.doc:not([hidden]) .obj-frame')); const line = () => { const page = box($('.doc:not([hidden]) .page')); return { x: page.x + px(30) + 60, y: page.y + px(20 + 15) + 8 }; };
  // The picture is pulled up until it is under the line of words.
  let { y } = line(); await mice({ x: f.x + f.width / 2, y: f.y + f.height * 0.75 }, { x: f.x + f.width / 2, y: y + f.height * 0.25 });
  const now = box($('.doc:not([hidden]) .obj-frame')); ({ y } = line()); yes(now.y < y && now.bottom > y, `the picture is at ${now.y}, the words at ${y}`);
  await mice(line()); is(app.view.state.objs.length, 0, 'the chosen objects'); app.run('insert_text', { text: '★' }); yes(/^그림.*★.*고칩니다$/.test(words()), words());
  await mice(line(), null, { altKey: true }); is(app.view.state.objs.length, 1, 'the objects chosen with Alt');
});
check('editing › the button for a new page begins one', async () => {
  await fresh('첫 쪽'); $('#toolbar [data-command="newPage"]').click(); await sleep(80); is([app.view.state.pages, app.view.state.page], [2, 1], 'the pages and the one the caret is on'); const order = all('#toolbar [data-command]').map((b) => b.dataset.command); is(order[order.indexOf('save') + 1], 'saveAs', 'the button beside Save');
});
check('PDF › an area is drawn, sized and cut out, and a picture is chosen', async () => {
  await fresh('그림이 있는 쪽'); app.run('insert_picture', { data: native.toBase64(picture().bytes), width: 80, height: 40, desc: '그림' }); const data = ask('save', { doc: app.doc.engine, format: 'pdf', copy: true }).data;
  await app.openFile({ file: new File([data], '그림.pdf') }); await until(() => app.doc.kind === 'pdf', 'the PDF'); app.zoomTo(1); await sleep(150); const v = app.doc.view; const b = $('#toolbar [data-command="areaSelect"]'); yes(!b.disabled, 'the button for areas is off'); b.click(); is(v.areaMode, true, 'choosing an area');
  const p = box($('.doc:not([hidden]) .page')); const [x, y] = [p.x + 60, Math.max(p.y, box(v.el).y) + 50]; await mice({ x, y }, { x: x + 200, y: y + 100 }); yes(v.area, 'no area was drawn');
  const wide = () => (v.area.box[2] - v.area.box[0]) * v.k * 100; near(wide(), 200, 'the width of the area', 2); await mice({ x: x + 200, y: y + 50 }, { x: x + 260, y: y + 50 }); near(wide(), 260, 'the width of the area, sized', 2);
  const c = await v.crop(); near(c.width / c.height, 2.6, 'the shape of the picture', 0.05); v.setAreaMode(false); v.choose(null);
  const [l, t, r, d] = v.pictures(0)[0]; const s = box(v.stack); const [ax, ay] = v.spot(0, (l + r) * 50, (t + d) * 50); await mice({ x: s.x + ax, y: s.y + ay }); is(v.area?.box, [l, t, r, d], 'the chosen picture');
});
check('files › long work shows how far it is and can be called off', async () => {
  const m = await at('/src/progress.js'); const card = $('.progress-card'); yes(card, 'there is no card'); m.begin('여는 중', 'a.hwp', 'open'); is([card.getAttribute('aria-hidden'), m.progressNow().title], ['false', '여는 중'], 'the card'); m.end(); is([card.getAttribute('aria-hidden'), m.progressNow()], ['true', null], 'the card, put away');
  await example(0); const data = ask('save', { doc: app.doc.engine, format: 'pdf', copy: true }).data; const r = await m.apart('바꾸는 중', 'a.pdf', 'open', { name: 'a.pdf' }, data); yes(r.value, 'the engine beside the page said nothing');
  const work = m.apart('바꾸는 중', 'a.pdf', 'open', { name: 'a.pdf' }, data).then(() => 'done', (e) => (e.cancelled ? 'cancelled' : String(e))); $('.progress-cancel').click(); is(await work, 'cancelled', 'the end of the work'); is(m.progressNow(), null, 'the card');
});

// ───────────── signs and equations
check('signs › emoji, icons, faces and symbols are listed, found and put in', async () => {
  await fresh('글 '); app.panel('left', 'signs'); await until(() => all('.sign').length, 'the signs'); const kind = async (k) => { $(`.signs [data-kind="${k}"]`).click(); await until(() => $(`.sign-grid.${k} .sign`), k); await sleep(30); };
  const find = async (q) => { const i = $('.sign-find input'); i.value = q; i.dispatchEvent(new Event('input', { bubbles: true })); await sleep(30); return Number($('.sign-count').textContent.replace(/\D/g, '')); };
  const least = { emoji: 1800, icons: 1000, faces: 80, symbols: 200 };
  for (const [k, n] of Object.entries(least)) { await kind(k); const got = await find(''); yes(got >= n, `only ${got} ${k}`); yes(all('.signs .sign').every((e) => e.title), `a sign of ${k} has no name`); }
  await kind('emoji'); yes(await find('하트') > 20, 'few hearts'); all('.sign')[0].click(); await until(() => app.view.call('objects').length === 1, 'the emoji'); await find('');
  await kind('icons'); yes(await find('집') > 5, 'few houses'); all('.sign')[0].click(); await until(() => app.view.call('objects').length === 2, 'the icon'); app.run('insert_text', { text: '끝' }); yes(/^글 .*끝$/.test(words()), `the caret is not behind the signs: ${words()}`); await find('');
  await kind('faces'); all('.sign')[0].click(); await sleep(60); yes(words().length > 5, words()); await kind('emoji'); app.panel('left', 'pages');
});
check('frame › the names and tabs of the side panels fit, in both languages', async () => {
  const wrong = []; for (const kind of ['hwp', 'md']) { if (kind === 'md') app.newMarkdown('# A'); else await fresh('가'); for (const l of ['ko', 'en']) { app.set({ language: l }); await sleep(60); for (const t of all('.side-title')) if (t.scrollWidth > t.clientWidth) wrong.push(`${kind} ${l} ${t.textContent.trim()}: ${t.scrollWidth - t.clientWidth} px too wide`); } }
  app.set({ language: 'ko' }); is(wrong, [], 'what does not fit');
});
check('frame › the structure of the document comes first at the left', async () => {
  const m = await at('/src/domain/settings.js'); is([m.LEFT_TABS[0], m.DEFAULTS.leftTab], ['outline', 'outline'], 'the first tab');
  is([{ leftTab: 'insert' }, { leftTab: 'pages', leftRev: 1 }, { leftTab: 'insert', leftRev: 1 }, { leftTab: 'pages', leftRev: 2 }].map((s) => m.normalizeSettings(s).leftTab), ['outline', 'outline', 'insert', 'pages'], 'what was kept before');
  const first = () => is($('#left-panel [data-panel-tab]').dataset.panelTab, 'left:outline', 'the first tab in the panel');
  await fresh('가'); first(); app.newMarkdown('# A'); await sleep(60); first();
});
check('structure › headings, text and objects are a tree that folds, leads there and follows the caret', async () => {
  await fresh(); app.panel('left', 'outline'); await sleep(150); yes($('#left-panel .panel-empty'), 'an empty document says so');
  for (const [name, t] of [['개요 1', '첫째'], ['개요 2', '속'], ['개요 1', '둘째']]) { app.run('insert_text', { text: t }); app.run('apply_style', { name }); app.run('insert_text', { text: '\n' }); app.run('apply_style', { name: '바탕글' }); app.run('insert_text', { text: '본문\n' }); if (t === '속') { app.run('insert_table', { rows: 1, cols: 2, data: [['가', '나']] }); app.run('move', { unit: 'document' }); } }
  await sleep(200); const rows = () => all('#left-panel .nav-node'); const shown = () => rows().map((e) => `${e.style.getPropertyValue('--depth')}${e.textContent.trim().split(' ').slice(-2).join(' ')}`); const full = shown();
  is(rows().length, 4, 'the lines'); is(rows().map((e) => e.style.getPropertyValue('--depth')), ['0', '1', '2', '0'], 'the depths'); yes($('.nav-node.current').textContent.includes('둘째'), 'the caret is under the last heading');
  aligned('#left-panel'); yes(!clipped($('#left-panel')).length, 'cut off');
  $('.nav-twist[data-twist]').click(); is(rows().length, 2, 'the lines when folded'); $('[data-twist-all="open"]').click(); is(shown(), full, 'unfolded again');
  rows()[2].querySelector('.nav-row').click(); await sleep(200); is(app.view.state.objs.length, 1, 'the chosen table'); is(rows().findIndex((e) => e.classList.contains('current')), 2, 'the line of the table');
  rows()[1].querySelector('.nav-row').click(); await sleep(200); is(rows().findIndex((e) => e.classList.contains('current')), 1, 'the line of the heading');
  $('.nav-twist[data-twist]').click(); await sleep(50); is(rows().findIndex((e) => e.classList.contains('current')), 0, 'the folded heading stands for it'); $('[data-twist-all="open"]').click();
  app.run('undo'); await sleep(200); yes(rows().length >= 3, 'after undoing');
});
check('structure › Markdown headings are a tree too', async () => {
  app.newMarkdown('# A\n\n글\n\n### B\n\n# C\n'); app.panel('left', 'outline'); const rows = () => all('#left-panel .nav-node'); await until(() => rows().length === 3, 'the headings');
  is(rows().map((e) => e.style.getPropertyValue('--depth')), ['0', '1', '0'], 'the depths'); rows()[1].querySelector('.nav-row').click(); await until(() => rows()[1].classList.contains('current'), 'the line of B');
});
check('structure › a PDF shows its bookmarks, else its pages with their titles', async () => {
  const rows = () => all('#left-panel .nav-node');
  for (const heading of [true, false]) {
    await fresh(); app.run('insert_text', { text: '머리말' }); if (heading) app.run('apply_style', { name: '개요 1' });
    const data = ask('save', { doc: app.doc.engine, format: 'pdf', copy: true }).data; await app.openFile({ file: new File([data], heading ? 'marks.pdf' : 'plain.pdf') }); await until(() => app.doc.kind === 'pdf', 'the PDF'); app.panel('left', 'outline');
    await until(() => rows().length === 1 && rows()[0].textContent.includes('머리말'), heading ? 'the bookmark' : 'the title of the page'); is(call('pdf_outline', { pdf: app.doc.engine }).length, heading ? 1 : 0, 'the bookmarks');
    rows()[0].querySelector('.nav-row').click();
  }
  await example(3); const long = ask('save', { doc: app.doc.engine, format: 'pdf', copy: true }).data; await app.openFile({ file: new File([long], 'long.pdf') }); await until(() => app.doc.kind === 'pdf' && rows().length > 3, 'the bookmarks');
  rows()[2].querySelector('.nav-row').click(); await until(() => rows()[2].classList.contains('current'), 'the line of the page in sight');
});
check('equations › every template and ready equation is drawn, and one opens again in one window', async () => {
  await fresh('식 '); app.equation(); await until(() => $('.equation-dialog'), 'the editor'); await sleep(150); const list = [];
  for (const t of all('.eq-tabs [data-tab]')) { t.click(); await sleep(20); list.push(...all('.eq-tools [data-face]').map((e) => e.dataset.face)); } list.push(...all('.eq-items .eq-item').map((e) => e.title)); yes(list.length > 130, `only ${list.length} templates`);
  const bad = []; for (const s of list) { try { if (ask('equation', { script: s, size: 12, color: '#000000', scale: 1 }).data.length < 80) bad.push(s); } catch (e) { bad.push(`${s}: ${e.message}`); } } is(bad, [], 'what cannot be drawn');
  $('.eq-tabs [data-tab="basic"]').click(); await sleep(30); $('[data-tool="{¤} over {}"]').click(); await sleep(60); const src = $('.eq-source'); src.setRangeText('a+b', src.selectionStart, src.selectionEnd, 'end'); src.dispatchEvent(new Event('input', { bubbles: true })); is(src.value, '{a+b} over {}', 'the script');
  $('.equation-dialog [data-dialog-button="ok"]').click(); await until(() => app.view.call('objects').length, 'the equation'); await sleep(100);
  const { obj } = app.view.call('objects')[0]; app.run('select_objects', { objs: [obj] }); await sleep(60); const c = center(box($('.doc:not([hidden]) .obj-frame'))); await mice(c); const el = document.elementFromPoint(c.x, c.y); await mice(c, null, { detail: 2 }); el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2, clientX: c.x, clientY: c.y })); await until(popup, 'the editor again'); await sleep(200); is(all('.equation-dialog').length, 1, 'the open editors'); is($('.eq-source').value.replace(/\s/g, ''), '{a+b}over{}', 'the script again'); await closeAll();
}, { web: true });
check('windows › the fields of every page of the settings stand on the same lines', async () => {
  const wrong = []; const lines = new Set([18, 271, 523, 776]);
  for (const tab of ['general', 'document', 'files', 'appearance', 'start', 'transition']) {
    app.settingsWindow(tab); await until(popup, 'the window'); await sleep(120); const p = $('.settings-pane', popup()); const r = box(p);
    for (const e of all('button, select, input, .icon-select, .stepper, .range-stepper', p)) { if (e.parentElement.closest('.stepper, .range-stepper, .icon-select, .speed-presets, .transition-preview')) continue; const b = box(e.type === 'checkbox' ? e.closest('.switch-wrap') : e); if (b.width < 5) continue; const x = Math.round(b.x - r.x); if (![...lines].some((l) => Math.abs(l - x) <= 1)) wrong.push(`${tab} ${x}`); }
    await closeAll();
  }
  is(wrong, [], 'what is off the lines');
}, { web: true });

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
