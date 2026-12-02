// Package online — DOM-free model: add-in elements (poll, QR code, timer, progress bar), poll
// answers / tallies / CSV, and the key-less picture / video / 3D search services (Openverse,
// Wikimedia Commons): request URLs, response parsing, licences, client-side filters, attribution.
// Architecture.md › Extension: online.
import { uid } from '../core/util.js';

export const ADDIN_KINDS = ['poll', 'qrcode', 'timer', 'progress'];
export const POLL_KINDS = ['choice', 'quiz', 'wordcloud', 'rating', 'text'];
export const POLL_CHARTS = ['bar', 'column', 'pie', 'doughnut'];
export const TIMER_STYLES = ['digital', 'ring', 'bar'];
export const TIMER_ENDS = ['none', 'flash', 'sound', 'next'];
export const PROGRESS_STYLES = ['bar', 'dots', 'segments', 'text'];
export const QR_STYLES = ['square', 'dots', 'rounded'];

/** Built-in add-ins (Insert › Add-ins, the Add-ins manager). */
export const ADDINS = [
  { id: 'onlinePictures', icon: 'onlPictures', cmd: 'onlinePictures' },
  { id: 'polls', icon: 'onlPoll', cmd: 'insertPoll' },
  { id: 'qrcode', icon: 'onlQr', cmd: 'insertQr' },
  { id: 'timer', icon: 'onlTimer', cmd: 'insertTimer' },
  { id: 'progress', icon: 'onlProgress', cmd: 'insertProgress' },
  { id: 'agenda', icon: 'onlAgenda', cmd: 'insertAgenda' },
  { id: 'lorem', icon: 'onlLorem', cmd: 'insertLorem' },
];
/** Enabled map from the `addins` setting (missing = enabled). */
export function addinsEnabled(setting) {
  const s = setting && typeof setting === 'object' ? setting : {};
  return Object.fromEntries(ADDINS.map((a) => [a.id, s[a.id] !== false]));
}

const pick = (v, list, d) => (list.includes(v) ? v : d);
const num = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

export function pollDefaults() {
  return { kind: 'choice', question: '', choices: ['', ''], correct: [], multiple: false, scale: 5, chart: 'bar', showQr: true, showCount: true,
    resultsMode: 'live', revealed: false, open: true, maxWords: 3, responses: [] };
}
export function qrDefaults() { return { text: 'https://', ecl: 'M', dark: '#000000', light: '#ffffff', style: 'square', quiet: true, caption: '' }; }
export function timerDefaults() { return { mode: 'countdown', seconds: 300, autoStart: true, style: 'digital', color: 'theme:accent1', textColor: 'theme:text', endAction: 'flash', endText: '', warnAt: 30 }; }
export function progressDefaults() { return { style: 'bar', color: 'theme:accent1', track: '#80808040', showText: false, skipFirst: false }; }

/** makeElement('addin', props) fields (before normalisation). */
export function addinDefaults(kind = 'poll') {
  const k = pick(kind, ADDIN_KINDS, 'poll');
  const size = { poll: [760, 430], qrcode: [220, 220], timer: [260, 110], progress: [1280, 8] }[k];
  return { addin: k, w: size[0], h: size[1], ...(k === 'poll' ? { poll: pollDefaults() } : k === 'qrcode' ? { qr: qrDefaults() } : k === 'timer' ? { timer: timerDefaults() } : { progress: progressDefaults() }) };
}

/** Defaults and value ranges of an add-in element (in place, returns it). */
export function normalizeAddin(e) {
  e.addin = pick(e.addin, ADDIN_KINDS, 'poll');
  if (e.addin === 'poll') {
    const p = e.poll = { ...pollDefaults(), ...(e.poll || {}) };
    p.kind = pick(p.kind, POLL_KINDS, 'choice');
    p.question = String(p.question ?? '');
    p.choices = Array.isArray(p.choices) ? p.choices.map((c) => String(c ?? '')).slice(0, 12) : ['', ''];
    if (p.choices.length < 2 && (p.kind === 'choice' || p.kind === 'quiz')) while (p.choices.length < 2) p.choices.push('');
    p.correct = Array.isArray(p.correct) ? [...new Set(p.correct.map(Number).filter((i) => Number.isInteger(i) && i >= 0 && i < p.choices.length))] : [];
    p.multiple = !!p.multiple;
    p.scale = Math.round(num(p.scale, 3, 10, 5));
    p.chart = pick(p.chart, POLL_CHARTS, 'bar');
    p.showQr = p.showQr !== false; p.showCount = p.showCount !== false;
    p.resultsMode = pick(p.resultsMode, ['live', 'reveal'], 'live');
    p.revealed = !!p.revealed; p.open = p.open !== false;
    p.maxWords = Math.round(num(p.maxWords, 1, 10, 3));
    p.responses = Array.isArray(p.responses) ? p.responses.filter((r) => r && typeof r.voter === 'string').map((r) => ({ voter: r.voter, answer: r.answer, time: String(r.time || '') })) : [];
  } else if (e.addin === 'qrcode') {
    const q = e.qr = { ...qrDefaults(), ...(e.qr || {}) };
    q.text = String(q.text ?? ''); q.ecl = pick(q.ecl, ['L', 'M', 'Q', 'H'], 'M'); q.style = pick(q.style, QR_STYLES, 'square');
    q.quiet = q.quiet !== false; q.caption = String(q.caption ?? ''); q.dark ||= '#000000'; q.light ||= '#ffffff';
  } else if (e.addin === 'timer') {
    const tm = e.timer = { ...timerDefaults(), ...(e.timer || {}) };
    tm.mode = pick(tm.mode, ['countdown', 'countup'], 'countdown'); tm.seconds = Math.round(num(tm.seconds, 1, 359999, 300));
    tm.autoStart = tm.autoStart !== false; tm.style = pick(tm.style, TIMER_STYLES, 'digital'); tm.endAction = pick(tm.endAction, TIMER_ENDS, 'flash');
    tm.endText = String(tm.endText ?? ''); tm.warnAt = Math.round(num(tm.warnAt, 0, 3600, 30)); tm.color ||= 'theme:accent1'; tm.textColor ||= 'theme:text';
  } else {
    const pr = e.progress = { ...progressDefaults(), ...(e.progress || {}) };
    pr.style = pick(pr.style, PROGRESS_STYLES, 'bar'); pr.showText = !!pr.showText; pr.skipFirst = !!pr.skipFirst; pr.color ||= 'theme:accent1'; pr.track ||= '#80808040';
  }
  return e;
}

/** Every element list of a document (slides, masters, layouts) — DOM-free walk. */
function eachList(doc, fn) {
  for (const s of doc.slides || []) fn(s.elements);
  for (const m of doc.masters || []) { fn(m.elements); for (const l of m.layouts || []) fn(l.elements); }
  if (doc.master?.elements) fn(doc.master.elements);
}
export function walkAll(doc, fn) {
  const visit = (list, slide) => { for (const e of list || []) { fn(e, slide); if (e.type === 'group') visit(e.children, slide); } };
  for (const s of doc.slides || []) visit(s.elements, s);
  for (const m of doc.masters || []) { visit(m.elements, null); for (const l of m.layouts || []) visit(l.elements, null); }
}
/** normalizeDoc hook: add-in elements anywhere in the document. */
export function normalizeOnlineDoc(doc) {
  eachList(doc, (list) => { const visit = (l) => { for (const e of l || []) { if (e.type === 'addin') normalizeAddin(e); if (e.type === 'group') visit(e.children); } }; visit(list); });
  return doc;
}

// ── polls ──
/** Validates an answer for a poll; returns the clean value or undefined. */
export function cleanAnswer(poll, answer) {
  if (poll.kind === 'choice' || poll.kind === 'quiz') {
    const list = (Array.isArray(answer) ? answer : [answer]).map(Number).filter((i) => Number.isInteger(i) && i >= 0 && i < poll.choices.length);
    const uniq = [...new Set(list)];
    if (!uniq.length) return undefined;
    return poll.multiple ? uniq.sort((a, b) => a - b) : [uniq[0]];
  }
  if (poll.kind === 'rating') { const n = Math.round(Number(answer)); return Number.isInteger(n) && n >= 1 && n <= poll.scale ? n : undefined; }
  const s = String(answer ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return undefined;
  return poll.kind === 'wordcloud' ? s.slice(0, 40) : s.slice(0, 500);
}
/** Adds a voter's answer (choice / quiz / rating / text replace the voter's earlier one, a word
 *  cloud keeps the last `maxWords` words per voter). Returns true when the poll changed. */
export function applyAnswer(poll, { voter, answer, time } = {}) {
  if (!poll || !poll.open || typeof voter !== 'string' || !voter || voter.length > 80) return false;
  const v = cleanAnswer(poll, answer);
  if (v === undefined) return false;
  const rec = { voter, answer: v, time: time || new Date().toISOString() };
  if (poll.kind === 'wordcloud') {
    const mine = poll.responses.filter((r) => r.voter === voter);
    if (mine.length >= poll.maxWords) poll.responses.splice(poll.responses.indexOf(mine[0]), 1);
    poll.responses.push(rec);
    return true;
  }
  const i = poll.responses.findIndex((r) => r.voter === voter);
  if (i >= 0) { if (JSON.stringify(poll.responses[i].answer) === JSON.stringify(v)) return false; poll.responses.splice(i, 1); }
  poll.responses.push(rec);
  return true;
}
/** A word cloud entry as a counting key (case and punctuation folded). */
export const wordKey = (s) => String(s).toLowerCase().normalize('NFC').replace(/[\s"'`.,!?;:()[\]{}<>]+/g, ' ').trim();

/** Counts of a poll: { voters, total, counts, percents, average, words: [[text, n]], texts, correctVoters }. */
export function tallyPoll(poll) {
  const voters = new Set(poll.responses.map((r) => r.voter)).size;
  const out = { voters, total: poll.responses.length, counts: [], percents: [], average: null, words: [], texts: [], correctVoters: 0 };
  if (poll.kind === 'choice' || poll.kind === 'quiz') {
    out.counts = poll.choices.map(() => 0);
    for (const r of poll.responses) for (const i of r.answer || []) if (i < out.counts.length) out.counts[i]++;
    if (poll.kind === 'quiz' && poll.correct.length) {
      const want = [...poll.correct].sort((a, b) => a - b).join(',');
      out.correctVoters = poll.responses.filter((r) => [...(r.answer || [])].sort((a, b) => a - b).join(',') === want).length;
    }
  } else if (poll.kind === 'rating') {
    out.counts = Array.from({ length: poll.scale }, () => 0);
    let sum = 0;
    for (const r of poll.responses) { out.counts[r.answer - 1]++; sum += r.answer; }
    out.average = poll.responses.length ? Math.round((sum / poll.responses.length) * 10) / 10 : null;
  } else if (poll.kind === 'wordcloud') {
    const m = new Map();
    for (const r of poll.responses) { const k = wordKey(r.answer); if (!k) continue; const cur = m.get(k); if (cur) cur[1]++; else m.set(k, [String(r.answer).trim(), 1]); }
    out.words = [...m.values()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 60);
  } else {
    out.texts = poll.responses.slice().reverse().map((r) => String(r.answer));
  }
  const base = poll.kind === 'choice' && poll.multiple ? voters : out.counts.reduce((a, b) => a + b, 0);
  out.percents = out.counts.map((c) => (base ? Math.round((c / base) * 100) : 0));
  return out;
}
/** What a phone sees (no responses, the correct answer only once revealed). */
export function pollForVoters(el) {
  if (!el?.poll) return null;
  const p = el.poll;
  return { id: el.id, kind: p.kind, question: p.question, choices: p.kind === 'choice' || p.kind === 'quiz' ? p.choices.slice() : [], multiple: p.multiple,
    scale: p.scale, maxWords: p.maxWords, open: p.open, revealed: p.revealed, correct: p.kind === 'quiz' && p.revealed ? p.correct.slice() : [] };
}
/** Answer as text (CSV, text lists). */
export function answerText(poll, a) {
  if (poll.kind === 'choice' || poll.kind === 'quiz') return (Array.isArray(a) ? a : [a]).map((i) => poll.choices[i] ?? `#${i + 1}`).join('; ');
  return String(a ?? '');
}
const csvCell = (v) => { const s = String(v ?? ''); return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
/** CSV of one or more polls: [{ slide (number), el }] → text (with a BOM so spreadsheet programs read UTF-8). */
export function pollCsv(list, labels = {}) {
  const L = { slide: 'Slide', question: 'Question', type: 'Type', voter: 'Voter', answer: 'Answer', correct: 'Correct', time: 'Time', choice: 'Choice', count: 'Count', percent: 'Percent', average: 'Average', ...labels };
  const lines = [];
  const row = (...c) => lines.push(c.map(csvCell).join(','));
  row(L.slide, L.question, L.type, L.voter, L.answer, L.correct, L.time);
  for (const { slide, el } of list) {
    const p = el.poll;
    const want = [...p.correct].sort((a, b) => a - b).join(',');
    for (const r of p.responses) row(slide, p.question, p.kind, r.voter, answerText(p, r.answer), p.kind === 'quiz' && p.correct.length ? ([...(r.answer || [])].sort((a, b) => a - b).join(',') === want ? 'yes' : 'no') : '', r.time);
  }
  for (const { slide, el } of list) {
    const p = el.poll;
    const tl = tallyPoll(p);
    lines.push('');
    row(L.slide, L.question, L.choice, L.count, L.percent);
    if (p.kind === 'choice' || p.kind === 'quiz') p.choices.forEach((c, i) => row(slide, p.question, c, tl.counts[i], `${tl.percents[i]}%`));
    else if (p.kind === 'rating') { tl.counts.forEach((c, i) => row(slide, p.question, i + 1, c, `${tl.percents[i]}%`)); row(slide, p.question, L.average, tl.average ?? '', ''); }
    else if (p.kind === 'wordcloud') for (const [w, n] of tl.words) row(slide, p.question, w, n, '');
    else row(slide, p.question, '', tl.total, '');
  }
  return `﻿${lines.join('\r\n')}\r\n`;
}
export const newVoterId = () => uid('v');

// ── timer / progress ──
/** 75 → '01:15', 3725 → '1:02:05'. */
export function formatClock(sec) {
  const s = Math.max(0, Math.ceil(sec - 1e-9));
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  const p = (n) => String(n).padStart(2, '0');
  return hh ? `${hh}:${p(mm)}:${p(ss)}` : `${p(mm)}:${p(ss)}`;
}
/** '5:00' / '90' / '1:02:03' → seconds (null when not a time). */
export function parseClock(s) {
  const str = String(s ?? '').trim();
  if (!/^\d+(:\d{1,2}){0,2}$/.test(str)) return null;
  return str.split(':').map(Number).reduce((a, b) => a * 60 + b, 0);
}
/** Position of a slide among the shown slides: { index (0-based), count, fraction }. */
export function progressInfo(doc, slide, { skipFirst = false } = {}) {
  const shown = (doc?.slides || []).filter((s) => !s.hidden);
  let list = shown;
  if (skipFirst && list.length > 1) list = list.slice(1);
  const i = slide ? list.findIndex((s) => s.id === slide.id) : -1;
  const count = list.length || 1;
  const index = i < 0 ? 0 : i;
  return { index, count, fraction: count <= 1 ? 1 : (i < 0 ? 0 : (index + 1) / count), onSlide: i >= 0 };
}

// ── lorem ipsum ──
const LOREM_EN = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur. Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit anim id est laborum. Curabitur pretium tincidunt lacus. Nulla gravida orci a odio. Nullam varius, turpis et commodo pharetra, est eros bibendum elit, nec luctus magna felis sollicitudin mauris. Integer in mauris eu nibh euismod gravida. Duis ac tellus et risus vulputate vehicula.';
const LOREM_KO = '동해 물과 백두산이 마르고 닳도록 하느님이 보우하사 우리나라 만세. 무궁화 삼천리 화려 강산 대한 사람 대한으로 길이 보전하세. 남산 위에 저 소나무 철갑을 두른 듯 바람 서리 불변함은 우리 기상일세. 가을 하늘 공활한데 높고 구름 없이 밝은 달은 우리 가슴 일편단심일세. 이 기상과 이 맘으로 충성을 다하여 괴로우나 즐거우나 나라 사랑하세. 다람쥐 헌 쳇바퀴에 타고파. 키스의 고유 조건은 입술끼리 만나야 하고 특별한 기술은 필요치 않다.';
/** Placeholder text: `paragraphs` paragraphs of `sentences` sentences (Lorem ipsum / 한글 견본). */
export function loremText(lang = 'en', paragraphs = 3, sentences = 3) {
  const src = (lang === 'ko' ? LOREM_KO : LOREM_EN).match(/[^.]+\./g).map((s) => s.trim());
  const out = [];
  let k = 0;
  for (let p = 0; p < Math.max(1, Math.min(20, paragraphs)); p++) {
    const ss = [];
    for (let i = 0; i < Math.max(1, Math.min(20, sentences)); i++) ss.push(src[k++ % src.length]);
    out.push(ss.join(' '));
  }
  return out;
}

// ── online search: Openverse / Wikimedia Commons ──
export const OPENVERSE_API = 'https://api.openverse.org/v1';
export const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
export const SEARCH_TYPES = ['all', 'photo', 'illustration', 'icon', 'sticker'];
export const SEARCH_COLORS = ['any', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'brown', 'black', 'white', 'gray', 'bw'];
export const PAGE_SIZE = 20;

/** Openverse image search URL. opts: { type, license: 'any'|'commercial'|'modify'|'both', orientation, size, page } */
export function openverseUrl(base, q, opts = {}) {
  const u = new URLSearchParams();
  const type = opts.type || 'all';
  u.set('q', type === 'sticker' ? `${q} sticker`.trim() : String(q || ''));
  u.set('page', String(opts.page || 1));
  u.set('page_size', String(opts.pageSize || PAGE_SIZE));
  u.set('mature', 'false');
  const lt = { commercial: 'commercial', modify: 'modification', both: 'commercial,modification' }[opts.license];
  if (lt) u.set('license_type', lt);
  if (type === 'photo') u.set('category', 'photograph');
  else if (type === 'illustration') u.set('category', 'illustration,digitized_artwork');
  else if (type === 'icon') u.set('extension', 'svg');
  else if (type === 'sticker') u.set('extension', 'png');
  const ar = { wide: 'wide', tall: 'tall', square: 'square' }[opts.orientation];
  if (ar) u.set('aspect_ratio', ar);
  if (['small', 'medium', 'large'].includes(opts.size)) u.set('size', opts.size);
  return `${String(base || OPENVERSE_API).replace(/\/+$/, '')}/images/?${u}`;
}
const ccLabel = (code, ver) => {
  const c = String(code || '').toLowerCase();
  if (c === 'cc0') return 'CC0 1.0';
  if (c === 'pdm') return 'Public Domain Mark 1.0';
  return `CC ${c.toUpperCase()}${ver ? ` ${ver}` : ''}`;
};
/** Openverse results → items. */
export function parseOpenverse(json) {
  const list = Array.isArray(json?.results) ? json.results : [];
  return {
    items: list.filter((r) => r && r.url).map((r) => ({
      id: `ov:${r.id}`, source: 'openverse', kind: 'image', title: String(r.title || '').trim() || 'Untitled',
      creator: String(r.creator || '').trim(), creatorUrl: r.creator_url || '', license: ccLabel(r.license, r.license_version), licenseUrl: r.license_url || '',
      landing: r.foreign_landing_url || r.url, url: r.url, thumb: r.thumbnail || r.url, width: Number(r.width) || 0, height: Number(r.height) || 0,
      mime: r.filetype ? `image/${String(r.filetype).toLowerCase() === 'jpg' ? 'jpeg' : String(r.filetype).toLowerCase() === 'svg' ? 'svg+xml' : String(r.filetype).toLowerCase()}` : '',
      provider: r.provider || r.source || '', ovThumb: r.thumbnail || '',
    })),
    total: Number(json?.result_count) || list.length, pages: Number(json?.page_count) || 1,
  };
}

const COMMONS_TYPE = { all: 'filetype:bitmap|drawing', photo: 'filetype:bitmap filemime:image/jpeg', illustration: 'filetype:drawing', icon: 'filemime:image/svg+xml icon', sticker: 'filemime:image/png transparent', video: 'filetype:video', model: 'filemime:application/sla' };
const COMMONS_META = 'Artist|LicenseShortName|LicenseUrl|ImageDescription|ObjectName|Credit|UsageTerms|AttributionRequired|License';
/** Wikimedia Commons file search URL. media: 'image'|'video'|'model'. */
export function commonsUrl(base, q, opts = {}) {
  const media = opts.media || 'image';
  const kind = media === 'video' ? 'video' : media === 'model' ? 'model' : (opts.type || 'all');
  const size = opts.pageSize || PAGE_SIZE;
  const u = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', origin: '*', generator: 'search', gsrnamespace: '6', gsrlimit: String(size),
    gsroffset: String(((opts.page || 1) - 1) * size), gsrsearch: `${String(q || '').trim()} ${COMMONS_TYPE[kind] || COMMONS_TYPE.all}`.trim() });
  if (media === 'video') { u.set('prop', 'videoinfo'); u.set('viprop', 'url|size|mime|extmetadata|derivatives'); u.set('viurlwidth', '320'); u.set('viextmetadatafilter', COMMONS_META); }
  else { u.set('prop', 'imageinfo'); u.set('iiprop', 'url|size|mime|extmetadata'); u.set('iiurlwidth', '320'); u.set('iiextmetadatafilter', COMMONS_META); }
  return `${String(base || COMMONS_API)}?${u}`;
}
/** Plain text of a Commons metadata value (HTML). */
export function stripHtml(s) {
  return String(s ?? '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, ' ').trim();
}
/** Commons results → items (pages in search order). */
export function parseCommons(json, media = 'image') {
  let pages = json?.query?.pages || [];
  if (!Array.isArray(pages)) pages = Object.values(pages);
  pages = pages.slice().sort((a, b) => (a.index || 0) - (b.index || 0));
  const items = [];
  for (const pg of pages) {
    const ii = (pg.videoinfo || pg.imageinfo || [])[0];
    if (!ii || !ii.url) continue;
    const md = ii.extmetadata || {};
    const val = (k) => stripHtml(md[k]?.value);
    const name = String(pg.title || '').replace(/^File:/, '');
    const it = {
      id: `wc:${pg.pageid || name}`, source: 'commons', kind: media, title: val('ObjectName') || name.replace(/\.[^.]+$/, '').replace(/_/g, ' '),
      creator: val('Artist'), creatorUrl: '', license: val('LicenseShortName') || val('UsageTerms') || '', licenseUrl: md.LicenseUrl?.value || '',
      landing: ii.descriptionurl || `https://commons.wikimedia.org/wiki/${encodeURIComponent(String(pg.title || '').replace(/ /g, '_'))}`,
      url: ii.url, thumb: ii.thumburl || ii.url, width: Number(ii.width) || 0, height: Number(ii.height) || 0, mime: ii.mime || '', provider: 'Wikimedia Commons',
      fileName: name, size: Number(ii.size) || 0, duration: Number(ii.duration) || 0,
    };
    if (media === 'video') {
      const der = (ii.derivatives || []).filter((d) => /webm/i.test(d.type || '') && d.src);
      const fit = der.filter((d) => (Number(d.height) || 0) <= 720).sort((a, b) => (Number(b.height) || 0) - (Number(a.height) || 0));
      it.videoUrl = (fit[0] || der[0])?.src || (/webm|ogg/i.test(it.mime) ? ii.url : '');
      it.videoMime = it.videoUrl && /\.ogv|ogg/i.test(it.videoUrl) && !/webm/i.test(it.videoUrl) ? 'video/ogg' : 'video/webm';
    }
    items.push(it);
  }
  const more = json?.continue?.gsroffset != null;
  return { items, total: items.length, more };
}

/** Licence flags from a short name / URL: { cc, commercial, modify }. */
export function licenseInfo(label, url = '') {
  const s = String(label || url || '').toLowerCase();   // the name decides; the address only when there is no name
  const pd = /public domain|\bpd\b|pdm|cc0|publicdomain|zero/.test(s);
  const cc = pd || /\bcc\b|cc[- ]by|creative ?commons|creativecommons/.test(s);
  return { cc, pd, commercial: pd || (cc && !/\bnc\b|-nc|by-nc|non-?commercial/.test(s)), modify: pd || (cc && !/\bnd\b|-nd|no ?deriv/.test(s)) };
}
/** Client-side filters (Commons has no server filters for these; Openverse results pass them too). */
export function passesFilters(it, opts = {}) {
  if (opts.ccOnly !== false) { const li = licenseInfo(it.license, it.licenseUrl); if (!li.cc) return false; }
  const li = licenseInfo(it.license, it.licenseUrl);
  if ((opts.license === 'commercial' || opts.license === 'both') && !li.commercial) return false;
  if ((opts.license === 'modify' || opts.license === 'both') && !li.modify) return false;
  const w = it.width, h = it.height;
  if (w && h && opts.orientation && opts.orientation !== 'any') {
    const o = w > h * 1.1 ? 'wide' : h > w * 1.1 ? 'tall' : 'square';
    if (o !== opts.orientation) return false;
  }
  if (w && h && opts.size && opts.size !== 'any') {
    const m = Math.max(w, h);
    const s = m < 640 ? 'small' : m <= 1600 ? 'medium' : 'large';
    if (s !== opts.size) return false;
  }
  return true;
}
/** RGB 0..255 → { h 0..360, s 0..1, l 0..1 }. */
export function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  if (mx === mn) return { h: 0, s: 0, l };
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s, l };
}
/** The colour name of an average / dominant colour (for the colour filter). */
export function colorName({ r, g, b }, colorfulness = 1) {
  const { h, s, l } = rgbToHsl(r, g, b);
  if (colorfulness < 0.06 || s < 0.12) return l < 0.18 ? 'black' : l > 0.86 ? 'white' : 'gray';
  if (l < 0.1) return 'black';
  if (l > 0.94) return 'white';
  if (h >= 10 && h < 45 && l < 0.42 && s < 0.7) return 'brown';
  if (h < 15 || h >= 345) return l > 0.7 ? 'pink' : 'red';
  if (h < 45) return l < 0.38 ? 'brown' : 'orange';
  if (h < 70) return 'yellow';
  if (h < 160) return 'green';
  if (h < 190) return 'teal';
  if (h < 255) return 'blue';
  if (h < 290) return 'purple';
  return 'pink';
}
/** True when a picture's colour summary fits the colour filter. summary: { dominant: name, names: Set|[], gray: bool } */
export function colorMatches(summary, want) {
  if (!want || want === 'any') return true;
  if (!summary) return false;
  if (want === 'bw') return !!summary.gray;
  const names = summary.names instanceof Set ? summary.names : new Set(summary.names || []);
  return summary.dominant === want || names.has(want);
}

/** Attribution line (TASL: title, author, source, licence). */
export function attributionText(it, lang = 'en') {
  const title = it.title || (lang === 'ko' ? '제목 없음' : 'Untitled');
  const by = it.creator ? (lang === 'ko' ? `, 저작자: ${it.creator}` : ` by ${it.creator}`) : '';
  const lic = it.license ? (lang === 'ko' ? `, 라이선스: ${it.license}` : `, licensed under ${it.license}`) : '';
  const src = it.provider ? (lang === 'ko' ? ` (${it.provider})` : ` (${it.provider})`) : '';
  return lang === 'ko' ? `"${title}"${by}${lic}${src}` : `"${title}"${by}${lic}${src}`;
}
/** The `online` field of an inserted picture / video / model: where it came from. */
export function sourceRecord(it) {
  return { provider: it.source, id: it.id, title: it.title || '', creator: it.creator || '', license: it.license || '', licenseUrl: it.licenseUrl || '', landing: it.landing || '', url: it.url || '' };
}
/** File-name-safe name for downloaded media. */
export function mediaName(it, ext) {
  const base = String(it.fileName || it.title || 'online').replace(/\.[a-z0-9]+$/i, '').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80) || 'online';
  return `${base}.${ext}`;
}
/** Bytes → mime by magic number. */
export function sniffMime(b) {
  if (!b || b.length < 4) return '';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e) return 'image/png';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57) return 'image/webp';
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'video/webm';
  if (b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) return 'video/ogg';
  const head = new TextDecoder().decode(b.slice(0, 256)).trimStart();
  if (/^<\?xml|^<svg/i.test(head) && /<svg/i.test(new TextDecoder().decode(b.slice(0, 2048)))) return 'image/svg+xml';
  if (/^solid/i.test(head)) return 'model/stl';
  return '';
}
