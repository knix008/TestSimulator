// The checks of the page: names() and run(i), called one by one by `cargo xtask test` in a headless browser
// and in the desktop program, each against the real server or program and the real typesetting engine.
// test/align.js (globalThis.__align) measures how buttons and rows line up.
const at = (path) => import(new URL(path, location.origin).href);
const { call, ask } = await at('/src/engine.js');
const native = await at('/src/platform/native.js');
const { ask: desk } = await at('/src/platform/backend.js');
const { openWindow } = await at('/src/windows.js');
const { TEXT, MATH, SIGNS } = await at('/src/inserts.js');
const { runTool, toolList } = await at('/src/ai/tools.js');
globalThis.__mylatexIcons ??= new Set();
const app = globalThis.__app;
app.set({ transition: 'none', language: 'ko', theme: 'light', buildOn: 'off', previewOn: true, previewPlace: 'beside' });

const $ = (q, el = document) => el.querySelector(q);
const all = (q, el = document) => [...el.querySelectorAll(q)];
const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });
async function until(what, name, ms = 10000) { const end = Date.now() + ms; for (;;) { const v = await what(); if (v) return v; if (Date.now() > end) throw new Error(`waited too long for ${name}`); await sleep(25); } }
const is = (got, want, what = 'the value') => { const [a, b] = [JSON.stringify(got), JSON.stringify(want)]; if (a !== b) throw new Error(`${what} is ${a?.slice(0, 400)}, not ${b?.slice(0, 400)}`); };
const yes = (v, what) => { if (!v) throw new Error(what); };
const box = (el) => el.getBoundingClientRect();
const text = () => app.view.text();
const problems = (selector, more) => globalThis.__align.alignmentProblems(selector, more);
const aligned = (selector, more) => { const p = problems(selector, more); if (p.length) throw new Error(`${p.length} out of line: ${p.slice(0, 6).join(' · ')}`); };
const popup = () => all('.popup').at(-1);
async function closeAll() { for (let i = 0; i < 5 && popup(); i += 1) { const b = $('.popup-close, [data-dialog-button="cancel"], [data-dialog-button="close"]', popup()); if (b) b.click(); else document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await sleep(60); } yes(!popup(), 'a window stays open'); }
/** Nothing is pushed out of a box that cannot scroll. */
function clipped(root) {
  const out = [];
  for (const el of all('*', root)) { const cs = getComputedStyle(el); if (cs.overflowX === 'hidden' && cs.textOverflow !== 'ellipsis' && el.scrollWidth > el.clientWidth + 2 && box(el).width > 30 && !el.closest('svg, canvas, .page, .pages, .cm-editor')) out.push(`${el.className || el.tagName} ${el.scrollWidth}>${el.clientWidth}`); }
  return out;
}

// ───────────── projects the checks work on. One per template; every check begins with the texts it needs.
const made = new Map(); const KO = '\\documentclass[11pt,a4paper]{article}\n\\usepackage[hangul]{kotex}\n';
const doc = (body, head = '') => `${KO}${head}\n\\begin{document}\n${body}\n\\end{document}\n`;
/** The project `name`, made once from a template and shown again with its text. */
async function project(sample = '', language = 'ko') {
  const key = `${sample || 'plain'}-${language}`; let m = made.get(key);
  if (!m || !app.docs.includes(m.doc)) { const d = await app.newProject('', { sample, name: `check ${key}`, language, title: '', author: '' }); yes(d, `the project ${key} was not made`); m = { doc: d }; await until(() => !d.view.readOnly, 'the editor'); m.text = d.view.text(); made.set(key, m); }
  app.show(m.doc); if (m.doc.view.text() !== m.text) { m.doc.view.replace(m.text); app.learn(m.doc); } await sleep(20); return app.project;
}
/** A plain article with this body; the caret where ‸ is. */
async function write(body, head) {
  await project(); let t = body.includes('\\documentclass') ? body : doc(body, head); const p = t.indexOf('‸'); t = t.replace('‸', ''); const q = t.indexOf('‸'); t = t.replace('‸', '');
  app.view.replace(t); app.learn(app.doc); const a = Math.max(0, p); app.view.cm.dispatch({ selection: { anchor: a, head: q < 0 ? a : q } }); app.view.focus(); await sleep(30);
}
const typeset = async (options) => { await until(() => !app.project.busy, 'the typesetting before', 60000); const r = await app.build({ quiet: true, ...options }); yes(r, 'nothing was typeset'); return r; };
const errors = (r) => r.notes.filter((n) => n.level === 'error').map((n) => `${n.file}:${n.line} ${n.text}`);
const pdfText = () => ask('pdf_text', { pdf: app.pdfNow().id }).value;

const CHECKS = []; const check = (name, fn, { web = false } = {}) => CHECKS.push({ name, fn, web });
export const names = () => CHECKS.map((c) => c.name);
export async function run(i) {
  const c = CHECKS[i];
  if (c.web && native.desktop) return { skipped: 'windows are separate on the desktop' };
  const start = performance.now();
  try { await c.fn(); return { ok: true, ms: performance.now() - start }; } catch (error) { if (!native.desktop) await closeAll().catch(() => {}); return { ok: false, ms: performance.now() - start, reason: String(error?.message ?? error).slice(0, 900) }; }
}

// ───────────── the start page
check('start page › shows forty samples with pictures, in full rows', async () => {
  app.show(null); await sleep(120);
  const cards = all('#start-page [data-start="sample"]'); is(cards.length, 48, 'the number of samples');
  const grids = [...new Set(cards.map((c) => c.parentElement))]; for (const g of grids) { const rows = new Map(); for (const c of [...g.children].filter((x) => box(x).width)) { const y = Math.round(box(c).top); rows.set(y, (rows.get(y) ?? 0) + 1); } is(new Set(rows.values()).size, 1, 'the different lengths of rows'); }
  await until(() => all('#start-page img').every((i) => i.complete || i.loading === 'lazy'), 'the pictures'); for (const img of all('#start-page img')) yes(!img.complete || img.naturalWidth, `no picture: ${img.src}`);
});
check('start page › its tiles and buttons line up, in both languages', async () => { for (const l of ['ko', 'en']) { app.set({ language: l }); await sleep(80); aligned('#start-page .start-card'); } app.set({ language: 'ko' }); });
check('start page › a title and an author fit into every example', async () => {
  const wrong = []; const ends = (t) => { let deep = 0; for (let i = 0; i < t.length; i += 1) { if (t[i] === '\\') i += 1; else if (t[i] === '{') deep += 1; else if (t[i] === '}') deep -= 1; if (deep < 0) return i; } return deep; };
  for (const s of app.samples.samples) for (const l of ['ko', 'en']) {
    const main = async (given) => String((await app.sampleFiles(s.id, l, given)).find(([p]) => p === s.main)[1]); const was = await main({}); const now = await main({ title: '새 제목', author: '새 이름' });
    if (ends(now) !== ends(was) || /\\title[{[]/.test(was) && !now.includes('새 제목') || /\\author[{[]/.test(was) && !now.includes('새 이름') || (was.match(/\\thanks/g) ?? []).length !== (now.match(/\\thanks/g) ?? []).length) wrong.push(`${s.id}/${l}`);
  }
  is(wrong, [], 'the examples a title or an author breaks');
});
check('start page › papers for journals at home and abroad', async () => {
  const of = app.samples.samples.filter((s) => s.group === 'journal').map((s) => s.id); is(of, ['koreng', 'korhum', 'korconf', 'ieee', 'acm', 'elsevier', 'lncs', 'aps'], 'the formats');
  for (const [id, sign] of [['ieee', '{IEEEtran}'], ['acm', '{acmart}'], ['elsevier', '{elsarticle}'], ['lncs', '{llncs}'], ['aps', '{revtex4-2}'], ['koreng', '\\figcaption'], ['korhum', '참고 문헌'], ['korconf', 'twocolumn']]) yes(String((await app.sampleFiles(id, 'ko', {}))[0][1]).includes(sign), id);
});
check('printing › the printer button is on every toolbar and in the File menu', async () => {
  const there = (what) => { const b = $('#toolbar [data-command="print"]'); yes(b, `no button on the toolbar of ${what}`); yes(app.menus.bar.file[2]().some((x) => x.icon === 'print'), `not in the File menu of ${what}`); return b; };
  await project('article'); is(there('a document').disabled, false, 'the button of a document'); app.home(); await sleep(60); is(there('the start page').disabled, false, 'the button of the start page'); await app.show(app.docs[0]); await sleep(40);
});
check('printing › the start page prints the last document', async () => {
  await project('article'); app.home(); await sleep(60); act('print'); await until(() => $('.pw-paper-sheet img')?.naturalWidth > 100, 'the print window from the start page', 30000); await closeAll();
}, { web: true });
check('printing › the window has the printer, the page setup and a preview', async () => {
  await project('article'); app.print(); await until(() => $('.pw-paper-sheet img')?.naturalWidth > 100, 'the sheet', 30000);
  for (const k of ['copies', 'color', 'range', 'odd_even', 'reverse', 'paper', 'landscape', 'fit', 'center', 'per_sheet', 'booklet', 'border', 'watermark']) yes($(`.print-setup [data-o="${k}"]`)?.closest('.print-row').offsetHeight > 10, `${k} is not shown`); is(all('.print-setup [data-margin]').length, 4, 'the margins');
  const now = () => $('.pw-paper').textContent; const tall = now(); const e = $('[data-o="landscape"]'); e.value = 'wide'; e.dispatchEvent(new Event('change', { bubbles: true })); await until(() => now() !== tall && /297 × 210/.test(now()), 'the sheet on its side'); const n = $('[data-o="per_sheet"]'); n.value = '2'; n.dispatchEvent(new Event('change', { bubbles: true })); e.value = 'tall'; e.dispatchEvent(new Event('change', { bubbles: true })); await until(() => /210 × 297/.test(now()) && / 1$/.test($('.pw-at').textContent), 'two pages on an upright sheet'); await closeAll();
}, { web: true });
check('printing › a picture alone', async () => {
  const { picturePdf } = await at('/src/pictureview.js'); const c = document.createElement('canvas'); c.width = 300; c.height = 120; const i = new Image(); i.src = c.toDataURL(); const { call } = await at('/src/engine.js'); const p = call('open_pdf', {}, await picturePdf(i)); is(p.pages.length, 1, 'pages'); call('close_pdf', { pdf: p.pdf });
});
check('printing › the guide and the tutorial, as they come with the program and without their files', async () => {
  const h = await at('/src/help.js'); const fetched = globalThis.fetch;
  try {
    for (const [kind, language, missing] of [['guide', 'ko'], ['guide', 'en'], ['tutorial', 'ko'], ['tutorial', 'en'], ['tutorial', 'ko', true]]) {
      // The desktop answers with the start page when a file is missing.
      globalThis.fetch = (u, o) => (/\.pdf$/.test(String(u)) ? (missing ? Promise.resolve(new Response('<!DOCTYPE html>')) : fetched(u, o).then(async (r) => { if (!r.ok) throw new Error(`${u} is missing: cargo xtask guides`); return r; })) : fetched(u, o));
      await h.loadHelp(kind); h.printGuide(app, h.helpText(kind, language), 'x', language, kind); await until(() => $('.pw-paper-sheet img')?.naturalWidth > 100, `${kind} ${language}`, 40000); yes(/\/ ([4-9]|\d\d)$/.test($('.pw-at').textContent), `${kind} ${language}: ${$('.pw-at').textContent}`); await closeAll(); await sleep(50);
    }
  } finally { globalThis.fetch = fetched; }
}, { web: true });
check('start page › every subject fills its rows at every width', async () => {
  const wrong = []; const box = document.createElement('div'); box.className = 'start-card-samples'; box.innerHTML = '<div class="card-body"><div></div></div>'; document.body.append(box);
  try {
    for (const g of [null, ...app.samples.groups]) { const n = app.samples.samples.filter((s) => !g || s.group === g.id).length; const grid = box.firstChild.firstChild; grid.className = `template-grid template-all sample-grid n${n}`;
      for (const w of [1200, 900, 540, 400]) { box.firstChild.style.width = `${w}px`; const c = getComputedStyle(grid).gridTemplateColumns.split(' ').length; if (n % c) wrong.push(`${g?.id ?? 'all'}: ${n} in ${c} at ${w}`); } }
  } finally { box.remove(); }
  is(wrong, [], 'the rows with a gap');
});
check('start page › every sample has its files and pictures in both languages', async () => {
  const wrong = []; for (const s of app.samples.samples) for (const l of ['ko', 'en']) { const f = await app.sampleFiles(s.id, l, {}); if (f.length !== s.files.length || !f.some(([p, d]) => p === s.main && String(d).includes('\\documentclass'))) wrong.push(`${s.id} ${l}`); const r = await fetch(new URL(`/assets/thumbs/${s.id}-${l}.png`, location.origin)); if (!r.ok) wrong.push(`${s.id} ${l}: no picture`); }
  is(wrong, [], 'what is missing'); is(new Set(app.samples.samples.map((s) => s.group)).size, app.sampleGroups().length, 'the groups');
});
check('start page › a sample becomes a project with its title and author', async () => {
  const d = await app.newProject('', { sample: 'blank', name: '첫 문서', language: 'ko', title: '시험 & 문서', author: '홍길동' }); yes(d.view.text().includes('\\title{시험 \\& 문서}') && d.view.text().includes('\\author{홍길동}'), d.view.text().slice(0, 400)); await app.close(d);
});

// ───────────── writing
check('editing › typed words are taken back and come again', async () => { await write('‸'); app.view.insert('안녕하세요'); yes(text().includes('안녕하세요'), 'not written'); app.act('undo'); yes(!text().includes('안녕하세요'), 'not taken back'); app.act('redo'); yes(text().includes('안녕하세요'), 'did not come again'); });
check('editing › a chosen word gets a look, and gives it back', async () => {
  for (const [id, want] of [['bold', '\\textbf{낱말}'], ['italic', '\\textit{낱말}'], ['mono', '\\texttt{낱말}'], ['emph', '\\emph{낱말}']]) { await write('가 ‸낱말‸ 나'); app.act(`i_${id}`); yes(text().includes(`가 ${want} 나`), `${id}: ${text().slice(80, 200)}`); }
  await write('가 \\textbf{낱‸말} 나'); app.act('unwrap'); yes(text().includes('가 낱말 나'), text().slice(80, 200));
});
check('editing › every button of the insert, formula and sign lists puts something in', async () => {
  const wrong = []; let n = 0;
  for (const g of [...TEXT, ...MATH]) for (const e of g[3]) { if (e[5].act || e[5].deed) continue; await write('앞\n\n‸\n\n뒤'); const was = text(); app.insert(e); await app.lines; n += 1; if (text() === was) wrong.push(e[0]); await until(() => true, ''); }
  await write('‸'); for (const g of SIGNS) for (const s of g[3]) { const was = text(); app.sign(s); if (text() === was) wrong.push(s[0]); n += 1; } await app.lines;
  yes(n > 300, `only ${n}`); is(wrong, [], 'what does nothing');
});
check('editing › a package comes by itself with what needs it', async () => { await write('‸'); app.insert(TEXT.flatMap((g) => g[3]).find((e) => e[0] === 'columns')); await app.lines; yes(/\\usepackage\{multicol\}/.test(text()), text().slice(0, 200)); });
check('editing › headings go up and down', async () => { await write('\\section{하나‸}'); app.act('demote'); yes(text().includes('\\subsection{하나}'), text()); app.act('promote'); yes(text().includes('\\section{하나}'), text()); });
check('editing › a table gets and loses rows and columns', async () => {
  await write('\\begin{tabular}{lr}\n  가‸ & 1 \\\\\n  나 & 2 \\\\\n\\end{tabular}'); app.act('rowAdd'); is((text().match(/\\\\/g) ?? []).length, 3, 'the rows'); app.act('colAdd'); yes(/\\begin\{tabular\}\{[lrc]{3}\}/.test(text()), text()); app.act('colDrop'); app.act('rowDrop'); is((text().match(/\\\\/g) ?? []).length, 2, 'the rows at the end'); yes(/\\begin\{tabular\}\{[lrc]{2}\}/.test(text()), text());
});
check('editing › the properties change the text', async () => {
  await write('\\begin{figure}[htbp]\n  \\centering\n  \\caption{첫 ‸그림}\n  \\label{fig:a}\n\\end{figure}\n그림 \\ref{fig:a}'); app.panel('right', 'item'); const f = await until(() => all('#right-panel [data-f]').find((x) => x.value === '첫 그림'), 'the field of the caption'); f.value = '바꾼 그림'; f.dispatchEvent(new Event('change', { bubbles: true })); await sleep(80); yes(text().includes('\\caption{바꾼 그림}'), text());
  await app.renameLabel('fig:a', 'fig:b'); yes(text().includes('\\label{fig:b}') && text().includes('\\ref{fig:b}'), text());
});
check('editing › find and replace', async () => { await write('하나 둘 하나'); app.act('replace'); await sleep(60); const v = app.view; v.edits([{ from: v.text().indexOf('하나'), to: v.text().indexOf('하나') + 2, insert: '셋' }]); yes(text().includes('셋 둘 하나'), text()); yes($('#left-panel [data-panel-tab="left:find"][aria-selected="true"]'), 'the find panel is not shown'); });
check('editing › the source is tidied and its comments go', async () => { await write('\\begin{itemize}\n\\item 가\n\\end{itemize} % 말'); app.act('tidy'); yes(/\n\s+\\item 가/.test(text()), text()); });
check('editing › the structure lists the headings and goes to them', async () => {
  await write('‸\\section{하나}\n글\n\\subsection{둘}\n글\n\\section{셋}\n글'); app.panel('left', 'outline'); await sleep(400); const rows = all('#left-panel .panel-body *').filter((e) => !e.children.length && ['하나', '둘', '셋'].includes(e.textContent.trim())); is(rows.length, 3, 'the headings'); rows[2].click(); await sleep(80); yes(app.view.caret().text.includes('셋'), `the caret is on “${app.view.caret().text}”`);
});
check('editing › what is wrong is shown before typesetting', async () => { await write('\\ref{없는것}\n\\begin{itemize}\n'); await sleep(500); const l = app.problems().filter((x) => !x.engine).map((x) => x.code); yes(l.includes('no_label') && l.length >= 2, `only ${l}`); });

// ───────────── typesetting
check('typesetting › a Korean document becomes pages with its words in them', async () => { await write('안녕하세요, \\textbf{세계}!\n\\[ a^2+b^2=c^2 \\]'); const r = await typeset(); is(errors(r), [], 'the errors'); yes(r.ok, 'it failed'); yes(/안녕하세요/.test(pdfText()), pdfText().slice(0, 200)); await until(() => $('#preview-pane canvas, #preview-pane img'), 'the preview'); });
check('typesetting › the Korean package is put in when it is missing', async () => { await write('\\documentclass{article}\n\\begin{document}\n한글입니다.\n\\end{document}\n'); const r = await typeset(); is(errors(r), [], 'the errors'); yes(/kotex/.test(text()), text()); yes(/한글입니다/.test(pdfText()), pdfText().slice(0, 100)); });
check('typesetting › a mistake is named with its line, and going there works', async () => { await write('첫 줄\n\n\\없는명령 \\undefinedthing\n'); const r = await typeset(); const e = r.notes.find((n) => n.level === 'error'); yes(e, 'no error'); const at_ = text().slice(0, text().indexOf('\\undefinedthing')).split('\n').length; is(e.line, at_, 'the line'); app.panel('bottom', 'problems'); await sleep(80); app.view.cm.dispatch({ selection: { anchor: 0 } }); app.act('problemNext'); await sleep(120); is(app.view.caret().line, at_, 'the line of the caret'); });
check('typesetting › references, a bibliography and a table of contents settle', async () => {
  await project('article'); const r = await typeset(); is(errors(r), [], 'the errors'); yes(!/\?\?/.test(pdfText()), 'a reference is missing'); yes(app.pdfNow().pages.length ?? app.pdfNow().pages, 'no pages');
});
check('typesetting › an EPS picture is taken in and printed', async () => {
  const eps = new TextEncoder().encode('%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 120 60\n1 0 0 setrgbcolor 0 0 120 60 rectfill\n0 0 1 setrgbcolor 60 30 20 0 360 arc fill\nshowpage\n%%EOF\n');
  await write('그림\n\n‸'); const l = await app.takePictures([new File([eps], '도형 1.eps')].map((f) => (native.desktop ? { name: f.name, file: f } : { file: f }))); yes(/\.(eps|pdf)$/.test(l[0]), `the picture is ${l}`); app.putPictures(l); await app.lines; const r = await typeset(); is(errors(r), [], 'the errors');
  const png = ask('pdf_page', { pdf: app.pdfNow().id, page: 0, scale: 1 }).data; const b = await createImageBitmap(new Blob([png])); const c = new OffscreenCanvas(b.width, b.height).getContext('2d'); c.drawImage(b, 0, 0); const d = c.getImageData(0, 0, b.width, b.height).data; let red = 0; let blue = 0; for (let i = 0; i < d.length; i += 4) { if (d[i] > 200 && d[i + 1] < 60 && d[i + 2] < 60) red += 1; if (d[i] < 60 && d[i + 1] < 60 && d[i + 2] > 200) blue += 1; } yes(red > 2000 && blue > 500, `red ${red}, blue ${blue}`);
}, { web: true });
check('typesetting › the preview and the text find each other', async () => {
  await write('첫째\n\n둘째 문단입니다‸.\n\n셋째'); await typeset(); const p = app.project; yes(p.pdf?.sync, 'there is no map of the pages'); app.act('syncForward'); await sleep(150);
  app.view.cm.dispatch({ selection: { anchor: 0 } }); const page = $('#preview-pane .page'); const r = box(page); let line = 0; for (let y = 0.1; y < 0.3 && !line; y += 0.01) { await app.syncBack(0, 200, 842 * y); if (/째/.test(app.view.caret().text)) line = app.view.caret().line; } yes(r.width > 100 && line > 4, `the line is ${line}`);
});
check('typesetting › the preview is switched off and on', async () => { await write('가'); for (const want of [0, 1]) { $('#toolbar [data-command="preview"]').click(); await sleep(200); is($('#preview-pane').offsetWidth > 100, Boolean(want), 'the preview is seen'); } });
check('typesetting › it stops when asked', async () => { await write('\\newcount\\n\\loop\\advance\\n by 1 \\ifnum\\n>0 \\n=1 \\repeat'); const work = app.build({ quiet: true }); await until(() => app.project.busy, 'the beginning'); await sleep(700); app.act('buildStop'); const r = await work; yes(!r || r.cancelled || !r.ok, 'it went on'); is(Boolean(app.project.busy), false, 'busy'); });

// ───────────── fonts of the computer
check('fonts › the fonts of the computer are listed, Korean ones known', async () => { await write('가'); const l = (await app.project.ask('fonts', { anew: true })).value; yes(l.length > 1, `only ${l.length}`); const n = l.find((f) => f.name === 'NanumGothic'); yes(n?.korean, JSON.stringify(n ?? l.slice(0, 3))); is(new Set(l.map((f) => f.name.toLowerCase())).size, l.length, 'each once'); });
check('fonts › chosen in the window, they stand in the document and on its pages', async () => {
  await write('Words 낱말‸'); app.fonts(); await until(() => $('.fonts-dialog .fo-font'), 'the window', 20000); const put = async (use, font) => { $(`[data-use="${use}"]`).click(); await sleep(30); $(`[data-font="${font}"]`).click(); };
  await put('main', 'NanumMyeongjo'); await put('hangul', 'NanumMyeongjo'); is(clipped(popup()), [], 'what is cut'); $('[data-dialog-button="ok"]').click(); await until(() => !popup(), 'the end'); await until(() => text().includes('\\setmainhangulfont{NanumMyeongjo}'), 'the font in the document'); yes(text().includes('\\setmainfont{NanumMyeongjo}'), text()); yes(text().includes('{kotex}'), 'no kotex'); await typeset();
  app.fonts(); await until(() => $('.fonts-dialog .fo-font.on'), 'the window again', 20000); $('[data-act="clear"]').click(); $('[data-dialog-button="ok"]').click(); await until(() => !text().includes('\\setmainfont'), 'the font gone'); yes(text().includes('\\setmainhangulfont'), text());
}, { web: true });
check('fonts › for the selected words only', async () => { await write('하나 둘 셋'); const v = app.view; const i = text().indexOf('둘'); v.cm.dispatch({ selection: { anchor: i, head: i + 1 } }); app.fonts(); await until(() => $('.fonts-dialog [data-font="NanumGothic"]'), 'the window', 20000); $('[data-font="NanumGothic"]').click(); $('[data-dialog-button="ok"]').click(); await until(() => /\\fontspec\{NanumGothic\}\\hangulfontspec\{NanumGothic\}둘\}/.test(text()), 'the words in their font'); await typeset(); }, { web: true });
check('fonts › a name nobody has is an error of its line', async () => { await write('가'); await app.preamble((t) => { const at = t.indexOf('\\begin{document}'); return { from: at, to: at, insert: '\\usepackage{kotex}\n\\setmainfont{No Such Font}\n' }; }); const r = await app.build({ quiet: true }); yes(!r.ok && r.notes.some((n) => n.level === 'error' && n.text.includes('No Such Font')), JSON.stringify(r?.notes)); });

// ───────────── packages
check('packages › the catalogue is searched and a package comes and goes', async () => {
  if (!(await desk('packages')).known) await desk('package_refresh', {}); const l = (await desk('package_search', { text: 'epigraph', most: 5 })).list; yes(l.some((x) => x.name === 'epigraph'), JSON.stringify(l).slice(0, 200));
  const has = async () => (await desk('packages')).installed.some((x) => x.name === 'epigraph'); await desk('package_install', { name: 'epigraph' }); is(await has(), true, 'installed'); await desk('package_again', { name: 'epigraph' }); is(await has(), true, 'installed again'); await desk('package_remove', { name: 'epigraph' }); is(await has(), false, 'taken away');
});

// ───────────── other formats
check('formats › pages become PostScript and EPS, and come back', async () => {
  await write('바꾸는 글 $x^2$'); const made_ = await typeset(); yes(app.pdfNow(), `no pages: ${JSON.stringify(made_).slice(0, 600)}`); const pdf = app.pdfNow().id; const head = (b) => new TextDecoder('latin1').decode(b.slice(0, 40));
  const ps = ask('pdf_ps', { pdf }).data; yes(head(ps).startsWith('%!PS-Adobe'), head(ps)); const eps = ask('pdf_eps', { pdf, page: 0 }).data; yes(/^%!PS-Adobe-[\d.]+ EPSF/.test(head(eps)), head(eps));
  const back = await app.fromPs({}, ps); yes(head(back).startsWith('%PDF'), 'the PostScript does not come back'); const v = call('open_pdf', {}, back); yes((v.pages?.length ?? v.pages) === 1, 'the pages'); call('close_pdf', { pdf: v.pdf });
});
check('formats › Markdown becomes LaTeX, and LaTeX Markdown', async () => {
  const t = call('from_markdown', { text: '# 큰 제목\n\n**굵게** 쓰고\n\n| 가 | 나 |\n|---|---|\n| 1 | 2 |\n\n- 하나\n- 둘\n', title: '큰 제목' }); const s = typeof t === 'string' ? t : t.text ?? JSON.stringify(t); for (const w of ['\\textbf{굵게}', '\\item 하나', '&']) yes(s.includes(w), `“${w}” is missing in ${s.slice(0, 300)}`);
  await write('\\section{하나}\n\\textbf{굵게}\n\\begin{itemize}\\item 가\\end{itemize}'); const w = new TextDecoder().decode((await app.exported('md')).data); for (const x of ['## 1 하나', '**굵게**', '- 가']) yes(w.includes(x), w);
});
check('formats › a table is read from its source and written again', () => { const r = call('table_read', { text: '\\begin{tabular}{lr}\n\\hline\n가 & 1 \\\\\n나 & 2 \\\\\n\\hline\n\\end{tabular}' }); is([r.rows.length, r.rows[0].length], [2, 2], 'the cells'); yes(call('table_write', { ...r, safe: false }).includes('\\begin{tabular}'), 'no table'); });

// ───────────── the frame
check('frame › toolbar, menu and bars line up', async () => { await project('article'); aligned('#toolbar, #menubar, #statusbar, #tabs', { bars: ['#statusbar'] }); });
check('frame › the toolbar is never cut, in either language', async () => {
  for (const l of ['ko', 'en']) { app.set({ language: l }); await sleep(60); const bar = $('#toolbar'); yes(bar.scrollWidth <= bar.clientWidth + 1, `the toolbar is ${bar.scrollWidth} wide in ${bar.clientWidth}`); for (const b of all('button, select', bar)) yes(!b.offsetParent || box(b).right <= box(bar).right + 1, `${b.title} is outside`); } app.set({ language: 'ko' });
});
check('frame › every button of the toolbar has a tooltip and a picture', () => { for (const b of all('#toolbar button')) { yes(b.title || b.getAttribute('aria-label'), `no tooltip: ${b.outerHTML.slice(0, 80)}`); yes($('svg, img', b), `no picture: ${b.title}`); } });
check('frame › the structure is what the left panel shows first', async () => { const m = await at('/src/domain/settings.js'); is(m.DEFAULTS.leftTab, 'outline', 'the first tab'); is($('#left-panel [data-panel-tab]').dataset.panelTab, 'left:outline', 'the first tab of the panel'); });
check('frame › panels open, close and line up, in both languages', async () => {
  await project('article'); const wrong = []; app.set({ leftOpen: true, rightOpen: true, bottomOpen: true }); await sleep(80); const tabs = all('[data-panel-tab]').map((e) => e.dataset.panelTab); yes(tabs.length >= 14, `only ${tabs.length} tabs`);
  for (const l of ['ko', 'en']) { app.set({ language: l }); for (const id of tabs) {
    const [side, tab] = id.split(':'); app.panel(side, tab); await sleep(60); const el = $(`#${side}-panel`); yes(box(el).width >= (side === 'bottom' ? 300 : 239), `${id} is ${box(el).width} wide`);
    const p = problems(`#${side}-panel`); if (p.length) wrong.push(`${l} ${id}: ${p.slice(0, 2).join(' · ')}`); for (const t of all('.side-title', el)) if (t.scrollWidth > t.clientWidth) wrong.push(`${l} ${id}: the name is cut`);
  } } app.set({ language: 'ko' });
  if (wrong.length) throw new Error(wrong.join(' | '));
});
check('frame › panels fold and unfold', async () => { for (const side of ['left', 'right', 'bottom']) { const key = `${side}Open`; for (const v of [true, false, true]) { app.set({ [key]: v }); await sleep(20); is(app.settings[key], v, key); } } });
check('frame › menus have pictures, none twice, and at most 18 rows', async () => {
  const wrong = [];
  const walk = (list, name) => {
    const rows = list.filter((x) => x && x !== 'sep'); if (rows.length > 18 && !rows.every((x) => x.icon?.startsWith?.('sign:'))) wrong.push(`${name} has ${rows.length} rows`);
    const seen = new Map(); for (const x of rows) { if (!x.icon && !x.flag && x.checked === undefined) wrong.push(`${name}: “${x.label}” has no picture`); if (x.icon && !/최근 문서/.test(name)) { if (seen.has(x.icon)) wrong.push(`${name}: “${x.label}” and “${seen.get(x.icon)}” share ${x.icon}`); seen.set(x.icon, x.label); } if (x.items) walk(x.items, `${name} › ${x.label}`); }
  };
  for (const kind of ['tex', 'start']) { if (kind === 'tex') await write('가'); else app.show(null); await sleep(40); for (const m of Object.values(app.menus.bar)) walk(m[2](), `${kind}: ${m[0]}`); }
  if (wrong.length) throw new Error(wrong.slice(0, 12).join(' | '));
});
check('frame › a context menu has only what fits the place', async () => {
  const at_ = async (body) => { await write(body); const c = app.view.cm.coordsAtPos(app.view.cm.state.selection.main.head); $('.doc:not([hidden]) .cm-content').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: c.left + 1, clientY: c.top + 6 })); const m = await until(() => $('.menu-layer .menu-item')?.closest('.menu-layer'), 'the menu'); await sleep(60); const l = all('button', m); const n = l.map((b) => b.title || b.textContent.trim()); yes(l.every((b) => !b.disabled), 'a command that cannot be used'); is(new Set(n).size, n.length, 'the different commands'); const p = problems('.menu-layer'); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await until(() => !$('.menu-layer .menu-item'), 'the end of the menu').catch(() => document.body.click()); is(p.slice(0, 3), [], 'what is out of line'); return n.join(','); };
  const cell = await at_('\\begin{tabular}{l}\n  가‸ \\\\\n\\end{tabular}'); const math = await at_('$x‸$'); const plain = await at_('글‸'); yes(/줄 추가/.test(cell) && !/줄 추가/.test(plain), `${cell} — ${plain}`); yes(/분수/.test(math) && !/분수/.test(plain), math);
}, { web: true });
check('frame › every theme and both languages draw', async () => {
  await project('article'); const { THEMES } = await at('/src/themes.js'); for (const t of (Array.isArray(THEMES) ? THEMES.map((x) => x.id ?? x) : Object.keys(THEMES ?? {})).slice(0, 40)) app.set({ theme: t });
  app.set({ theme: 'light', language: 'en' }); await sleep(80); const korean = all('#menubar *, #toolbar *, #statusbar *, #right-panel *').filter((e) => !e.children.length && /[가-힣]/.test(e.textContent) && !e.closest('select, .app-brand, .titlebar-doc, .status-name, [data-f]')).map((e) => e.textContent.trim()); app.set({ language: 'ko' }); is(korean.slice(0, 5), [], 'the Korean words left in English');
});
check('frame › words can be read in the dark theme', async () => {
  await project('article'); app.set({ theme: 'dark' }); await sleep(150); const lum = (c) => { const m = c.match(/[\d.]+/g).map(Number); const f = (v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]); };
  const under = (e) => { for (let x = e; x; x = x.parentElement) { const c = getComputedStyle(x).backgroundColor; if (c.startsWith('rgb(')) return c; } return 'rgb(255,255,255)'; }; const wrong = [];
  for (const e of all('.cm-line span, .side-panel span, #menubar span, #statusbar span, #tabs span')) { if (!e.textContent.trim() || e.children.length || !box(e).width || e.closest('[disabled], .disabled')) continue; const c = getComputedStyle(e).color; if (!c.startsWith('rgb(')) continue; const [a, b] = [lum(c), lum(under(e))].sort((x, y) => y - x); const k = (a + 0.05) / (b + 0.05); if (k < 2.6) wrong.push(`${e.className || e.parentElement.className} “${e.textContent.trim().slice(0, 20)}” ${k.toFixed(1)}`); }
  app.set({ theme: 'light' }); is([...new Set(wrong)].slice(0, 6), [], 'what is hard to read');
});

// ───────────── the formula editor
const editor = async (tex = '', kind = 'inline') => { await write('‸'); openWindow('formula', { tex, kind, given: false }).catch(() => {}); const w = await until(() => $('.formula-dialog')?.__formula && $('.formula-dialog'), 'the editor'); await until(() => document.activeElement === $('.fe-type'), 'the caret'); return w; };
const press = (key, more = {}) => $('.fe-type').dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }));
/** Types letters; → Tab, › right, ‹ Backspace, ⏎ Enter. */
const typing = (s) => { for (const c of s) { const k = { '→': 'Tab', '›': 'ArrowRight', '‹': 'Backspace', '⏎': 'Enter' }[c]; if (k) press(k); else { const t = $('.fe-type'); t.value = c; t.dispatchEvent(new InputEvent('input', { bubbles: true, data: c })); } } };
const formulaIs = (want, what) => is($('.formula-dialog').__formula.tex.replace(/\s+/g, ' ').trim(), want, what);
const FORMULAS = [['scripts and a fraction', 'x^2›+y_1›/3', 'x^{2}+\\frac{y_{1}}{3}'], ['names become signs', 'alpha +beta ', '\\alpha+\\beta'], ['a bracket over a number', '(a+b)/2', '\\frac{(a+b)}{2}'], ['a root', 'sqrt b^2››+1', '\\sqrt{b^{2}}+1'], ['a sum with its limits', 'sum i=1→n→x_i', '\\sum_{i=1}^{n}x_{i}'], ['signs of two letters', 'a<=b', 'a\\leq b'], ['words', '가나 다', '\\text{가나 다}'], ['erasing a frame keeps its inside', 'a/b‹‹‹', 'a'], ['a second line', 'a⏎b', 'a \\\\ b']];
for (const [name, keys, want] of FORMULAS) check(`formulas › typing: ${name}`, async () => { await editor(); typing(keys); formulaIs(want, 'the formula'); yes(!$('.fe-note.wrong'), $('.fe-note').textContent); await closeAll(); }, { web: true });
check('formulas › the signs used most, shapes and matrices go in with one press', async () => {
  await editor(); is(all('.fe-quick').length, 40, 'the buttons always at hand'); for (const b of all('.fe-quick')) { $('[data-fe="clear"]').click(); b.click(); yes($('.formula-dialog').__formula.tex.trim(), `${b.title} puts nothing in`); yes(!$('.fe-note.wrong, .fe-note.warn'), `${b.title}: ${$('.fe-note').textContent}`); }
  const wrong = []; let n = 0; for (const t of all('.fe-tab').map((b) => b.dataset.fp)) { $(`[data-fp="${t}"]`).click(); await sleep(15); for (const b of all('.fe-tools [data-put], .fe-tools [data-ready]')) { $('[data-fe="clear"]').click(); b.click(); n += 1; if ($('.fe-note.wrong')) wrong.push(`${b.title}: ${$('.fe-note').textContent}`); } } yes(n > 260, `only ${n}`); is(wrong, [], 'what cannot be shown');
  $('[data-fe="clear"]').click(); $('[data-fp="matrices"]').click(); $('[data-size="2,2"]').click(); typing('a→b→c→d'); formulaIs('\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}', 'the matrix'); $('[data-fe="colAdd"]').click(); $('[data-fe="rowAdd"]').click(); is([all('.fe-math mtr').length, all('.fe-math mtr:first-child mtd').length], [3, 3], 'rows and columns'); $('[data-fe="undo"]').click(); $('[data-fe="undo"]').click(); is(all('.fe-math mtd').length, 4, 'the cells after undo'); await closeAll();
}, { web: true });
check('formulas › what is written goes into the document and can be changed there', async () => {
  await editor(); typing('x^2'); $('[data-dialog-button="again"]').click(); await until(() => !$('.formula-dialog').__formula.tex, 'an empty editor'); yes(text().includes('$x^{2}$'), text()); await closeAll();
  app.view.cm.dispatch({ selection: { anchor: text().indexOf('x^{2}') + 1 } }); app.formula(); await until(() => $('.formula-dialog')?.__formula, 'the editor'); await until(() => document.activeElement === $('.fe-type'), 'the caret'); formulaIs('x^{2}', 'the formula again'); press('End'); typing('+1'); $('[data-dialog-button="ok"]').click(); await until(() => !popup(), 'the end'); yes(text().includes('$x^{2}+1$'), text());
}, { web: true });
check('formulas › the editor lines up in both languages', async () => { for (const l of ['ko', 'en']) { app.set({ language: l }); await editor('\\frac{a}{b}'); for (const p of ['shapes', 'matrices', 'ready']) { $(`[data-fp="${p}"]`).click(); await sleep(60); aligned('.formula-dialog'); is(clipped($('.formula-dialog')), [], 'what is cut'); } await closeAll(); } app.set({ language: 'ko' }); }, { web: true });

// ───────────── long work
check('progress › slow saving and counted work show a card with how far it is', async () => {
  const m = await at('/src/progress.js'); await write('느린 저장'); const card = $('.progress-card'); const p = app.project; const own = p.write; p.write = async (...a) => { await sleep(700); return own.apply(p, a); }; if (app.doc.view.shared) { m.begin('저장하는 중', 'main.tex'); } else app.save(app.doc, { build: false });
  try { await sleep(60); is([card.getAttribute('aria-hidden'), m.progressNow()?.title], ['false', '저장하는 중'], 'the card'); m.counted(3, 12, 'a.tex'); is([m.progressNow().at, m.progressNow().note], [0.25, 'a.tex · 3 / 12'], 'how far'); } finally { delete p.write; if (app.doc.view.shared) m.end(); } await until(() => card.getAttribute('aria-hidden') === 'true', 'the end of it');
});
check('progress › typesetting by hand can be stopped on its card', async () => { await write('\\newcount\\n\\loop\\advance\\n by 1 \\ifnum\\n>0 \\n=1 \\repeat'); const work = app.build(); await until(() => $('.progress-cancel') && !$('.progress-cancel').hidden, 'the button', 6000); $('.progress-cancel').click(); const r = await work; yes(!r?.ok, 'it went on'); is($('.progress-card').getAttribute('aria-hidden'), 'true', 'the card'); });

// ───────────── windows (in a browser they are layers over the page)
const small = (kind, params = {}) => check(`windows › ${kind} lines up and shows everything`, async () => { await write('‸'); if (kind === 'source') params = { ...params, kinds: call('bib_kinds') }; if (kind === 'fonts') params = { ...params, list: (await app.project.ask('fonts')).value }; openWindow(kind, params).catch(() => {}); await until(popup, 'the window'); await sleep(300); aligned('.popup'); is(clipped(popup()), [], 'what is cut'); await closeAll(); }, { web: true });
for (const [k, p] of [['tutorialAsk'], ['symbols'], ['table', { given: null }], ['source', { entry: null, kinds: null, taken: [] }], ['fonts', { list: null, now: { main: 'Cambria' }, words: 'x', web: true }]]) small(k, p);
for (const [id, open] of [['about', () => app.about()], ['shortcuts', () => app.shortcuts()], ['new document', () => app.newProject('article')]]) check(`windows › ${id} lines up and shows everything`, async () => { await write('‸'); Promise.resolve(open()).catch(() => {}); await until(popup, 'the window'); await sleep(400); aligned('.popup'); is(clipped(popup()), [], 'what is cut'); await closeAll(); }, { web: true });
for (const tab of ['general', 'editor', 'engine', 'packages', 'files', 'ai', 'link', 'appearance', 'custom', 'start', 'transition']) check(`windows › settings, ${tab}, lines up and nothing is cut`, async () => {
  const wrong = []; for (const l of ['ko', 'en']) { app.set({ language: l }); app.settingsWindow(tab); await until(popup, 'the window'); await sleep(tab === 'packages' ? 900 : 150); const p = problems('.popup'); if (p.length) wrong.push(`${l}: ${p.slice(0, 3).join(' · ')}`); const c = clipped(popup()); if (c.length) wrong.push(`${l} cut: ${c[0]}`); const s = $('.settings-pane', popup()); if (tab !== 'packages' && s.scrollHeight > s.clientHeight + 1) wrong.push(`${l}: ${s.scrollHeight - s.clientHeight} px too tall`); await closeAll(); } app.set({ language: 'ko' }); if (wrong.length) throw new Error(wrong.join(' | '));
}, { web: true });
check('windows › print shows the sheets and follows the choices', async () => {
  await project('article'); await typeset(); app.print(); await until(() => $('.pw-paper-sheet img')?.naturalWidth > 100, 'the sheet', 20000); const count = () => Number($('.pw-at').textContent.split('/')[1]); const n = count(); yes(n > 0, 'no sheets');
  const set = async (k, v) => { const e = $(`[data-o="${k}"]`); if (e.type === 'checkbox') e.checked = v; else e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); await sleep(250); }; await set('per_sheet', '2'); await until(() => count() === Math.ceil(n / 2), 'two on a sheet'); await set('per_sheet', '1'); await set('range', 'now'); await until(() => count() === 1, 'one page'); aligned('.popup'); is(clipped($('.print-setup')), [], 'what is cut'); await closeAll();
}, { web: true });
check('windows › the marker at the corner resizes printing, settings, the formula editor and the others', async () => {
  await project('article'); await typeset(); const wrong = [];
  for (const [name, open] of [['print', () => app.print()], ['settings', () => app.settingsWindow('general')], ['formula', () => openWindow('formula', { tex: 'x', kind: 'inline', given: false })], ['table', () => openWindow('table', { given: null })], ['fonts', () => app.fonts()], ['symbols', () => app.symbols()], ['shortcuts', () => app.shortcuts()], ['new document', () => app.newProject('article')]]) {
    Promise.resolve(open()).catch(() => {}); const g = await until(() => popup() && $('[data-dialog-grip]', popup()), `the marker of ${name}`, 20000); await sleep(150); const p = popup(); const was = box(p); const c = box(g); const at_ = (type, x, y, el = g) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: 1, pointerId: 1, clientX: x, clientY: y }));
    if (was.right - c.right > 6 || was.bottom - c.bottom > 6) wrong.push(`${name}: the marker is not in the corner`); at_('pointerdown', c.x + 5, c.y + 5); at_('pointermove', c.x - 45, c.y - 35); at_('pointerup', c.x - 45, c.y - 35); await sleep(60); const now = box(p); if (now.width > was.width - 20 || now.height > was.height - 15) wrong.push(`${name}: ${Math.round(was.width)}×${Math.round(was.height)} → ${Math.round(now.width)}×${Math.round(now.height)}`); await closeAll();
  } is(wrong, [], 'what does not resize');
}, { web: true });
check('windows › every picture that is asked for exists', () => is([...globalThis.__mylatexIcons], [], 'the missing pictures'));

// ───────────── every command, pressed once: what it does is looked at (openFolder, reveal and exit: xtask/src/test/desktop.rs;
// share and account: the checks of a server with accounts, below)
const saves = [];
/** What is saved goes here instead of into a file the user picks. */
globalThis.showSaveFilePicker = async ({ suggestedName }) => { const parts = []; return { name: suggestedName, createWritable: async () => ({ write: async (b) => { parts.push(b); }, close: async () => { saves.push({ name: suggestedName, bytes: new Uint8Array(await new Blob(parts).arrayBuffer()) }); } }) }; };
const head = (b, n = 24) => String.fromCharCode(...b.slice(0, n));
/** Presses a command that saves; fills in the questions it asks first. → the file */
async function savedBy(id, fields = null) { const n = saves.length; yes(app.act(id), `${id} cannot be used`); if (fields) { await until(popup, `the question of ${id}`, 60000); fill(fields); } await until(() => saves.length > n, `the file of ${id}`, 90000); await sleep(50); return saves.at(-1); }
/** Writes into the fields of the open question and answers it. */
function fill(fields, button = 'ok') { for (const [k, v] of Object.entries(fields)) { const e = $(`[data-field="${k}"]`, popup()); yes(e, `there is no field ${k}`); if (e.type === 'checkbox') e.checked = v; else e.value = v; for (const t of ['input', 'change']) e.dispatchEvent(new Event(t, { bubbles: true })); } $(`[data-dialog-button="${button}"]`, popup()).click(); }
/** The next file the page asks the user for is this one. */
function give(name, bytes) { const own = HTMLInputElement.prototype.click; HTMLInputElement.prototype.click = function () { if (this.type !== 'file') { own.call(this); return; } HTMLInputElement.prototype.click = own; const d = new DataTransfer(); d.items.add(new File([bytes], name)); this.files = d.files; this.dispatchEvent(new Event('change')); }; }
const act = (id) => yes(app.act(id), `${id} cannot be used here`);
const png = async () => { const c = new OffscreenCanvas(30, 20); const g = c.getContext('2d'); g.fillStyle = '#c00'; g.fillRect(0, 0, 30, 20); return new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer()); };
const caretLine = () => app.view.caret().line;

check('commands › the start page comes and goes, and documents are made and opened', async () => {
  await project(); act('home'); is(app.onStart, true, 'the start page'); act('home'); is(app.onStart, false, 'back again');
  act('new'); await until(popup, 'the templates'); await closeAll(); act('newMenu'); await until(() => $('.menu-layer .menu-item'), 'the menu'); document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); $('.menu-layer')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); await sleep(50);
  const p = app.project; const name = `extra${Date.now()}`; act('newFile'); await until(popup, 'the question'); fill({ kind: 'tex', name }); await until(() => app.doc?.path === `${name}.tex`, 'the new file'); yes(p.has(`${name}.tex`), 'it is not in the project'); await app.close();
  const n = app.docs.length; give('given.tex', new TextEncoder().encode('\\documentclass{article}\\begin{document}given\\end{document}')); act('open'); await until(() => app.docs.length > n && app.view?.text().includes('given'), 'the opened file', 20000); await app.close();
}, { web: true });
check('commands › the project, its text and its pages are saved in every format', async () => {
  await write('\\section{Title}\nWords \\textbf{bold} $x^2$.\n\\newpage\nSecond page.'); await typeset(); const s = {};
  for (const [id, start, fields] of [['exportPdf', '%PDF'], ['exportPs', '%!PS-Adobe-3.0', { pages: '1' }], ['exportEps', '%!PS-Adobe-3.0 EPSF', { page: 2 }], ['exportPng', '\x89PNG', { pages: '2', dpi: '96' }], ['exportDocx', 'PK'], ['exportHtml', '<!'], ['exportMd', '#'], ['exportTxt', ''], ['exportZip', 'PK'], ['saveAs', '\\documentclass']]) { const f = await savedBy(id, fields); yes(head(f.bytes).startsWith(start) && f.bytes.length > 20, `${id}: ${f.name} begins with ${head(f.bytes)}`); s[id] = f; }
  const words = (id) => new TextDecoder().decode(s[id].bytes); for (const id of ['exportHtml', 'exportMd', 'exportTxt']) yes(words(id).includes('Second page') && !/\\(section|textbf|newpage)/.test(words(id)), `${id}: ${words(id).slice(-300)}`); yes(/\.png$/.test(s.exportPng.name) && /-2/.test(s.exportEps.name), `${s.exportPng.name}, ${s.exportEps.name}`);
  act('save'); act('saveAll'); await sleep(200); is(app.dirty(app.doc), false, 'still to be saved'); act('print'); await until(() => $('.pw-paper-sheet'), 'the print window', 20000); await closeAll();
}, { web: true });
check('commands › drawings and pictures go into Word and HTML', async () => {
  await write('Before\n\n\\begin{tikzpicture}\\draw (0,0) circle (1);\\end{tikzpicture}\n\n‸', '\\usepackage{tikz}\\usepackage{graphicx}\n'); app.putPictures(await app.takePictures([{ file: new File([await png()], 'red.png') }])); await app.lines;
  const r = await app.exported('html'); is([r.lost, r.undrawn], [[], 0], 'what is missing'); yes((new TextDecoder().decode(r.data).match(/<(img|svg)/g) ?? []).length >= 2, `the pictures are not in the page: ${new TextDecoder().decode(r.data).replace(/base64,[^"]*/g, '…').slice(-300)} — ${text().slice(90)}`);
  const w = await app.exported('docx'); is([w.lost, w.undrawn], [[], 0], 'what is missing in Word'); yes(new TextDecoder('latin1').decode(w.data).includes('word/media/'), 'no picture in the Word file');
}, { web: true });
check('commands › clipboard, selection and finding', async () => {
  await write('하나 둘 하나 둘\nab‸'); act('selectAll'); is(app.view.selection().length, text().length, 'what is selected'); app.view.cm.dispatch({ selection: { anchor: text().indexOf('하나'), head: text().indexOf('하나') + 2 } });
  const clip = { text: '' }; const own = navigator.clipboard; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { clip.text = t; }, readText: async () => clip.text, write: async (l) => { clip.text = await (await l[0].getType('text/plain')).text(); }, read: async () => [] } });
  try { act('copy'); await until(() => clip.text === '하나', 'the copy'); act('cut'); await until(() => !text().includes('하나 둘 하나'), 'the cut'); act('paste'); await until(() => text().includes('하나 둘 하나'), 'the paste'); } finally { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: own }); }
  act('find'); const f = await until(() => $('#left-panel input[type="search"], #left-panel .find-text, #left-panel input'), 'the field'); f.value = '둘'; for (const t of ['input', 'change']) f.dispatchEvent(new Event(t, { bubbles: true })); await sleep(400); act('findNext'); await sleep(80); const a = app.view.cm.state.selection.main.from; is(app.view.selection(), '둘', 'what is found'); act('findNext'); await sleep(80); yes(app.view.cm.state.selection.main.from !== a, 'the next one is the same'); act('findPrev'); await sleep(80); is(app.view.cm.state.selection.main.from, a, 'the place before');
}, { web: true });
check('commands › lines move, copy, fold and go in and out', async () => {
  const now = () => { const l = text().split('\n'); return l.slice(l.indexOf('\\begin{document}') + 1); }; await write('one‸\ntwo\nthree');
  act('lineDown'); is(now().slice(0, 2), ['two', 'one'], 'down'); act('lineUp'); is(now().slice(0, 2), ['one', 'two'], 'up'); act('lineCopy'); is(now().slice(0, 3), ['one', 'one', 'two'], 'copied'); act('lineDelete'); is(now().slice(0, 2), ['one', 'two'], 'deleted'); act('indentMore'); yes(/^\s+two$/.test(now()[1]), `“${now()[1]}”`); act('indentLess'); is(now()[1], 'two', 'out again');
  await write('‸same‸ and same'); act('nextSame'); is(app.view.cm.state.selection.ranges.length, 2, 'the places'); await write('\\sec‸'); act('complete'); await until(() => $('.cm-tooltip-autocomplete li'), 'the list'); app.view.cm.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await write('\\begin{itemize}‸\n\\item a\n\\item b\n\\end{itemize}\n\\section{A}\nx\n\\section{B}\ny'); const folded = () => all('.cm-foldPlaceholder', app.view.cm.dom).length; act('fold'); is(folded(), 1, 'folded'); act('unfold'); is(folded(), 0, 'unfolded'); act('foldAll'); yes(folded() > 0, 'nothing folded'); act('unfoldAll'); is(folded(), 0, 'all unfolded');
  await write('a % gone\nb‸'); act('removeComments'); await sleep(100); if (popup()) $('[data-dialog-button="yes"]', popup()).click(); await until(() => !text().includes('gone'), 'the comment gone');
}, { web: true });
check('commands › going to a line, a label, a file', async () => {
  await write('\\section{A}\\label{sec:a}\nx\ny\nsee \\ref{sec:‸a}'); act('openTarget'); await until(() => app.view.caret().text.includes('\\label'), 'the label'); act('goTo'); await until(popup, 'the question'); fill({ line: 1 }); await until(() => caretLine() === 1, 'the first line');
}, { web: true });
check('commands › tables, formulas, pictures and sources are put in and changed', async () => {
  await write('\\begin{tabular}{lr}\n가‸ & 1 \\\\\n나나나 & 22 \\\\\n\\end{tabular}'); act('tidyTable'); const rows = text().split('\n').filter((l) => l.includes('&')); is(new Set(rows.map((l) => [...l].reduce((n, c) => (c === '&' ? n : n), l.search('&') + [...l.slice(0, l.search('&'))].filter((c) => /[가-힣]/.test(c)).length))).size, 1, `the places of & in ${rows}`);
  app.view.cm.dispatch({ selection: { anchor: text().indexOf('가') } }); act('editTable'); await until(popup, 'the table editor'); await closeAll(); act('i_table'); await until(popup, 'the table editor for a new one'); await closeAll(); await write('$x‸$'); act('editFormula'); await until(() => $('.formula-dialog')?.__formula, 'the formula editor'); await closeAll();
  await write('‸'); give('one.png', await png()); act('i_picture'); await until(() => /\\includegraphics.*one/.test(text()), 'the picture', 20000); await app.lines; const i = text().search(/\{[^{}]*one/) + 2; app.view.cm.dispatch({ selection: { anchor: i } }); await sleep(50); give('two.png', await png()); act('replacePicture'); await until(() => /\\includegraphics.*two/.test(text()), 'the other picture', 20000);
  act('addSource'); await until(popup, 'the window of the source'); await closeAll(); act('symbols'); await until(popup, 'the characters'); await closeAll(); act('fonts'); await until(() => $('.fonts-dialog'), 'the fonts', 20000); await closeAll();
}, { web: true });
check('commands › typesetting anew, the main file, problems and the log', async () => {
  await write('x \\undefinedone\n\n\\undefinedtwo\n'); act('build'); await until(() => !app.project.busy && app.problems().some((x) => x.engine), 'the result', 60000); act('problemNext'); await sleep(80); const a = caretLine(); act('problemNext'); await sleep(80); yes(caretLine() !== a, 'the same problem'); act('problemPrev'); await sleep(80); is(caretLine(), a, 'the problem before');
  await write('anew'); act('buildAgain'); await until(() => app.project.busy, 'the beginning'); await until(() => !app.project.busy, 'the end', 60000); yes(pdfText().includes('anew'), pdfText()); act('showLog'); await until(() => /TeX/.test($('#bottom-panel').textContent), 'the log'); act('mainFile'); is(app.project.own.main, 'main.tex', 'the main file'); act('mainFile'); is(app.project.own.main, undefined, 'found by itself again');
});
check('commands › panels, bars, zoom and pages', async () => {
  await write('one\n\\newpage\ntwo'); await typeset(); $('#preview-pane .page').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); await until(() => app.pager, 'the preview'); const s = app.settings;
  for (const [id, side, tab] of [['bibliographyPanel', 'right', 'sources'], ['aiPanel', 'right', 'ai'], ['history', 'bottom', 'history'], ['stats', 'bottom', 'stats']]) { act(id); await sleep(60); is($(`[data-panel-tab="${side}:${tab}"]`)?.getAttribute('aria-selected'), 'true', `${id}: its tab`); }
  for (const [id, key, look] of [['spellcheck', 'spellcheck'], ['wrap', 'wrap', () => app.view.cm.lineWrapping], ['lineNumbers', 'lineNumbers', () => Boolean($('.doc:not([hidden]) .cm-lineNumbers')?.offsetWidth)], ['statusBar', 'showStatusBar', () => $('#statusbar').offsetHeight > 0], ['leftPanel', 'leftOpen'], ['rightPanel', 'rightOpen'], ['bottomPanel', 'bottomOpen']]) { const was = s[key]; const seen = look?.(); act(id); await sleep(80); is(app.settings[key], !was, id); if (look) is(look(), !seen, `${id} is seen`); act(id); await sleep(50); is(app.settings[key], was, `${id} again`); }
  const z = () => app.pager.zoom; act('zoom100'); await sleep(50); is(z(), 1, 'the usual size'); act('zoomIn'); yes(z() > 1, 'not larger'); act('zoomOut'); act('zoomOut'); yes(z() < 1, 'not smaller'); act('zoomWidth'); is(app.pager.mode, 'width', 'the mode'); act('zoomPage'); is(app.pager.mode, 'page', 'the mode'); act('twoPages'); is(app.pager.across, 2, 'side by side'); act('onePage'); is(app.pager.across, 1, 'one by one');
  act('areaSelect'); is(app.pager.areaMode, true, 'choosing an area'); app.pager.choose({ page: 0, box: [100, 100, 200, 160] }); if (!native.desktop) { const f = await savedBy('areaSave'); is(head(f.bytes, 4), '\x89PNG', 'the picture'); } act('areaSelect'); is(app.pager.areaMode, false, 'the end of it'); app.pager.choose(null);
  act('focusMode'); await sleep(50); is([app.focused, $('#toolbar').offsetHeight > 0], [true, false], 'only the text'); act('focusMode'); await sleep(50); is([app.focused, $('#toolbar').offsetHeight > 0], [false, true], 'everything again');
});
check('frame › the bar of the preview keeps one row, however narrow', async () => { await write('x'); await typeset(); const pane = $('#preview-pane'); const wrong = []; try { for (const w of [250, 300, 330, 370, 420, 460, 520, 700]) { pane.style.cssText = `flex: none; width: ${w}px`; await sleep(60); const bar = $('.preview-bar'); const l = all('button, label, .preview-zoom', bar).filter((b) => b.offsetParent); const out = l.filter((b) => box(b).right > box(bar).right + 1 || Math.abs(box(b).top + box(b).height / 2 - box(l[0]).top - box(l[0]).height / 2) > 2); if (box(bar).width > w + 2) wrong.push(`${w}: the bar is ${box(bar).width}`); if (out.length) wrong.push(`${w}: ${out.map((b) => b.title || b.className)}`); } } finally { pane.style.cssText = ''; } is(wrong, [], 'what does not fit'); });
check('commands › the preview goes into its own window and comes back', async () => { await write('x'); const own = globalThis.open; let asked = ''; globalThis.open = (u) => { asked = String(u); return { focus() {}, close() {}, closed: false }; }; try { act('previewWindow'); await until(() => asked.includes('view=preview'), 'the window'); is($('#preview-pane').offsetWidth > 100, false, 'the pane is still there'); act('previewWindow'); await sleep(150); is(app.settings.previewPlace, 'beside', 'its place'); } finally { globalThis.open = own; app.set({ previewPlace: 'beside' }); } }, { web: true });
check('commands › windows of settings, help and themes', async () => {
  await write('\\usepackage{amsmath‸}'.replace('\\usepackage', '')); app.view.replace(doc('x', '\\usepackage{booktabs}')); app.learn(app.doc); app.view.cm.dispatch({ selection: { anchor: text().indexOf('booktabs') + 2 } }); await sleep(60);
  for (const id of ['packageSettings', 'packages', 'engineSettings', 'aiSettings', 'settings', 'shortcuts', 'about']) { act(id); await until(popup, `the window of ${id}`); await sleep(60); await closeAll(); }
  const t = app.settings.theme; act('theme'); yes(app.settings.theme !== t, 'the same theme'); app.set({ theme: 'light' }); act('themeMenu'); await until(() => $('.theme-picker, [class*="theme-p"]'), 'the themes'); document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); await sleep(60);
  act('language'); is(app.settings.language, 'en', 'the language'); act('language'); is(app.settings.language, 'ko', 'the language again');
  const own = globalThis.open; const asked = []; globalThis.open = (u) => { asked.push(String(u)); return { focus() {} }; }; try { act('guide'); act('tutorialDoc'); await until(() => asked.length === 2, 'the guides'); yes(/view=guide$/.test(asked[0]) && /doc=tutorial/.test(asked[1]), asked.join()); } finally { globalThis.open = own; }
  const full = document.documentElement.requestFullscreen; let called = 0; document.documentElement.requestFullscreen = async () => { called += 1; }; try { act('fullscreen'); is(called, 1, 'full screen'); } finally { document.documentElement.requestFullscreen = full; }
}, { web: true });
check('commands › a tutorial in the editor begins and ends', async () => { await write('x'); act('tutorial'); await until(() => popup() || $('.tour-card'), 'the tutorial'); if (popup()) await closeAll(); $('.tour-card [data-tour="close"], .tour-card .tour-close, .tour-card [aria-label="닫기"]')?.click(); await sleep(100); }, { web: true });
check('commands › Markdown turns into LaTeX', async () => { await project(); const p = app.project; await p.write('note.md', '# 제목\n\n**굵게**\n'); await app.openIn(p, 'note.md'); const n = app.docs.length; act('toLatex'); await until(() => app.docs.length > n && text().includes('\\textbf{굵게}'), 'the document', 20000); await app.close(); const d = app.docs.find((x) => x.path === 'note.md'); await app.close(d); await p.ask('remove', { path: 'note.md' }); });
check('commands › tabs close, one, the others, all', async () => { await project('blank'); await project('letter'); const keep = app.doc; act('close'); yes(!app.docs.includes(keep), 'it stays'); await project('blank'); await project('letter'); act('closeOthers'); await until(() => app.docs.length === 1, 'one tab'); act('closeAll'); await until(() => app.docs.length === 0, 'no tabs'); is(app.onStart, true, 'the start page'); }, { web: true });
/** Commands that only the program has, or only a server with accounts. */
const ELSEWHERE = ['openFolder', 'reveal', 'exit', 'share', 'account'];
check('commands › each one there is has a check', () => { const code = CHECKS.map((c) => String(c.fn)).join('\n'); const left = Object.keys(app.commands).filter((id) => !/^(i|size)_/.test(id) && !ELSEWHERE.includes(id) && !new RegExp(`['"]${id}['"]`).test(code)); is(left, [], 'the commands without a check'); });
check('commands › the sizes of letters', async () => { const wrong = []; for (const id of Object.keys(app.commands).filter((x) => x.startsWith('size_'))) { await write('‸낱말‸'); act(id); if (!text().includes(`{\\${id.slice(5)} 낱말}`)) wrong.push(id); } is(wrong, [], 'what does nothing'); });

// ───────────── the tools of AI programs
check('AI › the tools read, write, typeset and look', async () => {
  is(toolList().map((t) => t.name), ['project', 'read', 'write', 'edit', 'typeset', 'look', 'page_text', 'packages', 'documents'], 'the tools'); await write('보고서'); const go = async (name, v = {}) => { const r = await runTool(app, name, v); yes(!r.bad, `${name}: ${r.text}`); return r; };
  yes((await go('project')).text.includes('main.tex'), 'the project'); yes(/보고서/.test((await go('read', { path: 'main.tex' })).text), 'the text'); await go('edit', { changes: [{ path: 'main.tex', find: '보고서', text: '새 보고서 \\input{더}' }] }); await go('write', { path: '더.tex', text: '덧붙인 글\n' }); const t = JSON.parse((await go('typeset')).text); is([t.ok, t.pages, t.errors], [true, 1, []], 'the typesetting'); yes((await go('look', { page: 1 })).image?.length > 500, 'no picture'); yes(/새 보고서/.test((await go('page_text')).text), 'the words of the page');
  const no = await runTool(app, 'edit', { changes: [{ path: 'main.tex', find: '없는 말', text: 'x' }] }); yes(no.bad, 'a change that cannot be made was made');
});
check('AI › the services: Claude is first', async () => { const m = await at('/src/ai/services.js'); is((await at('/src/domain/settings.js')).DEFAULTS.aiService, 'claude', 'the service'); yes((m.SERVICES.length ?? Object.keys(m.SERVICES).length) >= 5, 'few services'); });
