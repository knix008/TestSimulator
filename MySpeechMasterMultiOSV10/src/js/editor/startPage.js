// Start page (home), in the style of MyImageViewer / MySketchBook / MyCapture: a board of
// cards over a moving background. Every card — the program card too — has a move marker (✥)
// and a resize marker; positions and sizes are absolute and stay put when the window changes
// size (startBoard.js). Cards: program info (with a tip), Get started (2/3) + Recent (1/3),
// Templates and Samples (grouped by category, the same number in each), What you can do, and
// the moving background (24 scenes, motion, another background, automatic change, speed,
// background and card transparency). Themes are chosen in the menu bar / Settings.
import { togglePinRecent } from '../designfile/recentPins.js';   // package designfile
import { t, getLang, L } from '../core/i18n.js';
import { settings } from '../core/settings.js';
import { escapeHtml } from '../core/util.js';
import { icon } from './uiIcons.js';
import { run } from './commands.js';
import * as files from '../io/files.js';
import { fitThumb, galleryDialog, welcomeDialog, openGalleryItem } from './help.js';
import { openBuilt } from '../io/files.js';
import { newDoc } from '../core/model.js';
import { startBoard, MOVE_SVG, GRIP_SVG } from './startBoard.js';
import { StartBackground } from './startBg.js';
import {
  START_BG_KINDS, START_BG_MOTIONS, START_BG_SHUFFLE, START_BG_SPEED, START_BG_TRANSPARENCY, START_CARD_TRANSPARENCY,
  START_DEFAULTS, SCENE_ICONS, MOTION_ICONS, startOptions, otherScene,
} from '../core/startSettings.js';

const $ = (id) => document.getElementById(id);
// 'What you can do' sits right above the samples (user rule, 2026-12-02)
const CARD_ORDER = ['hero', 'start', 'recent', 'features', 'templates', 'samples', 'background'];   // 'what you can do' above the templates (user rule 2026-12-05)
const TIPS = {
  ko: ['슬라이드를 복제한 뒤 개체를 옮기고 전환을 "변형"으로 두면 부드럽게 움직입니다.', 'F5 는 처음부터, Shift+F5 는 현재 슬라이드부터 쇼를 시작합니다.', '도형을 두 번 클릭하면 바로 글자를 입력할 수 있습니다.',
    'AI › AI로 프레젠테이션 만들기로 주제만 입력해 초안을 만들 수 있습니다(기본: 로컬 AI 서버).', '파일 › 라이브러리에 저장하면 같은 DB를 쓰는 동료와 공유할 수 있습니다.', '눈금자에서 끌어오면 안내선이 생깁니다. 다시 눈금자로 끌면 지워집니다.',
    '그림을 두 번 클릭하면 자르기 모드가 됩니다.', '발표 중 B 는 검은 화면, L 은 레이저 포인터, D 는 펜입니다.'],
  en: ['Duplicate a slide, move objects, then set the transition to "Transform" for smooth motion.', 'F5 starts the show from the beginning, Shift+F5 from the current slide.', 'Double-click a shape to type in it.',
    'AI › Generate Presentation drafts a deck from a topic (local AI server by default).', 'Save to the Library to share with people who use the same database.', 'Drag from a ruler to add a guide; drag it back to remove it.',
    'Double-click a picture to crop it.', 'During a show, B blanks the screen, L is the laser pointer, D is the pen.'],
};
let tipIdx = Math.floor(Math.random() * 8);
let tplCat = 'all', smpCat = 'all';
let bg = null;
let board = null;
let lastSceneChange = Date.now();
let wired = false;

const opts = () => startOptions((k) => settings.get(k));

export function renderStartPage() {
  renderStartPage.pending = doRender();
  return renderStartPage.pending;
}
async function doRender() {
  const root = $('start-scroll');
  if (!root) return;
  wire();
  const { TEMPLATES, TEMPLATE_CATS } = await import('../content/templates.js');
  const SAMPLES = await (await import('../content/sampleFiles.js')).sampleList();   // real files in /samples
  const scroll = { x: root.scrollLeft, y: root.scrollTop };
  board?.destroy();
  root.innerHTML = '';
  const inner = h('div', 'start-inner');
  // top tools: they ride on the board's right edge, so they don't move with the window either
  const tools = h('div', 'sp-top');
  const showChk = h('label', 'sp-btn');
  showChk.innerHTML = `<input type="checkbox" ${settings.get('showStart') ? 'checked' : ''}><span>${escapeHtml(t('sp.showOnStart'))}</span>`;
  showChk.querySelector('input').addEventListener('change', (e) => settings.set('showStart', e.target.checked));
  tools.append(showChk,
    btn('startSettings', t('sp.startSettings'), () => run('startSettings'), { title: t('sp.startSettingsTip'), act: 'start-settings' }),
    btn('resetLayout', t('sp.resetLayout'), () => resetLayout(), { title: t('sp.resetLayoutTip'), act: 'reset-layout' }));
  const host = h('div', 'sp-board');
  const cats = TEMPLATE_CATS;
  const perCat = (items) => { const n = cats.map((c) => items.filter((x) => x.cat === c.id).length); return Math.min(...n) === Math.max(...n) ? n[0] : null; };

  const cards = {
    hero: () => card('hero', null, null, null, heroBody(), { bare: true, fixed: true }),
    start: () => card('start', 'home', t('sp.start'), 12, tiles([
      ['new', t('sp.newBlank'), t('sp.newBlankSub'), () => run('new')],
      ['open', t('cmd.open'), t('sp.openSub'), () => run('open')],
      ['pptx', t('sp.importPptx'), t('sp.importPptxSub'), () => run('importPptx')],
      ['db', t('cmd.library'), t('sp.librarySub'), () => run('library')],
      ['ai', t('cmd.aiGenerate'), t('sp.aiSub'), () => run('aiGenerate')],
      ['poster', t('sp.newPoster'), t('sp.posterSub'), () => newSized('poster-portrait')],
      ['card', t('sp.newCard'), t('sp.cardSub'), () => newSized('card-landscape')],
      ['letter', t('sp.newLetter'), t('sp.letterSub'), () => newSized('a4-portrait')],
      ['template', t('cmd.templates'), t('sp.templatesSub', { n: TEMPLATES.length, k: perCat(TEMPLATES) ?? '—' }), () => galleryDialog('templates')],
      ['sample', t('cmd.samples'), t('sp.templatesSub', { n: SAMPLES.length, k: perCat(SAMPLES) ?? '—' }), () => galleryDialog('samples')],
      ['settings', t('cmd.settings'), t('sp.settingsSub'), () => run('settings')],
      ['refresh', t('cmd.recover'), t('sp.recoverSub'), () => run('recover')],
    ])),
    recent: () => { const list = settings.get('recent') || []; return card('recent', 'recent', t('sp.recent'), list.length, recentBody(list), { extra: recentExtra(list) }); },
    templates: () => card('templates', 'template', t('sp.templates'), TEMPLATES.length, groupedGallery(TEMPLATES, cats, tplCat, (c) => { tplCat = c; refreshCard('templates'); }, 'templates')),
    samples: () => card('samples', 'sample', t('sp.samples'), SAMPLES.length, groupedGallery(SAMPLES, cats, smpCat, (c) => { smpCat = c; refreshCard('samples'); }, 'samples')),
    features: () => card('features', 'star', t('sp.whatYouCanDo'), 12, tiles([
      ['slide', t('feat.edit'), t('feat.editSub'), () => run('new')], ['animate', t('feat.anim'), t('feat.animSub'), () => run('addAnim')], ['presenter', t('feat.show'), t('feat.showSub'), () => run('playStart')],
      ['pptx', t('feat.pptx'), t('feat.pptxSub'), () => run('importPptx')], ['export', t('feat.export'), t('feat.exportSub'), () => run('exportPdf')], ['print', t('feat.print'), t('feat.printSub'), () => run('print')],
      ['ai', t('feat.ai'), t('feat.aiSub'), () => run('aiSettings')], ['db', t('feat.db'), t('feat.dbSub'), () => run('dbSettings')], ['master', t('feat.master'), t('feat.masterSub'), () => run('viewMaster')],
      ['comment', t('feat.collab'), t('feat.collabSub'), () => run('checkDoc')], ['keyboard', t('cmd.shortcuts'), 'F1, F5, Ctrl+M …', () => run('shortcuts')], ['theme', t('cmd.uiTheme'), '40', () => run('nextTheme')],
    ])),
    background: () => card('background', 'bgCard', t('bg.card'), START_BG_KINDS.length, backgroundBody()),
  };
  for (const id of CARD_ORDER) host.appendChild(cards[id]());
  const foot = h('div', 'sp-foot');
  foot.innerHTML = `${icon('info')}<span>MySpeechMaster <b>V1.0.1</b> · ${escapeHtml(t('sp.footer'))}</span><span class="grow"></span><span>© SHKWON</span>`;
  inner.append(tools, host, foot);
  root.appendChild(inner);
  renderStartPage.rebuild = (id) => { const el = host.querySelector(`:scope > .sp-card[data-card="${id}"]`); if (!el) return; const fresh = cards[id](); el.querySelector('.sp-card-body').replaceWith(fresh.querySelector('.sp-card-body')); const ex = el.querySelector('.sp-card-head .sp-extra'); const fx = fresh.querySelector('.sp-card-head .sp-extra'); if (ex && fx) ex.replaceWith(fx); const cn = el.querySelector('.sp-card-head .cnt'); const fc = fresh.querySelector('.sp-card-head .cnt'); if (cn && fc) cn.replaceWith(fc); lazyThumbs(el); };
  board = startBoard(host, {
    load: () => settings.get('startLayout'),
    save: (v) => settings.set('startLayout', v),
    defaultWidth: () => defaultWidth(root),
  });
  const sync = (size) => { inner.style.width = `${size.w}px`; };
  host.addEventListener('board-size', (e) => sync(e.detail));
  sync({ w: parseFloat(host.style.width) || 0 });
  applyCardAlpha();
  lazyThumbs(host);
  root.scrollLeft = scroll.x;
  root.scrollTop = scroll.y;
  startBg();
  setTimeout(() => welcomeDialog(), 400);
}

/** The board's first width: the start page's width then (later window sizes never matter). */
function defaultWidth(root) {
  return Math.max(960, Math.min(1480, (root.clientWidth || 1200) - 56));
}
export async function resetStartLayout() { await renderStartPage.pending; resetLayout(); }
function resetLayout() {
  if (!board) return;
  board.reset(defaultWidth($('start-scroll')));
}
function refreshCard(id) { renderStartPage.rebuild?.(id); }

function h(tag, cls) { const e = document.createElement(tag); if (cls) e.className = cls; return e; }
function btn(ic, label, fn, { primary = false, title = '', act = '' } = {}) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `sp-btn${primary ? ' primary' : ''}`;
  b.title = title || label;
  if (act) b.dataset.act = act;
  b.innerHTML = `${icon(ic)}<span>${escapeHtml(label)}</span>`;
  b.addEventListener('click', fn);
  return b;
}

/** One card: move marker, icon, title, count at the right, body, resize marker. */
function card(id, ic, title, count, body, { bare = false, extra = null, fixed = false } = {}) {
  // fixed: the program-information card has no move / resize markers (user rule)
  const c = h('section', `sp-card sp-card-${id}${bare ? ' bare' : ''}${fixed ? ' fixed' : ''}`);
  c.dataset.card = id;
  const head = h('div', 'sp-card-head');
  head.innerHTML = (fixed ? '' : `<span class="mover" data-card-move="${id}" title="${escapeHtml(t('sp.moveCard'))}">${MOVE_SVG}</span>`)
    + (ic ? `<span class="h-ico">${icon(ic)}</span>` : '') + (title ? `<span class="h-title">${escapeHtml(title)}</span>` : '') + '<span class="grow"></span>';
  if (extra) head.appendChild(extra);
  if (count != null) head.insertAdjacentHTML('beforeend', `<span class="cnt">${escapeHtml(String(count))}</span>`);
  const b = h('div', 'sp-card-body');
  b.append(body);
  const grip = h('span', 'sp-resize');
  grip.dataset.cardResize = id;
  grip.title = t('sp.resizeCard');
  grip.innerHTML = GRIP_SVG;
  c.append(head, b);
  if (!fixed) c.append(grip);
  return c;
}

function heroBody() {
  const box = h('div', 'sp-hero');
  const tips = TIPS[getLang()] || TIPS.en;
  box.innerHTML = `<img src="./assets/icon.png" alt="" draggable="false"><div class="sp-hero-text"><h1>MySpeechMaster <small>V1.0.1</small></h1><p>${escapeHtml(t('app.desc'))}</p>`
    + `<div class="sp-tip">${icon('lightbulb')}<span><b>${escapeHtml(t('sp.tip'))}</b> ${escapeHtml(tips[tipIdx % tips.length])}</span><button type="button" class="sp-link more">${icon('chevronRight')}${escapeHtml(t('sp.more'))}</button></div></div><div class="sp-hero-btns"></div>`;
  box.querySelector('.more').addEventListener('click', () => { tipIdx++; refreshCard('hero'); });
  box.querySelector('.sp-hero-btns').append(btn('help', t('cmd.guide'), () => run('guide')), btn('lightbulb', t('tour.title'), () => run('tour')), btn('new', t('cmd.new'), () => run('new'), { primary: true }));
  return box;
}

function tiles(list) {
  const g = h('div', 'sp-tiles');
  for (const [ic, name, sub, fn] of list) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sp-tile';
    b.title = `${name} — ${sub}`;
    b.innerHTML = `<span class="t-ico">${icon(ic)}</span><span class="t-txt"><span class="t-name">${escapeHtml(name)}</span><span class="t-sub">${escapeHtml(sub)}</span></span>`;
    b.addEventListener('click', fn);
    g.appendChild(b);
  }
  return g;
}

// ── recent: grouped under subheadings (not tabs) ──
function recentKind(p) { return /\.(spch|myspeech)$/i.test(p) ? 'docs' : /\.(pptx|ppsx|potx|pptm|ppsm|potm|odp|otp|ppt|pps|pot)$/i.test(p) ? 'pptx' : 'other'; }
function recentBody(list) {
  const box = h('div', 'sp-recent');
  if (!list.length) { box.innerHTML = `<div class="sp-empty">${icon('info')}<span>${escapeHtml(t('sp.noRecent'))}</span></div>`; return box; }
  const groups = [['pinned', 'dfPin', 'df.pinned'], ['docs', 'document', 'sp.recentDocs'], ['pptx', 'pptx', 'sp.recentPptx'], ['other', 'folder', 'sp.recentOther']];   // pinned: package designfile
  for (const [kind, ic, label] of groups) {
    const items = list.filter((r) => (kind === 'pinned' ? r.pinned : !r.pinned && recentKind(r.path || '') === kind));
    if (!items.length) continue;
    const head = h('div', 'sp-sub');
    head.innerHTML = `${icon(ic)}<span>${escapeHtml(t(label))}</span><span class="cnt">${items.length}</span>`;
    box.appendChild(head);
    for (const r of items) {
      const it = h('div', 'sp-recent-item');
      it.title = r.path;
      it.innerHTML = `<span class="ri-ico">${icon(recentKind(r.path || '') === 'pptx' ? 'pptx' : 'document')}</span><span class="ri-name">${escapeHtml(r.name || r.path)}</span><span class="ri-path">${escapeHtml(String(r.path).replace(/[\\/][^\\/]*$/, ''))}</span><button type="button" class="ri-pin${r.pinned ? ' on' : ''}" title="${escapeHtml(t(r.pinned ? 'df.unpin' : 'df.pin'))}">${icon(r.pinned ? 'dfUnpin' : 'dfPin')}</button><button type="button" class="ri-x" title="${escapeHtml(t('sp.removeRecent'))}">${icon('close')}</button>`;   // ri-pin: package designfile
      it.addEventListener('click', (e) => {
        if (e.target.closest('.ri-x')) { settings.set('recent', (settings.get('recent') || []).filter((x) => x.path !== r.path)); refreshCard('recent'); return; }
        if (e.target.closest('.ri-pin')) { togglePinRecent(r.path); refreshCard('recent'); return; }   // package designfile
        files.openRecent(r);
      });
      box.appendChild(it);
    }
  }
  return box;
}
function recentExtra(list) {
  const b = btn('trash', t('sp.clearRecent'), () => { settings.set('recent', (settings.get('recent') || []).filter((x) => x.pinned)); refreshCard('recent'); }, { act: 'clear-recent' });   // pinned files stay: package designfile
  b.classList.add('sp-extra', 'small', 'danger');
  b.disabled = !list.length;
  return b;
}

// ── templates / samples: category chips (with counts) and groups with subheadings ──
function groupedGallery(items, cats, cur, onCat, kind) {
  const box = h('div', 'sp-gallery');
  const chips = h('div', 'sp-filter');
  for (const c of [{ id: 'all' }, ...cats]) {
    const n = c.id === 'all' ? items.length : items.filter((x) => x.cat === c.id).length;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cur === c.id ? 'on' : '';
    b.dataset.cat = c.id;
    b.innerHTML = `${escapeHtml(c.id === 'all' ? t('cat.all') : L(c))}<span class="n">${n}</span>`;
    b.addEventListener('click', () => onCat(c.id));
    chips.appendChild(b);
  }
  const more = btn(kind === 'templates' ? 'template' : 'sample', t(kind === 'templates' ? 'cmd.templates' : 'cmd.samples'), () => galleryDialog(kind, cur));
  more.classList.add('small');
  chips.appendChild(more);
  box.appendChild(chips);
  const groups = h('div', 'sp-groups');
  for (const c of cats) {
    if (cur !== 'all' && cur !== c.id) continue;
    const list = items.filter((x) => x.cat === c.id);
    const g = h('div', 'sp-group');
    g.dataset.cat = c.id;
    g.innerHTML = `<div class="sp-sub">${icon(kind === 'templates' ? 'template' : 'sample')}<span>${escapeHtml(L(c))}</span><span class="cnt">${list.length}</span></div>`;
    const row = h('div', 'sp-thumbs');
    row.style.setProperty('--n', list.length);
    for (const it of list) {
      const th = h('div', 'sp-thumb');
      th.title = `${L(it)} — ${getLang() === 'ko' ? it.descKo : it.descEn}`;
      th.dataset.id = it.id;
      const prev = h('div', 'st-prev');
      prev.lazy = () => prev.appendChild(fitThumb(it, 132, 74));
      const name = h('div', 'st-name');
      name.textContent = L(it);
      th.append(prev, name);
      th.addEventListener('click', () => openGalleryItem(it));   // a sample opens its file as an untitled copy
      row.appendChild(th);
    }
    g.appendChild(row);
    groups.appendChild(g);
  }
  box.appendChild(groups);
  return box;
}
/** Thumbnails are drawn when they scroll into view (80 slide renders would stall the page). */
function lazyThumbs(rootEl) {
  const pending = [...rootEl.querySelectorAll('.st-prev')].filter((p) => p.lazy && !p.childElementCount);
  if (!pending.length) return;
  if (typeof IntersectionObserver === 'undefined') { pending.forEach((p) => p.lazy()); return; }
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { io.unobserve(e.target); if (!e.target.childElementCount) e.target.lazy(); }
  }, { rootMargin: '200px' });
  pending.forEach((p) => io.observe(p));
}

async function newSized(preset) {
  const doc = newDoc({ theme: preset.startsWith('poster') ? 'neon' : preset.startsWith('card') ? 'blush' : 'classic', preset, author: settings.get('author') });
  await openBuilt(doc);
}

// ── the moving background card (24 scenes, as MyCapture's / MyUMLMaker's) ──
export const shuffleLabel = (s) => (s === 0 ? t('bg.shuffle.off') : s < 60 ? t('bg.shuffle.seconds', { n: s }) : t('bg.shuffle.minutes', { n: s / 60 }));

/** The background controls (start card and Settings › Start Screen share them). */
export function backgroundBody() {
  wire();
  const o = opts();
  const box = h('div', 'sp-bgbox');
  const grid = h('div', 'bg-grid');
  grid.setAttribute('role', 'radiogroup');
  for (const kind of START_BG_KINDS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `bg-tile${o.kind === kind ? ' on' : ''}`;
    b.dataset.kind = kind;
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(o.kind === kind));
    b.title = t(`bg.kind.${kind}`) + (['stage', 'deck', 'charts', 'spotlight'].includes(kind) ? ` — ${t(`bg.detail.${kind}`)}` : '');
    b.innerHTML = `${icon(SCENE_ICONS[kind])}<span>${escapeHtml(t(`bg.kind.${kind}`))}</span>`;
    b.addEventListener('click', () => setBg({ startBgKind: kind }));
    grid.appendChild(b);
  }
  const radio = (key, value, on, ic, label) => {
    const b = btn(ic, label, () => setBg({ [key]: value }));
    b.classList.add('small');
    b.classList.toggle('on', on);
    b.dataset[key] = String(value);
    return b;
  };
  const row1 = h('div', 'sp-controls');
  const motions = h('div', 'sp-seg');
  motions.innerHTML = `<span class="sp-lbl">${icon('play')}${escapeHtml(t('bg.motion'))}</span>`;
  for (const m of START_BG_MOTIONS) motions.appendChild(radio('startBgMotion', m, o.motion === m, MOTION_ICONS[m], t(`bg.motion.${m}`)));
  const rnd = btn('shuffle', t('bg.random'), () => setBg({ startBgKind: otherScene(opts().kind) }), { title: t('bg.randomTip'), act: 'bg-random' });
  rnd.classList.add('small');
  const shuffles = h('div', 'sp-seg');
  shuffles.innerHTML = `<span class="sp-lbl">${icon('clock')}${escapeHtml(t('bg.shuffle'))}</span>`;
  for (const s of START_BG_SHUFFLE) shuffles.appendChild(radio('startBgShuffle', s, o.shuffle === s, s ? 'clock' : 'stop', shuffleLabel(s)));
  row1.append(motions, rnd, shuffles);
  const row2 = h('div', 'sp-controls');
  const slider = (key, range, ic, label, value, disabled) => {
    const l = h('label', 'sp-slider');
    l.title = label;
    l.innerHTML = `${icon(ic)}<span>${escapeHtml(label)}</span><input type="range" min="${range.min}" max="${range.max}" step="${range.step}" value="${value}" data-key="${key}" ${disabled ? 'disabled' : ''}><output>${value}%</output>`;
    const inp = l.querySelector('input');
    inp.addEventListener('input', () => { l.querySelector('output').textContent = `${inp.value}%`; setBg({ [key]: Number(inp.value) }, { rebuild: false }); });
    inp.addEventListener('keydown', (e) => e.stopPropagation());
    return l;
  };
  const reset = btn('refresh', t('bg.reset'), () => setBg({ ...START_DEFAULTS }), { act: 'bg-reset' });
  reset.classList.add('small');
  row2.append(
    slider('startBgSpeed', START_BG_SPEED, 'speed', t('bg.speed'), o.speed, o.motion === 'off'),
    slider('startBgTransparency', START_BG_TRANSPARENCY, 'opacity', t('bg.transparency'), o.transparency, o.motion === 'off'),
    slider('startCardTransparency', START_CARD_TRANSPARENCY, 'cardOpacity', t('bg.cardTransparency'), o.cardTransparency, false),
    reset,
  );
  box.append(grid, row1, row2);
  return box;
}

/** Changes background settings; the background and the controls follow (settings listener). */
export function setBg(patch, { rebuild = true } = {}) {
  if ('startBgKind' in patch) lastSceneChange = Date.now();
  if ('startBgMotion' in patch) settings.v.startAnim = patch.startBgMotion === 'animated';
  setBg.quiet = !rebuild;
  for (const [k, v] of Object.entries(patch)) settings.set(k, v);
  setBg.quiet = false;
}

function applyCardAlpha() {
  const v = `${100 - opts().cardTransparency}%`;
  document.getElementById('start-page')?.style.setProperty('--sp-card-alpha', v);
}

function wire() {
  if (wired) return;
  wired = true;
  // the theme is applied to <html> after the 'uiTheme' setting changes (and a user theme edit may keep
  // the same setting): repaint the background from the colours actually shown, once they are
  let lastColors = '';
  new MutationObserver(() => requestAnimationFrame(() => {
    const now = getComputedStyle(document.documentElement).getPropertyValue('--bg-primary') + getComputedStyle(document.documentElement).getPropertyValue('--accent');
    if (now === lastColors) return;
    lastColors = now;
    bg?.refresh();
  })).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-theme-kind', 'style'] });
  settings.on('change', (k) => {
    if (!['startBgKind', 'startBgMotion', 'startBgSpeed', 'startBgTransparency', 'startCardTransparency', 'startBgShuffle', 'startAnim', 'uiTheme', '*'].includes(k)) return;
    applyCardAlpha();
    if (k === 'uiTheme' || k === '*') bg?.refresh();
    bg?.sync();
    if (!setBg.quiet && k !== 'uiTheme') {
      // rebuild the controls wherever they are shown (start card, settings window)
      if (!$('start-page')?.hidden) refreshCard('background');
      setBg.onChange?.();
    }
  });
  // automatic scene change
  setInterval(() => {
    const o = opts();
    if ($('start-page')?.hidden || document.hidden || !o.shuffle || o.motion !== 'animated') { lastSceneChange = Date.now(); return; }
    if (Date.now() - lastSceneChange >= o.shuffle * 1000) setBg({ startBgKind: otherScene(o.kind) });
  }, 1000);
}

function startBg() {
  const cv = document.querySelector('#start-page .start-bg');
  if (!cv) return;
  const reduced = !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (!bg || bg.canvas !== cv) { bg?.destroy(); bg = new StartBackground(cv, { get: (k) => settings.get(k), reduced }); }
  bg.refresh();
  bg.start();
}
export function stopStartBg() { bg?.stop(); }
/** For tests: the background object (scene, frames drawn). */
export const startBackground = () => bg;
export const startBoardApi = () => board;
