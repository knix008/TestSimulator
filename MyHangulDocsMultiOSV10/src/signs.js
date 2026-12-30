// The tab of signs in the left panel: emoji, icons, faces written with letters, and symbols. The names and
// pictures are files of their own (assets/signs), read when the tab is first opened; a picture in a document is a
// PNG drawn here, so that it looks and prints the same everywhere.
import { icon } from './icons.js';
import { T } from './i18n.js';
import { escapeHtml as esc } from './ui/dom.js';
import { GROUPS } from './windows/symbols.js';
import { recall, remember } from './windows/kit.js';
import { FACES, english } from './signwords.js';
import * as native from './platform/native.js';

const KINDS = () => [['emoji', 'emoji', T('이모지', 'Emoji')], ['icons', 'patternGallery', T('아이콘', 'Icons')], ['faces', 'comment', T('글자 표정', 'Text faces')], ['symbols', 'symbol', T('기호', 'Symbols')]];
const TONES = ['', '\u{1F3FB}', '\u{1F3FC}', '\u{1F3FD}', '\u{1F3FE}', '\u{1F3FF}'];
const EMOJI_FONT = '"Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';
/** Cells made at a time; more come as the list is scrolled. */
const PART = 240;
const files = {};
const load = (name) => (files[name] ??= fetch(new URL(`assets/signs/${name}.json`, document.baseURI)).then((r) => { if (!r.ok) throw new Error(`${name}: ${r.status}`); return r.json(); }).catch((error) => { delete files[name]; throw error; }));

export const svgOf = (x, style, color, size = 24) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round">${style === 'filled' && x[5] ? `<path d="${x[5]}" fill="${color}"/>` : `${x[3] ? `<path d="${x[3]}" stroke="${color}" stroke-width="2"/>` : ''}${x[4] ? `<path d="${x[4]}" fill="${color}"/>` : ''}`}</svg>`;
async function iconPng(x, style, color, px = 384) {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgOf(x, style, color, px))}`;
  await img.decode();
  const c = Object.assign(document.createElement('canvas'), { width: px, height: px });
  c.getContext('2d').drawImage(img, 0, 0, px, px);
  return c;
}
const flagSvg = (inner, size = 24) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 36 36">${inner}</svg>`;
/** What the letters of this computer cannot draw: signs without a picture are left out, flags are drawn from pictures. */
function lacks() {
  const g = document.createElement('canvas').getContext('2d'); g.font = `32px ${EMOJI_FONT}`;
  const wide = (ch) => Math.round(g.measureText(ch).width * 10); const none = wide('\u{10FFFD}'); const one = wide('\u{1F600}');
  return { flags: wide('\u{1F1F0}\u{1F1F7}') !== one, sign: (ch) => none !== one && wide(ch) === none };
}
/** An emoji without the empty space around it. */
async function emojiPng(ch, flag, px = 256) {
  const c = Object.assign(document.createElement('canvas'), { width: px * 2, height: px * 2 });
  const g = c.getContext('2d', { willReadFrequently: true });
  g.font = `${px}px ${EMOJI_FONT}`; g.textBaseline = 'middle'; g.textAlign = 'center'; 
  if (flag) { const img = new Image(); img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(flagSvg(flag, px))}`; await img.decode(); g.drawImage(img, px / 2, px / 2, px, px); } else g.fillText(ch, px, px);
  const d = g.getImageData(0, 0, px * 2, px * 2).data; let [l, t, r, b] = [px * 2, px * 2, 0, 0];
  for (let i = 3, n = 0; i < d.length; i += 4, n += 1) if (d[i] > 8) { const x = n % (px * 2); const y = (n / (px * 2)) | 0; if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > b) b = y; }
  if (r < l) return null;
  const side = Math.max(r - l, b - t) + 1;
  const out = Object.assign(document.createElement('canvas'), { width: side, height: side });
  out.getContext('2d').drawImage(c, l - (side - (r - l + 1)) / 2, t - (side - (b - t + 1)) / 2, side, side, 0, 0, side, side);
  return out;
}

export function makeSigns(app) {
  const box = document.createElement('div'); box.className = 'signs';
  const s = { kind: 'emoji', emoji: 'all', icons: 'all', faces: 'all', symbols: 'all', style: 'outline', color: '#1f2937', size: 0, tone: 0, as: 'picture', ...recall('signs', {}) };
  const keep = () => remember('signs', s);
  let recent = recall('signsRecent', []); let query = ''; let list = []; let made = 0; let turn = 0; let data = {}; let language = '';
  const toned = (x) => (s.tone && x[5] ? `${String.fromCodePoint(x[0].codePointAt(0))}${TONES[s.tone]}${x[0].slice(String.fromCodePoint(x[0].codePointAt(0)).length).replace(/^\ufe0f/, '')}` : x[0]);

  /** The groups of the kind that is open: [id, name, how many]. */
  function groups() {
    if (s.kind === 'emoji') return (data.emoji?.groups ?? []).map((g, i) => [String(i), T(g.ko, g.en), g.list.length]);
    if (s.kind === 'icons') return (data.icons?.groups ?? []).map((g, i) => [String(i), T(g.ko, g.en), data.icons.count[i]]);
    if (s.kind === 'faces') return FACES(T).map((g, i) => [String(i), g[0], g[2].length]);
    return GROUPS().map(([id, name, all]) => [id, name, [...all].length]);
  }
  /** What the list shows: { key, face, name, item }. */
  function wanted() {
    const q = query.trim().toLowerCase(); const g = s[s.kind];
    if (!q && g === 'recent') return recent.filter((r) => r.kind === s.kind).map((r) => find(r)).filter(Boolean);
    const words = q.split(/\s+/).filter(Boolean);
    if (s.kind === 'emoji') return (data.emoji?.groups ?? []).filter((_, i) => q || g === 'all' || g === String(i)).flatMap((x) => x.list).filter((x) => words.every((w) => x[0] === w || `${x[1]} ${x[3]} ${x[2]} ${x[4]}`.toLowerCase().includes(w)));
    if (s.kind === 'icons') {
      const all = data.icons?.icons ?? [];
      const some = s.style === 'filled' ? all.filter((x) => x[5]) : all;
      if (!q) return g === 'all' ? some : some.filter((x) => String(x[1]) === g);
      const any = words.map((w) => (/[가-힣]/.test(w) ? english(w) : [w]));
      const found = some.map((x) => {
        const name = x[0].split('-');
        let mark = 0;
        for (const w of any) { const m = Math.max(0, ...w.map((v) => (x[0] === v ? 4 : name.includes(v) || x[0].startsWith(`${v}-`) ? 3 : x[0].includes(v) ? 2 : ` ${x[2]} `.includes(` ${v}`) && v.length > 2 ? 1 : 0))); if (!m) return null; mark += m; }
        return [mark, x];
      }).filter(Boolean);
      // Names of groups count too: "날씨", "동물".
      const inGroup = data.icons.groups.flatMap((x, i) => (words.length === 1 && (x.ko.includes(q) || x.en.toLowerCase().includes(q)) ? [i] : []));
      const more = some.filter((x) => inGroup.includes(x[1]));
      return [...new Set([...found.sort((a, b) => b[0] - a[0]).map((x) => x[1]), ...more])];
    }
    if (s.kind === 'faces') return FACES(T).filter((x, i) => (q ? words.every((w) => `${x[0]} ${x[1]} ${x[2].join(' ')}`.toLowerCase().includes(w)) : g === 'all' || g === String(i))).flatMap((x) => x[2]);
    return [...new Set(GROUPS().filter(([id, name]) => (q ? name.toLowerCase().includes(q) : g === 'all' || g === id)).flatMap((x) => [...x[2]]).concat(q && [...q].length === 1 ? [q] : []))];
  }
  const keyOfItem = (x) => (typeof x === 'string' ? x : x[0]);
  function find(r) {
    if (r.kind === 'emoji') for (const g of data.emoji?.groups ?? []) { const x = g.list.find((e) => e[0] === r.key); if (x) return x; }
    if (r.kind === 'icons') return data.icons?.icons.find((x) => x[0] === r.key);
    return r.kind === 'emoji' ? null : r.key;
  }
  function cell(x, i) {
    if (s.kind === 'emoji') return `<button type="button" class="sign" data-sign="${i}" title="${esc(T(x[1], x[2]))}" aria-label="${esc(T(x[1], x[2]))}">${data.flags?.[x[0]] ? flagSvg(data.flags[x[0]]) : toned(x)}</button>`;
    if (s.kind === 'icons') return `<button type="button" class="sign" data-sign="${i}" title="${esc(x[0].replaceAll('-', ' '))}" aria-label="${esc(x[0])}">${svgOf(x, s.style, 'currentColor')}</button>`;
    return `<button type="button" class="sign" data-sign="${i}" title="${esc(x)}">${esc(x)}</button>`;
  }
  function more() {
    const grid = box.querySelector('.sign-grid'); if (!grid || made >= list.length) return;
    grid.insertAdjacentHTML('beforeend', list.slice(made, made + PART).map((x, i) => cell(x, made + i)).join(''));
    made = Math.min(list.length, made + PART);
  }
  function fill() {
    list = wanted(); made = 0;
    const grid = box.querySelector('.sign-grid');
    grid.className = `sign-grid ${s.kind}`; grid.replaceChildren(); grid.scrollTop = 0;
    if (s.kind === 'icons') grid.style.setProperty('--sign-color', s.color);
    if (!list.length) grid.innerHTML = `<div class="panel-empty">${icon('info')}<span>${query ? T('맞는 것이 없습니다. 다른 말로 찾아보세요', 'Nothing found. Try another word') : T('아직 쓴 것이 없습니다', 'Nothing used yet')}</span></div>`;
    more();
    box.querySelector('.sign-count').textContent = T(`${list.length.toLocaleString()}개`, `${list.length.toLocaleString()} signs`);
  }
  const option = (v, name, now, glyph) => `<option value="${v}" ${String(v) === String(now) ? 'selected' : ''} data-icon="${glyph}">${esc(name)}</option>`;
  function draw() {
    const md = app.doc.kind === 'md';
    language = T('ko', 'en');
    const sizes = [[0, T('글자 크기에 맞춤', 'As large as the text')], ...[5, 8, 10, 15, 20, 30, 50].map((n) => [n, `${n} mm`])];
    const picture = !md && (s.kind === 'icons' || (s.kind === 'emoji' && s.as === 'picture'));
    box.innerHTML = `<div class="sign-kinds segmented" role="tablist">${KINDS().map(([id, g, name]) => `<button type="button" class="segment ${id === s.kind ? 'active' : ''}" data-kind="${id}" role="tab" aria-selected="${id === s.kind}" title="${esc(name)}" aria-label="${esc(name)}">${icon(g)}</button>`).join('')}</div>
      <label class="nav-field sign-find">${icon('search')}<input type="search" value="${esc(query)}" placeholder="${esc(T('이름으로 찾기 (예: 하트)', 'Find by name (heart)'))}" spellcheck="false"/></label>
      <select class="sign-group" aria-label="${T('묶음', 'Group')}">${option('all', T('전체', 'All'), s[s.kind], 'patternGallery')}${option('recent', T('최근에 쓴 것', 'Used lately'), s[s.kind], 'recent')}${groups().map(([id, name, n]) => option(id, `${name} (${n})`, s[s.kind], KINDS().find((k) => k[0] === s.kind)[1])).join('')}</select>
      ${s.kind === 'icons' ? `<div class="sign-row"><span class="segmented"><button type="button" class="segment ${s.style === 'outline' ? 'active' : ''}" data-style="outline" title="${T('선 모양', 'Outline')}">${icon('signLine')}<span>${T('선', 'Line')}</span></button><button type="button" class="segment ${s.style === 'filled' ? 'active' : ''}" data-style="filled" title="${T('채운 모양', 'Filled')}">${icon('signFilled')}<span>${T('채움', 'Filled')}</span></button></span><input type="color" class="sign-color" value="${s.color}" title="${T('색', 'Colour')}" aria-label="${T('색', 'Colour')}"/></div>` : ''}
      ${s.kind === 'emoji' ? `<div class="sign-row">${md ? '' : `<select class="sign-as" aria-label="${T('넣는 방법', 'Put in as')}">${option('picture', T('그림으로', 'As a picture'), s.as, 'picture')}${option('text', T('글자로', 'As a letter'), s.as, 'textTool')}</select>`}<select class="sign-tone" aria-label="${T('피부색', 'Skin tone')}">${TONES.map((t, i) => option(i, `✋${t}`, s.tone, 'palette')).join('')}</select></div>` : ''}
      ${picture ? `<select class="sign-size" aria-label="${T('크기', 'Size')}">${sizes.map(([n, name]) => option(n, name, s.size, 'resetSize')).join('')}</select>` : ''}
      <div class="sign-grid"></div><div class="sign-foot"><span class="sign-count"></span></div>`;
    box.dataset.for = md ? 'md' : 'hwp';
    box.querySelector('.sign-grid').addEventListener('scroll', (e) => { const g = e.target; if (g.scrollTop + g.clientHeight > g.scrollHeight - 300) more(); }, { passive: true });
  }
  async function show() {
    const mine = ++turn;
    draw();
    const want = { emoji: 'emoji', icons: 'icons' }[s.kind];
    if (want && !data[want]) {
      box.querySelector('.sign-grid').innerHTML = `<div class="panel-empty">${icon('hourglass')}<span>${T('불러오는 중…', 'Loading…')}</span></div>`;
      const got = await load(want);
      if (want === 'icons') { got.count = got.groups.map(() => 0); for (const x of got.icons) got.count[x[1]] += 1; }
      if (want === 'emoji') {
        const no = lacks(); for (const g of got.groups) g.list = g.list.filter((x) => !no.sign(x[0]));
        if (no.flags) {
          data.flags = await load('flags'); const isFlag = /^[\u{1F1E6}-\u{1F1FF}]{2}$/u;
          for (const g of got.groups) g.list = g.list.filter((x) => data.flags[x[0]] || !isFlag.test(x[0]));
        }
      }
      data[want] = got;
      if (mine !== turn) return;
      draw();
    }
    fill();
  }
  /** Puts a sign at the caret. */
  async function insert(x) {
    const d = app.doc; const key = keyOfItem(x);
    recent = [{ kind: s.kind, key }, ...recent.filter((r) => r.kind !== s.kind || r.key !== key)].slice(0, 200); remember('signsRecent', recent);
    const letters = s.kind === 'emoji' ? toned(x) : s.kind === 'icons' ? '' : x;
    if (d.kind === 'md') {
      if (letters) { d.view.ed.say(letters); d.view.focus?.(); return; }
      const c = await iconPng(x, s.style, s.color, 96);
      const blob = await new Promise((done) => { c.toBlob(done, 'image/png'); });
      await d.view.dropPicture({ file: new File([blob], `${x[0]}.png`, { type: 'image/png' }) });
      return;
    }
    if (letters && !(s.kind === 'emoji' && s.as === 'picture')) { app.run('insert_text', { text: letters }); app.view.focus(); return; }
    const c = s.kind === 'icons' ? await iconPng(x, s.style, s.color) : await emojiPng(letters, data.flags?.[x[0]]);
    if (!c) { app.run('insert_text', { text: letters }); return; }
    const size = s.size || Math.max(2, app.view.state.format.char.size * 0.3528 * 1.05);
    app.run('insert_sign', { data: c.toDataURL('image/png').split(',')[1], width: size, height: size, desc: s.kind === 'icons' ? x[0].replaceAll('-', ' ') : T(x[1], x[2]) });
    app.view.focus();
  }
  const failed = (error) => app.failed(error);
  box.addEventListener('mousedown', (e) => { if (e.target.closest('.sign')) e.preventDefault(); });
  box.addEventListener('click', (e) => {
    const k = e.target.closest('[data-kind]')?.dataset.kind; const st = e.target.closest('[data-style]')?.dataset.style; const i = e.target.closest('[data-sign]')?.dataset.sign;
    if (k) { s.kind = k; keep(); show().catch(failed); } else if (st) { s.style = st; keep(); draw(); fill(); } else if (i !== undefined) insert(list[i]).catch(failed);
    if (k || st || i !== undefined) e.stopPropagation();
  });
  box.addEventListener('input', (e) => {
    e.stopPropagation();
    if (e.target.matches('.sign-find input')) { query = e.target.value; fill(); }
    if (e.target.matches('.sign-color')) { s.color = e.target.value; keep(); box.querySelector('.sign-grid').style.setProperty('--sign-color', s.color); }
  });
  box.addEventListener('change', (e) => {
    e.stopPropagation(); const v = e.target.value;
    if (e.target.matches('.sign-group')) { s[s.kind] = v; query = ''; box.querySelector('.sign-find input').value = ''; keep(); fill(); }
    if (e.target.matches('.sign-as')) { s.as = v; keep(); draw(); fill(); }
    if (e.target.matches('.sign-tone')) { s.tone = Number(v); keep(); fill(); }
    if (e.target.matches('.sign-size')) { s.size = Number(v); keep(); }
  });
  box.addEventListener('keydown', (e) => e.stopPropagation());
  return {
    /** Stands in the panel: the same element each time, so that nothing typed or scrolled is lost. */
    mount(host) {
      if (host.firstChild === box && box.dataset.for === app.doc.kind && language === T('ko', 'en')) return;
      host.replaceChildren(box);
      if (!box.firstChild || box.dataset.for !== app.doc.kind || language !== T('ko', 'en')) show().catch(failed);
    },
    show, insert, state: s,
  };
}
