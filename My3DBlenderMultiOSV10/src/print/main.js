// The print window: a window of its own (Tauri window "print", a browser window on the web).
//   print.html?doc=UsersGuide.html   the User's Guide or the tutorial course: the page is read from doc/ and cut into pages
//   print.html?job=<token>           what the program shows: it is asked for the pictures over a channel (ui/printui.js)
// Left: the printer and what is printed, the paper, the header and footer. Right: the very sheets that are printed.
// Print sends them straight to the chosen printer on Windows; elsewhere the system's own print dialog chooses the printer.
import './print.css';
import { resolveTheme, themeVars } from '../core/themes.js';
import { invoke, isTauri, setWindowTheme } from '../platform/native.js';
import { h, numberField, replace, taegukgi, unionJack } from '../ui/dom.js';
import { getLanguage, setLanguage, t } from '../ui/i18n.js';
import { icon } from '../ui/icons.js';
import { MARGINS, PAPERS, PER_SHEET, SIDES, chosenPages, defaultsFor, jobOf, marginPreset, normalize, sheetOf, sheetsOf } from './layout.js';
import { chaptersOf, documentPages, picturePages, sheetCss, sheetsMarkup } from './pages.js';

const read = (key) => { try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return null; } };
const settings = read('my3d.settings') ?? {};
setLanguage(settings.language ?? 'ko');
document.documentElement.lang = getLanguage();

const query = new URLSearchParams(location.search);
let docFile = /^\w+(\.en)?\.html$/.test(query.get('doc') ?? '') ? query.get('doc') : null;
const token = query.get('job');
const direct = isTauri && /Windows/.test(navigator.userAgent);

// A document and the screen are printed in different ways: each keeps its own settings, and both use the same printer.
const WHAT = docFile ? 'doc' : 'view';
const KEY = `my3d.print.${WHAT}`;
const PRINTER = 'my3d.print.printer';
let options = normalize({ ...defaultsFor(WHAT), ...read(KEY), printer: read(PRINTER) ?? '' });
const state = {
  tab: 'general', printers: null, copies: 1, mode: 'all', range: '', current: 1, zoom: 0,
  title: '', chapters: [], chapter: '', sources: [], wanted: new Set(), pictures: new Map(), problem: '',
  pages: [], cut: [], busy: false, making: true, note: null,
};

function applyTheme() {
  const kept = read('my3d.settings') ?? {};
  const own = kept.themes?.find((x) => x.id === kept.theme);
  const theme = own ? resolveTheme('custom', own) : resolveTheme(kept.theme);
  for (const [name, value] of Object.entries(themeVars(theme))) document.documentElement.style.setProperty(name, value);
  document.documentElement.style.colorScheme = theme.mode;
  setWindowTheme(theme.mode);
}
applyTheme();
window.addEventListener('storage', (e) => { if (e.key === 'my3d.settings') applyTheme(); });

// ─────────────── the parts of the window
const measureHost = h('div', { className: 'measure', 'aria-hidden': 'true' });
const paper = h('div', { className: 'paper' });
const wait = h('div', { className: 'wait' });
const stage = h('div', { className: 'stage', dataset: { testid: 'print-stage' } }, paper, wait);
const tabs = h('div', { className: 'tabs', role: 'tablist' });
const panel = h('div', { className: 'panel', dataset: { testid: 'print-panel' } });
const bar = h('div', { className: 'bar' });
const foot = h('footer', { className: 'foot' });
document.getElementById('root').append(h('div', { className: 'print' }, h('aside', { className: 'side' }, tabs, panel), h('section', { className: 'main' }, bar, stage), foot), measureHost);
const paperRoot = paper.attachShadow({ mode: 'open' });

/** A window that closes itself with window.close() would stay listed as open in the desktop program. */
async function leave() {
  if (!isTauri) { window.close(); return; }
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().close();
}

const save = () => { try { localStorage.setItem(KEY, JSON.stringify(options)); localStorage.setItem(PRINTER, JSON.stringify(options.printer)); } catch { /* a private window */ } };
const change = (patch) => { options = normalize({ ...options, ...patch }); save(); draw(); make(); };

// ─────────────── controls
const button = (name, label, onClick, { testid, title, disabled = false, primary = false } = {}) => h('button', { type: 'button', className: `btn${primary ? ' primary' : ''}`, title: title ?? null, disabled, dataset: testid ? { testid } : undefined, onClick }, icon(name, 14), label ? h('span', null, label) : null);
const row = (label, ...controls) => h('div', { className: 'row' }, h('span', { className: 'label' }, label), h('span', { className: 'control' }, controls));
const group = (name, title, ...rows) => h('fieldset', { className: 'group' }, h('legend', null, icon(name, 14), title), rows);
const choose = (testid, value, items, onChange) => {
  const el = h('select', { dataset: { testid }, onChange: (e) => onChange(items[e.target.selectedIndex][0]) }, items.map(([, label]) => h('option', null, label)));
  el.selectedIndex = Math.max(0, items.findIndex(([v]) => v === value));
  return el;
};
const segment = (testid, value, items, onChange) => h('span', { className: 'segment', role: 'group', dataset: { testid } }, items.map(([v, name, label]) => h('button', { type: 'button', className: v === value ? 'on' : '', 'aria-pressed': String(v === value), dataset: { value: String(v) }, onClick: () => onChange(v) }, typeof name === 'string' ? icon(name, 14) : name, h('span', null, label))));
const check = (testid, value, label, onChange) => h('label', { className: 'check' }, h('input', { type: 'checkbox', checked: value, dataset: { testid }, onChange: (e) => onChange(e.target.checked) }), h('span', null, label));
const number = (testid, value, min, max, onChange, suffix = 'mm', step = 1) => numberField({ value, min, max, step, suffix, testid, onChange });
const words = (testid, value, placeholder, onInput) => h('input', { type: 'text', value, placeholder, 'aria-label': placeholder, dataset: { testid }, onInput: (e) => onInput(e.target.value) });

const printerNow = () => state.printers?.find((p) => p.name === options.printer) ?? state.printers?.find((p) => p.isDefault) ?? state.printers?.[0] ?? null;
const PAPER_NAMES = { Photo4x6: () => t('Photo 4 × 6 in', '사진 4 × 6인치'), CUSTOM: () => t('Custom size', '직접 입력') };

function printerGroup() {
  if (!direct) return group('print', t('Printer', '프린터'), h('p', { className: 'hint' }, t('Print opens the print dialog of the system, where the printer is chosen. The paper and the pages are as set here.', '인쇄를 누르면 시스템 인쇄 창에서 프린터를 고릅니다. 용지와 쪽은 여기서 정한 대로 나옵니다.')), colorRow());
  const printer = printerNow();
  const list = state.printers === null ? [['', t('Reading the printers...', '프린터를 읽는 중...')]] : state.printers.length ? state.printers.map((p) => [p.name, p.isDefault ? `${p.name} ${t('(default)', '(기본)')}` : p.name]) : [['', t('No printer is installed', '설치된 프린터가 없습니다')]];
  return group('print', t('Printer', '프린터'),
    row(t('Printer', '프린터'), choose('print-printer', printer?.name ?? '', list, (v) => change({ printer: v }))),
    printer?.fileOutput ? h('p', { className: 'hint' }, t('This printer writes a file: Print asks where to save a PDF.', '이 프린터는 파일로 만듭니다. 인쇄를 누르면 PDF를 저장할 곳을 묻습니다.')) : null,
    row(t('Copies', '매수'), number('print-copies', state.copies, 1, 999, (v) => { state.copies = Math.round(v); draw(); }, '')),
    h('div', { className: 'checks inset' }, check('print-collate', options.collate, t('Collate (one whole copy after another)', '한 부씩 (한 부를 다 찍고 다음 부)'), (v) => change({ collate: v }))),
    colorRow(),
    row(t('Two-sided', '양면'), choose('print-duplex', options.duplex, [['off', t('One side', '단면')], ['long', t('Both sides, long edge', '양면 (긴 쪽으로 넘김)')], ['short', t('Both sides, short edge', '양면 (짧은 쪽으로 넘김)')]], (v) => change({ duplex: v }))));
}
const colorRow = () => row(t('Color', '색'), segment('print-color', options.color, [[true, 'palette', t('Color', '컬러')], [false, 'mod-bright', t('Greyscale', '흑백')]], (v) => change({ color: v })));

function contentGroup() {
  if (docFile) {
    const named = state.chapters.filter((c) => c.title);
    return group('guide', t('Document', '문서'),
      row(t('Language', '언어'), segment('print-doc-language', docFile.includes('.en.') ? 'en' : 'ko', [['ko', taegukgi(12), '한국어'], ['en', unionJack(12), 'English']], (v) => { docFile = docFile.replace(/(\.en)?\.html$/, v === 'en' ? '.en.html' : '.html'); loadDocument(); })),
      row(t('Part', '부분'), choose('print-chapter', state.chapter, [['', t('The whole document', '문서 전체')], ...named.map((c, i) => [String(i), c.title])], (v) => { state.chapter = v; state.current = 1; draw(); make(); })),
      row(t('Text size', '글자 크기'), number('print-font', options.fontSize, 6, 20, (v) => change({ fontSize: v }), 'pt', 0.5)),
      h('div', { className: 'checks' },
        check('print-toc', options.toc, t('Contents', '목차'), (v) => change({ toc: v })),
        check('print-pictures', options.pictures, t('Pictures', '그림'), (v) => change({ pictures: v })),
        check('print-break', options.chapterBreak, t('Chapters on new pages', '장마다 새 쪽'), (v) => change({ chapterBreak: v }))));
  }
  return group('image', t('What to print', '인쇄할 내용'),
    h('div', { className: 'sources', dataset: { testid: 'print-sources' } }, state.sources.map((s) => h('label', { className: 'check' },
      h('input', { type: 'checkbox', checked: state.wanted.has(s.id), dataset: { testid: `print-source-${s.id}` }, onChange: (e) => { if (e.target.checked) state.wanted.add(s.id); else state.wanted.delete(s.id); if (e.target.checked) { options = { ...options, wanted: s.kind }; save(); } draw(); make(); } }),
      icon(s.icon, 14), h('span', null, s.name)))),
    h('div', { className: 'buttons' }, button('refresh', t('Take Again', '지금 화면으로 다시'), () => { state.pictures.clear(); ask('hello'); }, { testid: 'print-refresh' })));
}

const rangeGroup = () => group('duplicate', t('Pages', '쪽'),
  row(t('Pages', '쪽'), choose('print-mode', state.mode, [['all', t('All', '모두')], ['current', t('The page in view', '보고 있는 쪽')], ['odd', t('Odd pages', '홀수 쪽')], ['even', t('Even pages', '짝수 쪽')], ['range', t('Chosen pages', '직접 지정')]], (v) => { state.mode = v; draw(); show(); })),
  state.mode === 'range' ? row(t('Range', '범위'), h('input', { type: 'text', value: state.range, placeholder: '1-3, 5, 9-', className: chosen() ? '' : 'bad', dataset: { testid: 'print-range' }, onInput: (e) => { state.range = e.target.value; e.target.classList.toggle('bad', !chosen()); show(); } })) : null,
  h('div', { className: 'checks' }, check('print-reverse', options.reverse, t('Last page first', '마지막 쪽부터'), (v) => change({ reverse: v }))));

const TABS = {
  general: { icon: 'print', name: () => t('General', '일반'), build: () => [printerGroup(), contentGroup(), rangeGroup()] },
  page: { icon: 'portrait', name: () => t('Page', '페이지'), build: () => [
    group('portrait', t('Paper', '용지'),
      row(t('Size', '크기'), choose('print-paper', options.paper, Object.entries(PAPERS).map(([id, size]) => [id, `${PAPER_NAMES[id]?.() ?? id}${size ? ` (${size[0]} × ${size[1]} mm)` : ''}`]), (v) => change({ paper: v }))),
      options.paper === 'CUSTOM' ? row(t('Width', '너비'), number('print-width', options.customWidth, 50, 2000, (v) => change({ customWidth: v }))) : null,
      options.paper === 'CUSTOM' ? row(t('Height', '높이'), number('print-height', options.customHeight, 50, 2000, (v) => change({ customHeight: v }))) : null,
      row(t('Orientation', '방향'), segment('print-orientation', options.landscape, [[false, 'portrait', t('Portrait', '세로')], [true, 'landscape', t('Landscape', '가로')]], (v) => change({ landscape: v })))),
    group('crop-box', t('Margins', '여백'),
      row(t('Preset', '프리셋'), choose('print-margins', marginPreset(options.margins), [['none', t('None', '없음')], ['narrow', t('Narrow', '좁게')], ['normal', t('Normal', '보통')], ['wide', t('Wide', '넓게')], ['custom', t('Custom', '직접 입력')]], (v) => { if (MARGINS[v]) change({ margins: Object.fromEntries(SIDES.map((side, i) => [side, MARGINS[v][i]])) }); })),
      ...[['top', t('Top', '위')], ['bottom', t('Bottom', '아래')], ['left', t('Left', '왼쪽')], ['right', t('Right', '오른쪽')]].map(([side, label]) => row(label, number(`print-margin-${side}`, options.margins[side], 0, 200, (v) => change({ margins: { ...options.margins, [side]: v } }))))),
    docFile ? null : group('tool-scale', t('Picture', '그림'),
      row(t('Scale', '배율'), choose('print-fit', options.fit, [['fit', t('Fit in the page', '쪽에 맞춤')], ['fill', t('Fill the page', '쪽을 가득 채움')], ['percent', t('Percent of the screen size', '화면 크기의 비율')]], (v) => change({ fit: v }))),
      options.fit === 'percent' ? row(t('Percent', '비율'), number('print-percent', options.percent, 5, 1000, (v) => change({ percent: v }), '%', 5)) : null,
      row(t('Place', '위치'), choose('print-place', options.place, [['center', t('Middle', '가운데')], ['top', t('Top middle', '위쪽 가운데')], ['corner', t('Top left', '왼쪽 위')]], (v) => change({ place: v })))),
    group('ed-assets', t('Sheet', '한 장'),
      row(t('Pages per sheet', '한 장에 넣을 쪽'), choose('print-per-sheet', options.perSheet, PER_SHEET.map((n) => [n, t(`${n}`, `${n}쪽`)]), (v) => change({ perSheet: v }))),
      h('div', { className: 'checks' }, check('print-border', options.border, t('Line round each page', '쪽마다 테두리'), (v) => change({ border: v })))),
  ] },
  lines: { icon: 'ed-text', name: () => t('Header and Footer', '머리글과 바닥글'), build: () => [
    ...[['header', t('Header', '머리글')], ['footer', t('Footer', '바닥글')]].map(([which, title]) => group('text', title,
      h('div', { className: 'checks' }, check(`print-${which}`, options[`${which}On`], t(`Print the ${which}`, `${title} 인쇄`), (v) => change({ [`${which}On`]: v }))),
      ...[t('Left', '왼쪽'), t('Middle', '가운데'), t('Right', '오른쪽')].map((label, i) => row(label, words(`print-${which}-${i}`, options[which][i], '', (v) => { options = { ...options, [which]: options[which].map((x, k) => (k === i ? v : x)) }; save(); show(); }))))),
    group('text-style', t('Text', '글자'),
      row(t('Size', '크기'), number('print-small', options.smallSize, 5, 14, (v) => change({ smallSize: v }), 'pt', 0.5)),
      h('p', { className: 'hint' }, t('Replaced when printed:', '인쇄할 때 바뀌는 글:')),
      h('dl', { className: 'tokens' }, [['{title}', t('name of the document or the project', '문서나 프로젝트의 이름')], ['{name}', t('name of the picture', '그림의 이름')], ['{date}', t('today', '오늘 날짜')], ['{time}', t('the time', '지금 시각')], ['{page}', t('page number', '쪽 번호')], ['{pages}', t('number of pages', '전체 쪽 수')]].map(([key, text]) => [h('dt', null, key), h('dd', null, text)]))),
  ] },
};

const chosen = () => chosenPages({ mode: state.mode, text: state.range, current: state.current }, state.pages.length, options.reverse);
const values = () => { const now = new Date(); const place = getLanguage() === 'en' ? 'en-GB' : 'ko-KR'; return { title: state.title, date: now.toLocaleDateString(place), time: now.toLocaleTimeString(place, { hour: '2-digit', minute: '2-digit' }) }; };
const ready = () => !state.busy && !state.making && state.pages.length > 0 && Boolean(chosen()?.length);

function draw() {
  replace(tabs, Object.entries(TABS).map(([id, tab]) => h('button', { type: 'button', role: 'tab', className: id === state.tab ? 'on' : '', 'aria-selected': String(id === state.tab), dataset: { testid: `print-tab-${id}` }, onClick: () => { state.tab = id; draw(); } }, icon(tab.icon, 14), h('span', null, tab.name()))));
  replace(panel, TABS[state.tab].build());
  drawBars();
}

const ZOOMS = [25, 33, 50, 67, 75, 100, 125, 150, 200];
/** A whole sheet in view. */
const fitted = () => {
  const { width, height } = sheetOf(options);
  return Math.max(10, Math.floor(100 * Math.min((stage.clientWidth - 6) / (width * 96 / 25.4 + 36), (stage.clientHeight - 4) / (height * 96 / 25.4 + 36))));
};
const zoomNow = () => state.zoom || fitted();
const zoomBy = (d) => { const z = zoomNow(); state.zoom = d > 0 ? ZOOMS.find((x) => x > z) ?? 200 : ZOOMS.findLast((x) => x < z) ?? 25; applyZoom(); };
function applyZoom() { const box = paperRoot.querySelector('.sheets'); if (box) box.style.zoom = zoomNow() / 100; drawBars(); }

const sheetEls = () => [...paperRoot.querySelectorAll('.sheet')];
let sheetAt = 1;
const go = (n) => { const el = sheetEls()[n - 1]; if (el) stage.scrollTop += el.getBoundingClientRect().top - stage.getBoundingClientRect().top - 8; };
stage.addEventListener('scroll', () => {
  const middle = stage.getBoundingClientRect().top + stage.clientHeight / 2;
  const at = Math.max(1, sheetEls().filter((el) => el.getBoundingClientRect().top <= middle).length);
  if (at === sheetAt) return;
  sheetAt = at;
  // "The page in view" stays what it was when it was chosen: only that page is shown then.
  if (state.mode !== 'current') state.current = Number(sheetEls()[at - 1]?.querySelector('.page')?.dataset.page ?? 1);
  drawBars();
}, { passive: true });
stage.addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); zoomBy(-e.deltaY); } }, { passive: false });
new ResizeObserver(() => { if (!state.zoom) applyZoom(); }).observe(stage);

function drawBars() {
  const total = sheetEls().length;
  replace(bar,
    icon('eye', 14), h('b', null, t('Preview', '미리보기')),
    h('span', { className: 'count', dataset: { testid: 'print-count' } }, state.making ? '' : t(`${total} ${total === 1 ? 'sheet' : 'sheets'}, ${chosen()?.length ?? 0} of ${state.pages.length} pages`, `용지 ${total}장, ${state.pages.length}쪽 가운데 ${chosen()?.length ?? 0}쪽`)),
    h('span', { className: 'space' }),
    button('up', '', () => go(sheetAt - 1), { testid: 'print-prev', title: t('Previous sheet', '앞 장'), disabled: sheetAt <= 1 }),
    h('span', { className: 'value' }, `${total ? Math.min(sheetAt, total) : 0} / ${total}`),
    button('down', '', () => go(sheetAt + 1), { testid: 'print-next', title: t('Next sheet', '다음 장'), disabled: sheetAt >= total }),
    h('i', { className: 'gap' }),
    button('remove', '', () => zoomBy(-1), { testid: 'print-zoom-out', title: t('Smaller', '작게 보기') }),
    h('span', { className: 'value' }, `${zoomNow()}%`),
    button('add', '', () => zoomBy(1), { testid: 'print-zoom-in', title: t('Larger', '크게 보기') }),
    button('fullscreen', t('Whole Sheet', '한 장 보기'), () => { state.zoom = 0; applyZoom(); }, { testid: 'print-zoom-fit', disabled: !state.zoom }));
  const note = state.note ?? (state.cut.length && !docFile ? { text: t('The picture is larger than the page: its edges are cut off.', '그림이 쪽보다 커서 가장자리가 잘립니다.') } : null);
  replace(foot,
    button('reset', t('Restore Defaults', '기본값으로 되돌리기'), () => { const { printer, wanted } = options; Object.assign(state, { copies: 1, mode: 'all', range: '', chapter: '', zoom: 0 }); change({ ...defaultsFor(WHAT), printer, wanted }); }, { testid: 'print-defaults' }),
    h('span', { className: `note${note?.bad ? ' bad' : ''}`, role: 'status', dataset: { testid: 'print-note' } }, note?.text ?? ''),
    direct ? button('save', t('Save as PDF...', 'PDF로 저장...'), () => run(toPdf), { testid: 'print-pdf', disabled: !ready() }) : null,
    button('print', t('Print', '인쇄'), () => print(), { testid: 'print-go', primary: true, disabled: !ready() || (direct && !printerNow()) }),
    button('close', t('Close', '닫기'), () => leave(), { testid: 'print-close' }));
}

// ─────────────── the pages
let turn = 0;
let timer = 0;
/** Makes the pages again, a moment after the last change. */
function make() {
  const mine = ++turn;
  state.making = true;
  drawBars();
  clearTimeout(timer);
  timer = setTimeout(async () => {
    try {
      const stale = () => mine !== turn;
      if (docFile) {
        const named = state.chapters.filter((c) => c.title);
        const chapters = state.chapter === '' ? state.chapters : [named[Number(state.chapter)]].filter(Boolean);
        const made = chapters.length ? await documentPages(measureHost, options, { chapters, tocTitle: docFile.includes('.en.') ? 'Contents' : '목차', name: state.title, stale }) : { pages: [], cut: [] };
        if (!made || stale()) return;
        Object.assign(state, { pages: made.pages, cut: made.cut });
      } else {
        const wanted = state.sources.filter((s) => state.wanted.has(s.id));
        for (const s of wanted) if (!state.pictures.has(s.id)) { await picture(s.id); if (stale()) return; }
        const pages = picturePages(options, wanted.map((s) => ({ name: s.name, ...state.pictures.get(s.id) })));
        Object.assign(state, { pages, cut: pages.filter((p) => p.cut) });
      }
      state.problem = '';
    } catch (error) {
      if (mine !== turn) return;
      Object.assign(state, { pages: [], cut: [], problem: error?.message ?? String(error) });
    }
    state.making = false;
    show();
  }, 100);
}

/** Puts the chosen pages on their sheets in the preview. */
function show() {
  if (state.making) return;
  const pages = chosen() ?? [];
  if (state.current > state.pages.length) state.current = 1;
  paperRoot.innerHTML = `<style>${sheetCss(options)}\n.sheet { content-visibility: auto; }</style><div class="sheets">${sheetsMarkup(options, state.pages, sheetsOf(pages, options.perSheet), values())}</div>`;
  sheetAt = Math.min(sheetAt, Math.max(1, sheetEls().length));
  wait.textContent = pages.length ? '' : state.problem ? t(`The pages could not be made: ${state.problem}`, `쪽을 만들지 못했습니다: ${state.problem}`) : state.pages.length ? t('No page is chosen: write pages like 1-3, 5', '고른 쪽이 없습니다. 1-3, 5처럼 적으세요') : t('Choose what to print', '인쇄할 내용을 고르세요');
  applyZoom();
}

async function loadDocument() {
  state.making = true;
  wait.textContent = t('Making the pages...', '쪽을 만드는 중...');
  try {
    const url = new URL(`./doc/${docFile}`, location.href);
    const answer = await fetch(url);
    if (!answer.ok) throw new Error(`${docFile}: ${answer.status}`);
    const { title, chapters } = chaptersOf(await answer.text(), url);
    // The same chapter in the other language: the two have the same structure.
    Object.assign(state, { title, chapters });
  } catch (error) { Object.assign(state, { chapters: [], problem: error?.message ?? String(error) }); }
  draw();
  make();
}

// ─────────────── pictures from the program
const channel = token && !docFile ? new BroadcastChannel(`my3d-print-${token}`) : null;
const waiting = new Map();
const ask = (type, extra = {}) => channel?.postMessage({ to: 'program', type, ...extra });
const lost = () => t('The program does not answer. Close this window and press Print again.', '프로그램이 응답하지 않습니다. 이 창을 닫고 인쇄를 다시 누르세요.');
const picture = (id) => new Promise((resolve, reject) => {
  waiting.set(id, { resolve, reject });
  ask('picture', { id });
});
let greeted = 0;
channel?.addEventListener('message', ({ data }) => {
  if (data?.to !== 'print') return;
  if (data.type === 'sources') {
    clearTimeout(greeted);
    const first = !state.sources.length;
    Object.assign(state, { sources: data.sources, title: data.title });
    // What was printed last of its kind, else the whole window.
    if (first || !data.sources.some((s) => state.wanted.has(s.id))) state.wanted = new Set([(data.sources.find((s) => s.kind === options.wanted) ?? data.sources[0]).id]);
    draw();
    make();
  } else if (data.type === 'picture') {
    const old = state.pictures.get(data.id);
    if (old) URL.revokeObjectURL(old.url);
    state.pictures.set(data.id, { url: URL.createObjectURL(data.blob), width: data.width, height: data.height });
    waiting.get(data.id)?.resolve();
    waiting.delete(data.id);
  } else if (data.type === 'failed') {
    waiting.get(data.id)?.reject(new Error(data.message));
    waiting.delete(data.id);
  }
});

// ─────────────── printing
/** Does `work` while the chosen sheets are the only thing of this page that is printed. */
async function withSheets(work) {
  const { width, height } = sheetOf(options);
  const host = h('div', { id: 'print-root' });
  host.attachShadow({ mode: 'open' }).innerHTML = `<style>${sheetCss(options)}</style><div class="sheets">${sheetsMarkup(options, state.pages, sheetsOf(chosen(), options.perSheet), values())}</div>`;
  const style = h('style', null, `@page { size: ${width}mm ${height}mm; margin: 0; }`);
  document.head.append(style);
  document.body.append(host);
  try {
    await Promise.all([...host.shadowRoot.querySelectorAll('img')].map((im) => im.decode().catch(() => {})));
    return await work({ ...jobOf(options, state.copies), printer: printerNow()?.name ?? '' });
  } finally { host.remove(); style.remove(); }
}
const PROBLEMS = {
  unavailable: () => t('The printer is not available: check that it is on and connected.', '프린터를 쓸 수 없습니다. 켜져 있고 연결되어 있는지 확인하세요.'),
  failed: () => t('The printer refused the job.', '프린터가 인쇄를 받지 않았습니다.'),
  timeout: () => t('The printer did not answer.', '프린터가 응답하지 않습니다.'),
};
async function run(work) {
  if (!ready()) return;
  Object.assign(state, { busy: true, note: { text: t('Working...', '처리하는 중...') } });
  drawBars();
  try {
    state.note = { text: (await withSheets(work)) ?? '' };
  } catch (error) {
    const code = error?.message ?? String(error);
    state.note = { bad: true, text: PROBLEMS[code]?.() ?? code };
  }
  state.busy = false;
  drawBars();
}
async function toPdf(job) {
  const { save: askWhere } = await import('@tauri-apps/plugin-dialog');
  const path = await askWhere({ defaultPath: `${(state.title || 'My3DBlender').replace(/[\\/:*?"<>|]/g, '_')}.pdf`, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (!path) return '';
  await invoke('print_pdf', { job, path });
  return t(`Saved ${path}`, `저장 완료: ${path}`);
}
async function toPrinter(job) {
  if (!isTauri) { window.print(); return ''; }
  await invoke('print_sheets', { job });
  return direct ? t(`Sent to ${job.printer}`, `${job.printer}(으)로 보냈습니다`) : '';
}
const print = () => { if (!direct || printerNow()) run(direct && printerNow().fileOutput ? toPdf : toPrinter); };

window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') { e.preventDefault(); print(); }
  else if (e.key === 'Escape' && !/^(INPUT|SELECT)$/.test(document.activeElement?.tagName ?? '')) leave();
});

draw();
if (direct) invoke('print_list').then((list) => { state.printers = list; draw(); }, () => { state.printers = []; draw(); });
if (docFile) loadDocument();
else if (channel) {
  wait.textContent = t('Taking the picture...', '화면을 담는 중...');
  greeted = setTimeout(() => { Object.assign(state, { problem: lost(), making: false }); show(); }, 15000);
  ask('hello');
} else { state.making = false; show(); }

// For the tests: what is laid out, and the same sheets as a PDF without a dialog.
window.__print = { state, get options() { return options; }, change, chosen, sheets: () => sheetEls().length, pdfTo: (path) => withSheets((job) => invoke('print_pdf', { job, path })), withSheets };
