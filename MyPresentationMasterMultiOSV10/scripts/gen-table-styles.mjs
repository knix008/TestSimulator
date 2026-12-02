// package tables: builds the table style catalogue from PowerPoint's own definitions.
//
//   scripts/data/tableStyles.xml          ppt/tableStyles.xml of a deck where PowerPoint (COM) applied
//                                         each of its 74 built-in styles (Table.ApplyStyle) and saved
//   scripts/data/table-style-names.txt    {GUID}|English name|Korean name (Table.Style.Name in each UI)
//   + the Keynote-like styles defined below (same OOXML vocabulary, our own GUIDs)
//
// Output:
//   src/js/tables/styleData.js   compact part definitions for the renderer / gallery
//   core/src/pptx/tblstyles.rs   the <a:tblStyle> XML of every style (written to ppt/tableStyles.xml on export)
//
//   node scripts/gen-table-styles.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const xml = fs.readFileSync(path.join(root, 'scripts/data/tableStyles.xml'), 'utf8');
const names = new Map(fs.readFileSync(path.join(root, 'scripts/data/table-style-names.txt'), 'utf8').split(/\r?\n/).filter(Boolean).map((l) => { const [id, en, ko] = l.split('|'); return [id, { en, ko }]; }));

// ── Keynote-like styles (Keynote's six table styles per theme, rebuilt on theme colours) ──
const sf = (c) => `<a:solidFill>${c}</a:solidFill>`;
const sc = (v, mods = '') => `<a:schemeClr val="${v}">${mods}</a:schemeClr>`;
const ln = (w, fill) => `<a:ln w="${w}" cmpd="sng">${fill}</a:ln>`;
const NOLN = '<a:ln><a:noFill/></a:ln>';
const bdr = (o) => `<a:tcBdr>${['left', 'right', 'top', 'bottom', 'insideH', 'insideV'].filter((k) => o[k]).map((k) => `<a:${k}>${o[k]}</a:${k}>`).join('')}</a:tcBdr>`;
const tx = (b, color) => `<a:tcTxStyle${b ? ' b="on"' : ''}><a:fontRef idx="minor"><a:prstClr val="black"/></a:fontRef>${color}</a:tcTxStyle>`;
const part = (tag, { t, border = {}, fill } = {}) => `<a:${tag}>${t || ''}<a:tcStyle>${bdr(border)}${fill === undefined ? '' : `<a:fill>${fill}</a:fill>`}</a:tcStyle></a:${tag}>`;
const SHOWCASE = [
  { id: '{7A1F3C10-4B2E-4C51-9E10-4B4559000001}', en: 'Keynote Basic', ko: 'Keynote 기본',
    whole: { t: tx(false, sc('dk1')), border: { insideH: ln(12700, sf(sc('dk1', '<a:tint val="25000"/>'))), bottom: ln(12700, sf(sc('dk1', '<a:tint val="25000"/>'))) }, fill: '<a:noFill/>' },
    first: { t: tx(true, sc('dk1')), border: { bottom: ln(25400, sf(sc('dk1'))) }, fill: '<a:noFill/>' },
    last: { t: tx(true, sc('dk1')), border: { top: ln(25400, sf(sc('dk1'))) } },
    col: { t: tx(true, sc('dk1')) }, band: sf(sc('dk1', '<a:tint val="8000"/>')) },
  { id: '{7A1F3C10-4B2E-4C51-9E10-4B4559000002}', en: 'Keynote Gray', ko: 'Keynote 회색',
    whole: { t: tx(false, sc('dk1')), border: { insideH: ln(12700, sf(sc('lt1'))), insideV: ln(12700, sf(sc('lt1'))) }, fill: sf(sc('dk1', '<a:tint val="10000"/>')) },
    first: { t: tx(true, sc('lt1')), fill: sf(sc('dk1', '<a:tint val="75000"/>')) },
    last: { t: tx(true, sc('dk1')), border: { top: ln(25400, sf(sc('dk1'))) }, fill: sf(sc('dk1', '<a:tint val="25000"/>')) },
    col: { t: tx(true, sc('dk1')), fill: sf(sc('dk1', '<a:tint val="25000"/>')) }, band: sf(sc('dk1', '<a:tint val="18000"/>')) },
  { id: '{7A1F3C10-4B2E-4C51-9E10-4B4559000003}', en: 'Keynote Accent Header', ko: 'Keynote 강조 머리글',
    whole: { t: tx(false, sc('dk1')), border: { insideH: ln(12700, sf(sc('accent1', '<a:tint val="40000"/>'))), bottom: ln(12700, sf(sc('accent1'))) }, fill: '<a:noFill/>' },
    first: { t: tx(true, sc('lt1')), fill: sf(sc('accent1')) },
    last: { t: tx(true, sc('accent1')), border: { top: ln(25400, sf(sc('accent1'))) } },
    col: { t: tx(true, sc('accent1')) }, band: sf(sc('accent1', '<a:tint val="15000"/>')) },
  { id: '{7A1F3C10-4B2E-4C51-9E10-4B4559000004}', en: 'Keynote Dark', ko: 'Keynote 어둡게',
    whole: { t: tx(false, sc('lt1')), border: { insideH: ln(12700, sf(sc('dk1', '<a:tint val="70000"/>'))), insideV: ln(12700, sf(sc('dk1', '<a:tint val="70000"/>'))) }, fill: sf(sc('dk1', '<a:tint val="90000"/>')) },
    first: { t: tx(true, sc('lt1')), border: { bottom: ln(25400, sf(sc('accent1'))) }, fill: sf(sc('dk1')) },
    last: { t: tx(true, sc('lt1')), fill: sf(sc('dk1')) },
    col: { t: tx(true, sc('lt1')), fill: sf(sc('dk1')) }, band: sf(sc('dk1', '<a:tint val="80000"/>')) },
  { id: '{7A1F3C10-4B2E-4C51-9E10-4B4559000005}', en: 'Keynote Minimal', ko: 'Keynote 최소',
    whole: { t: tx(false, sc('dk1')), border: { left: NOLN, right: NOLN, top: NOLN, bottom: NOLN, insideH: NOLN, insideV: NOLN }, fill: '<a:noFill/>' },
    first: { t: tx(true, sc('accent1')), border: { bottom: ln(12700, sf(sc('accent1'))) } },
    last: { t: tx(true, sc('dk1')), border: { top: ln(12700, sf(sc('dk1'))) } },
    col: { t: tx(true, sc('dk1')) }, band: sf(sc('dk1', '<a:tint val="6000"/>')) },
  { id: '{7A1F3C10-4B2E-4C51-9E10-4B4559000006}', en: 'Keynote Grid', ko: 'Keynote 격자',
    whole: { t: tx(false, sc('dk1')), border: Object.fromEntries(['left', 'right', 'top', 'bottom', 'insideH', 'insideV'].map((k) => [k, ln(12700, sf(sc('accent1', '<a:shade val="75000"/>')))])), fill: sf(sc('lt1')) },
    first: { t: tx(true, sc('lt1')), fill: sf(sc('accent1', '<a:shade val="75000"/>')) },
    last: { t: tx(true, sc('dk1')), border: { top: ln(38100, sf(sc('accent1', '<a:shade val="75000"/>'))) }, fill: sf(sc('accent1', '<a:tint val="20000"/>')) },
    col: { t: tx(true, sc('dk1')), fill: sf(sc('accent1', '<a:tint val="20000"/>')) }, band: sf(sc('accent1', '<a:tint val="10000"/>')) },
  { id: '{7A1F3C10-4B2E-4C51-9E10-4B4559000007}', en: 'Keynote Bold Color', ko: 'Keynote 굵은 색',
    whole: { t: tx(false, sc('lt1')), border: { insideH: ln(12700, sf(sc('lt1'))), insideV: ln(12700, sf(sc('lt1'))) }, fill: sf(sc('accent2')) },
    first: { t: tx(true, sc('lt1')), fill: sf(sc('accent2', '<a:shade val="60000"/>')) },
    last: { t: tx(true, sc('lt1')), fill: sf(sc('accent2', '<a:shade val="60000"/>')) },
    col: { t: tx(true, sc('lt1')), fill: sf(sc('accent2', '<a:shade val="80000"/>')) }, band: sf(sc('accent2', '<a:tint val="80000"/>')) },
  { id: '{7A1F3C10-4B2E-4C51-9E10-4B4559000008}', en: 'Keynote Soft', ko: 'Keynote 부드럽게',
    whole: { t: tx(false, sc('dk1')), border: { insideH: ln(12700, sf(sc('lt1'))), insideV: ln(12700, sf(sc('lt1'))) }, fill: sf(sc('accent5', '<a:tint val="15000"/>')) },
    first: { t: tx(true, sc('dk1')), fill: sf(sc('accent5', '<a:tint val="45000"/>')) },
    last: { t: tx(true, sc('dk1')), fill: sf(sc('accent5', '<a:tint val="45000"/>')) },
    col: { t: tx(true, sc('dk1')), fill: sf(sc('accent5', '<a:tint val="30000"/>')) }, band: sf(sc('accent5', '<a:tint val="28000"/>')) },
];
let kxml = '';
for (const k of SHOWCASE) {
  kxml += `<a:tblStyle styleId="${k.id}" styleName="${k.en}">${part('wholeTbl', k.whole)}${part('band1H', { fill: k.band })}${part('band2H')}${part('band1V', { fill: k.band })}${part('band2V')}${part('lastCol', k.col)}${part('firstCol', k.col)}${part('lastRow', k.last)}${part('firstRow', k.first)}</a:tblStyle>`;
  names.set(k.id, { en: k.en, ko: k.ko, showcase: true });
}

// ── tiny XML parser ──
function parse(src) {
  const rootN = { name: '#root', attrs: {}, kids: [], start: 0 };
  const stack = [rootN];
  const re = /<(\/?)([\w:]+)([^>]*?)(\/?)>/g;
  let m;
  while ((m = re.exec(src))) {
    const [all, close, name, attrStr, self] = m;
    if (name.startsWith('?')) continue;
    if (close) { const n = stack.pop(); n.end = m.index + all.length; continue; }
    const attrs = {};
    for (const a of attrStr.matchAll(/([\w:]+)="([^"]*)"/g)) attrs[a[1]] = a[2];
    const n = { name, attrs, kids: [], start: m.index };
    stack.at(-1).kids.push(n);
    if (self) n.end = m.index + all.length; else stack.push(n);
  }
  return rootN;
}
const child = (n, name) => n?.kids.find((k) => k.name === name);

const EMU = 9525;
const LNREF = { 1: 6350, 2: 12700, 3: 19050 };   // the Office theme line styles (a:lnStyleLst): 0.5 pt, 1 pt, 1.5 pt
function lin2srgb(v) { const c = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055; return Math.round(Math.max(0, Math.min(1, c)) * 255); }
function color(n) {
  if (!n) return null;
  let base;
  if (n.name === 'a:schemeClr') base = n.attrs.val;
  else if (n.name === 'a:srgbClr') base = `#${n.attrs.val}`;
  else if (n.name === 'a:prstClr') base = n.attrs.val === 'white' ? '#FFFFFF' : '#000000';
  else if (n.name === 'a:scrgbClr') base = `#${[n.attrs.r, n.attrs.g, n.attrs.b].map((x) => lin2srgb(Number(x) / 100000).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
  else return null;
  const mods = n.kids.map((k) => `${k.name.slice(2)}:${k.attrs.val}`);
  return [base, ...mods].join('/');
}
const firstColor = (n) => n && n.kids.map(color).find(Boolean);
function fillOf(f) {
  if (!f) return undefined;
  if (child(f, 'a:noFill')) return 'none';
  const s = child(f, 'a:solidFill');
  if (s) return firstColor(s);
  return undefined;
}
function border(n) {
  if (!n) return undefined;
  const lr = child(n, 'a:lnRef');
  if (lr) return { w: +(LNREF[lr.attrs.idx] / EMU).toFixed(2), c: firstColor(lr) };
  const l = child(n, 'a:ln');
  if (!l) return undefined;
  if (child(l, 'a:noFill') || !child(l, 'a:solidFill')) return 'none';
  const b = { w: +(Number(l.attrs.w || 12700) / EMU).toFixed(2), c: firstColor(child(l, 'a:solidFill')) };
  if (l.attrs.cmpd === 'dbl') b.cmpd = 'dbl';
  return b;
}

const PARTS = ['wholeTbl', 'band1H', 'band2H', 'band1V', 'band2V', 'lastCol', 'firstCol', 'lastRow', 'firstRow', 'seCell', 'swCell', 'neCell', 'nwCell'];
const SIDES = { left: 'l', right: 'r', top: 't', bottom: 'b', insideH: 'h', insideV: 'v', tl2br: 'd1', tr2bl: 'd2' };
const all = `${xml.replace(/<\/a:tblStyleLst>\s*$/, '')}${kxml}</a:tblStyleLst>`;
const doc = parse(all);
const list = child(doc, 'a:tblStyleLst');
const out = [];
const rust = [];
for (const st of list.kids) {
  const id = st.attrs.styleId;
  const nm = names.get(id);
  if (!nm) throw new Error(`no name for ${id}`);
  const def = { id, en: nm.en, ko: nm.ko, parts: {} };
  const bg = child(st, 'a:tblBg');
  if (bg) { const fr = child(bg, 'a:fillRef'); const c = fr ? firstColor(fr) : fillOf(bg); if (c && c !== 'none') def.bg = c; }
  for (const p of PARTS) {
    const pn = child(st, `a:${p}`);
    if (!pn) continue;
    const o = {};
    const t = child(pn, 'a:tcTxStyle');
    if (t) {
      const txo = {};
      if (t.attrs.b === 'on') txo.b = 1;
      if (t.attrs.i === 'on') txo.i = 1;
      const c = t.kids.filter((k) => k.name !== 'a:fontRef' && k.name !== 'a:font').map(color).find(Boolean);
      if (c) txo.c = c;
      if (Object.keys(txo).length) o.tx = txo;
    }
    const ts = child(pn, 'a:tcStyle');
    if (ts) {
      const b = child(ts, 'a:tcBdr');
      if (b) {
        const bo = {};
        for (const [k, s] of Object.entries(SIDES)) { const v = border(child(b, `a:${k}`)); if (v !== undefined) bo[s] = v; }
        if (Object.keys(bo).length) o.bd = bo;
      }
      const f = child(ts, 'a:fill');
      if (f) { const fv = fillOf(f); if (fv !== undefined) o.f = fv; }
      const fr = child(ts, 'a:fillRef');
      if (fr && o.f === undefined) o.f = firstColor(fr);
    }
    if (Object.keys(o).length) def.parts[p] = o;
  }
  // family / accent for the gallery
  const m = /^(No Style|Themed Style \d|Light Style \d|Medium Style \d|Dark Style \d|Keynote)/.exec(nm.en);
  def.family = nm.showcase ? 'showcase' : m ? m[1].split(' ')[0].toLowerCase().replace('no', 'none') : 'other';
  const a = /Accent (\d)/.exec(nm.en);
  def.accent = a ? Number(a[1]) : 0;
  out.push(def);
  const raw = all.slice(st.start, st.end).replace(/styleName="[^"]*"/, `styleName="${nm.en}"`);
  rust.push(`    ("${id}", r#"${raw}"#),`);
}
// gallery order: PowerPoint's (Best Match … ), Light, Medium, Dark, then Keynote
const order = ['none', 'themed', 'light', 'medium', 'dark', 'showcase'];
out.sort((a, b) => order.indexOf(a.family) - order.indexOf(b.family) || a.en.localeCompare(b.en, 'en', { numeric: true }));
const js = `// GENERATED by scripts/gen-table-styles.mjs — do not edit (package tables).
// PowerPoint's 74 built-in table styles (definitions read from PowerPoint via COM) + Keynote-like styles.
// Part keys: tx { b, i, c } text, bd { l r t b h v d1 d2 } borders ('none' | { w px, c, cmpd }), f fill ('none' | colour).
// Colours: scheme name (dk1 lt1 dk2 lt2 accent1…6) or #RRGGBB, then '/mod:val' (tint, shade, alpha, lumMod, lumOff).
export const TABLE_STYLES = ${JSON.stringify(out)};
`;
fs.writeFileSync(path.join(root, 'src/js/tables/styleData.js'), js);
const rs = `// GENERATED by scripts/gen-table-styles.mjs — do not edit (package tables).
//! The <a:tblStyle> definitions of PowerPoint's built-in table styles (as PowerPoint writes them) and the
//! app's Keynote-like styles; export writes the ones a deck uses to ppt/tableStyles.xml.

pub const DEFAULT_STYLE: &str = "{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}";

pub const STYLES: &[(&str, &str)] = &[
${rust.join('\n')}
];

pub fn style_xml(id: &str) -> Option<&'static str> {
    STYLES.iter().find(|(g, _)| g.eq_ignore_ascii_case(id)).map(|(_, x)| *x)
}
`;
fs.writeFileSync(path.join(root, 'core/src/pptx/tblstyles.rs'), rs);
console.log(`table styles: ${out.length} (${out.filter((s) => s.family !== 'showcase').length} PowerPoint, ${out.filter((s) => s.family === 'showcase').length} Keynote)`);
