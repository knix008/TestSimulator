// Package extras — DOM-free helpers of File › Export: slide outlines (handouts), the fonts and
// linked files a deck uses, the packaged copy with links into the package, the package README.
import { plainText, titleElement, walkElements } from '../core/model.js';
import { linkObject } from './extrasModel.js';

/** Title + body bullets of a slide (outline). */
export function slideOutline(s) {
  const title = titleElement(s);
  const out = [];
  walkElements(s.elements, (e) => {
    if (!e.text || e === title || e.placeholder === 'number' || e.placeholder === 'date' || e.placeholder === 'footer') return;
    for (const p of e.text.paragraphs) { const txt = p.runs.map((r) => r.text).join('').trim(); if (txt) out.push({ text: txt, level: p.level || 0 }); }
  });
  return { title: title ? plainText(title.text).replace(/\s*\n\s*/g, ' ').trim() : '', outline: out };
}

const GENERIC = new Set(['sans-serif', 'serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-sans-serif', 'ui-serif', 'ui-monospace', 'inherit', 'initial', '-apple-system', 'blinkmacsystemfont']);
/** The font families a document uses (theme fonts, run fonts, equations excluded), first family of each stack. */
export function usedFontFamilies(doc) {
  const set = new Map();
  const add = (f) => {
    if (!f || typeof f !== 'string') return;
    if (f === 'theme:heading') return add(doc.theme?.fonts?.heading);
    if (f === 'theme:body') return add(doc.theme?.fonts?.body);
    const first = f.split(',')[0].trim().replace(/^["']|["']$/g, '').trim();
    if (first && !GENERIC.has(first.toLowerCase())) set.set(first.toLowerCase(), first);
  };
  add(doc.theme?.fonts?.heading); add(doc.theme?.fonts?.body);
  const visitText = (tb) => { for (const p of tb?.paragraphs || []) { if (p.bullet?.font) add(p.bullet.font); for (const r of p.runs || []) add(r.font); } };
  const visit = (e) => { visitText(e.text); if (e.type === 'table') for (const r of e.rows || []) for (const c of r.cells || []) visitText(c.text); };
  for (const s of doc.slides || []) walkElements(s.elements, visit);
  walkElements(doc.master?.elements, visit);
  return [...set.values()].sort((a, b) => a.localeCompare(b));
}

/** Every file the document links to: { path, kind: 'media'|'attachment'|'hyperlink'|'action', where }. */
export function linkedFiles(doc) {
  const out = [];
  const seen = new Set();
  const push = (path, kind, where) => { if (!path || seen.has(path)) return; seen.add(path); out.push({ path, kind, where }); };
  (doc.slides || []).forEach((s, i) => {
    const where = i + 1;
    walkElements(s.elements, (e) => {
      if (e.linkPath) push(e.linkPath, e.type === 'attachment' ? 'attachment' : 'media', where);
      const l = linkObject(e.link);
      if (l?.kind === 'file') push(l.path, 'hyperlink', where);
      for (const a of [e.actions?.click, e.actions?.hover]) if (a && (a.kind === 'file' || a.kind === 'program') && a.path) push(a.path, 'action', where);
      const texts = e.text ? [e.text] : e.type === 'table' ? (e.rows || []).flatMap((r) => r.cells.map((c) => c.text)) : [];
      for (const tb of texts) for (const p of tb?.paragraphs || []) for (const r of p.runs || []) { const rl = linkObject(r.link); if (rl?.kind === 'file') push(rl.path, 'hyperlink', where); }
    });
  });
  return out;
}

/** The packaged copy of the document: file links point into the package (`map`: old path → new path). */
export function relinkDoc(doc, map) {
  const copy = JSON.parse(JSON.stringify(doc));
  const fix = (p) => (map.has(p) ? map.get(p) : p);
  const visitLink = (l) => (l && typeof l === 'object' && l.kind === 'file' ? { ...l, path: fix(l.path) } : l);
  for (const s of copy.slides || []) walkElements(s.elements, (e) => {
    if (e.linkPath) e.linkPath = fix(e.linkPath);
    if (e.link) e.link = visitLink(e.link);
    for (const k of ['click', 'hover']) if (e.actions?.[k]?.path) e.actions[k].path = fix(e.actions[k].path);
    const texts = e.text ? [e.text] : e.type === 'table' ? (e.rows || []).flatMap((r) => r.cells.map((c) => c.text)) : [];
    for (const tb of texts) for (const p of tb?.paragraphs || []) for (const r of p.runs || []) if (r.link) r.link = visitLink(r.link);
  });
  return copy;
}

/** README text of a package (lang 'ko' | 'en'). */
export function packageReadme({ name, files, links, fonts, lang = 'en', date = new Date() }) {
  const ko = lang === 'ko';
  const L = [];
  L.push(ko ? `${name} — 패키지로 만든 프레젠테이션` : `${name} — packaged presentation`, '='.repeat(48), '');
  L.push(ko ? `만든 날짜: ${date.toLocaleString('ko-KR')}` : `Created: ${date.toLocaleString('en-US')}`, ko ? '만든 프로그램: MySpeechMaster 1.0.0' : 'Made with MySpeechMaster 1.0.0', '');
  L.push(ko ? '[내용]' : '[Contents]');
  for (const f of files) L.push(`  ${f}`);
  L.push('', ko ? '[연결된 파일]' : '[Linked files]');
  if (!links.length) L.push(ko ? '  (없음)' : '  (none)');
  for (const l of links) L.push(`  ${l.ok ? '✓' : '✗'} ${l.path}${l.ok ? `  →  ${l.to}` : ko ? '  — 복사하지 못함(파일 없음 또는 웹 버전)' : '  — not copied (missing, or the web version)'}`);
  L.push('', ko ? '[글꼴]' : '[Fonts]');
  if (!fonts.length) L.push(ko ? '  (없음)' : '  (none)');
  for (const f of fonts) {
    const st = f.copied ? (ko ? `포함됨: Fonts/${f.fileName}` : `included: Fonts/${f.fileName}`)
      : f.permission === 'restricted' || f.permission === 'previewAndPrint' ? (ko ? `포함 안 함 — 라이선스가 포함을 허용하지 않음(${f.permission})` : `not included — the license does not allow embedding (${f.permission})`)
        : f.found === false ? (ko ? '이 컴퓨터에서 찾지 못함 — 받는 쪽 컴퓨터에 설치되어 있어야 합니다' : 'not found on this computer — it must be installed where the deck is shown')
          : (ko ? '목록만(웹 버전은 글꼴 파일을 읽을 수 없음)' : 'listed only (the web version cannot read font files)');
    L.push(`  ${f.family}${f.style ? ` (${f.style})` : ''}: ${st}`);
  }
  L.push('', ko ? '[여는 방법]' : '[How to open]');
  L.push(ko ? `  MySpeechMaster에서 ${name}.spch 파일을 엽니다. 다른 프로그램에서는 .pptx 사본을 엽니다.` : `  Open ${name}.spch in MySpeechMaster, or the .pptx copy in another presentation program.`);
  L.push(ko ? '  Fonts 폴더의 글꼴은 설치한 뒤에 열면 같은 모양으로 보입니다. 연결된 파일은 Links 폴더에 있습니다.' : '  Install the fonts in the Fonts folder first so the slides look the same; linked files are in the Links folder.');
  return `${L.join('\r\n')}\r\n`;
}

