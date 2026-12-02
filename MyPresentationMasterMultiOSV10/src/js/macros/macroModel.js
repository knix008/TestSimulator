// package macros: the document's macros (doc.macros — Architecture.md › Extension: macros) and the
// VBA code pages (DOM-free).
//
// doc.macros = { modules: [{ name, lang: 'basic' | 'js', kind: 'standard' | 'class' | 'document', source,
//                attrs?: string[], stream?: string }], vbaProject: mediaId | null, projectName, codepage }

const LABEL = { 874: 'windows-874', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 1250: 'windows-1250', 1251: 'windows-1251', 1252: 'windows-1252', 1253: 'windows-1253', 1254: 'windows-1254', 1255: 'windows-1255', 1256: 'windows-1256', 1257: 'windows-1257', 1258: 'windows-1258', 65001: 'utf-8', 20127: 'us-ascii', 28591: 'iso-8859-1' };
const DOUBLE = new Set([932, 936, 949, 950]);
const encMaps = new Map();

function b64ToBytes(b64) {
  const s = atob(b64);
  const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
}
export function bytesToB64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Bytes in a Windows code page → text. */
export function decodeCodepage(bytes, cp = 1252) {
  try { return new TextDecoder(LABEL[cp] || 'windows-1252').decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}

/** char → byte(s) table of a code page, built from TextDecoder (no tables shipped). */
function encMap(cp) {
  if (encMaps.has(cp)) return encMaps.get(cp);
  const map = new Map();
  let dec;
  try { dec = new TextDecoder(LABEL[cp] || 'windows-1252'); } catch { dec = new TextDecoder('windows-1252'); }
  for (let b = 0; b < 256; b++) { const c = dec.decode(new Uint8Array([b])); if (c.length === 1 && c !== '�' && !map.has(c)) map.set(c, [b]); }
  if (DOUBLE.has(cp)) {
    for (let lead = 0x81; lead <= 0xFE; lead++) {
      for (let trail = 0x40; trail <= 0xFE; trail++) {
        const c = dec.decode(new Uint8Array([lead, trail]));
        if (c.length === 1 && c !== '�' && !map.has(c)) map.set(c, [lead, trail]);
      }
    }
  }
  encMaps.set(cp, map);
  return map;
}

/** Text → bytes in a Windows code page ('?' for characters it cannot hold). */
export function encodeCodepage(text, cp = 1252) {
  if (cp === 65001) return new TextEncoder().encode(text);
  const map = encMap(cp);
  const out = [];
  for (const ch of String(text)) {
    const code = ch.codePointAt(0);
    if (code < 0x80) { out.push(code); continue; }
    const b = map.get(ch);
    if (b) out.push(...b); else out.push(0x3F);
  }
  return new Uint8Array(out);
}
/** Characters of `text` the code page cannot hold. */
export function unencodable(text, cp = 1252) {
  if (cp === 65001) return [];
  const map = encMap(cp);
  return [...new Set([...String(text)].filter((ch) => ch.codePointAt(0) >= 0x80 && !map.has(ch)))];
}

const ATTR = /^Attribute\s+VB_\w+\s*=.*$/i;

/** Splits the leading `Attribute VB_…` lines (hidden in the editor, as the VBA editor does). */
export function splitAttributes(text) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  const attrs = [];
  let i = 0;
  // "VERSION 1.0 CLASS / BEGIN … END" header of class modules
  if (/^VERSION\s/i.test(lines[0] || '')) { while (i < lines.length && !/^END\s*$/i.test(lines[i])) attrs.push(lines[i++]); if (i < lines.length) attrs.push(lines[i++]); }
  while (i < lines.length && ATTR.test(lines[i].trim())) attrs.push(lines[i++].trim());
  return { attrs, source: lines.slice(i).join('\n') };
}

/** The full module text written to vbaProject.bin (Attribute lines + CRLF source). */
export function fullModuleText(m) {
  const def = m.kind === 'class'
    ? [`Attribute VB_Name = "${m.name}"`, 'Attribute VB_GlobalNameSpace = False', 'Attribute VB_Creatable = False', 'Attribute VB_PredeclaredId = False', 'Attribute VB_Exposed = False']
    : [`Attribute VB_Name = "${m.name}"`];
  const attrs = (m.attrs && m.attrs.length ? m.attrs : def).map((a) => (/^Attribute VB_Name\s*=/i.test(a) ? `Attribute VB_Name = "${m.name}"` : a));
  const src = String(m.source || '').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  return `${attrs.join('\r\n')}\r\n${src.split('\n').join('\r\n')}\r\n`;
}

export const MACRO_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

/** normalizeDoc hook: a well-formed doc.macros (or none); module sources imported from a VBA project
 *  arrive as `raw` bytes in the project's code page and are decoded here. */
export function normalizeMacrosDoc(d) {
  if (!d.macros) return;
  const m = d.macros;
  if (!Array.isArray(m.modules)) m.modules = [];
  m.vbaProject ??= null;
  m.projectName ||= 'VBAProject';
  m.codepage = Number(m.codepage) || 1252;
  const seen = new Set();
  m.modules = m.modules.filter((x) => x && typeof x === 'object').map((x, i) => {
    const mod = { name: String(x.name || `Module${i + 1}`), lang: x.lang === 'js' ? 'js' : 'basic', kind: ['standard', 'class', 'document'].includes(x.kind) ? x.kind : 'standard', source: String(x.source ?? ''), ...(x.attrs ? { attrs: x.attrs } : {}), ...(x.stream ? { stream: x.stream } : {}) };
    if (x.raw && mod.lang === 'basic') {
      try {
        const text = decodeCodepage(b64ToBytes(x.raw), Number(x.codepage) || m.codepage);
        const sp = splitAttributes(text);
        mod.attrs = sp.attrs;
        mod.source = sp.source.replace(/\n+$/, '\n');
      } catch { /* keep the lossy text */ }
    } else if (mod.lang === 'basic' && !x.attrs && /^\s*Attribute\s+VB_/i.test(mod.source)) {
      const sp = splitAttributes(mod.source);
      mod.attrs = sp.attrs;
      mod.source = sp.source;
    }
    while (seen.has(mod.name.toLowerCase())) mod.name = `${mod.name}_`;
    seen.add(mod.name.toLowerCase());
    return mod;
  });
}

export const hasMacros = (doc) => !!doc?.macros?.modules?.some((m) => String(m.source || '').trim());
export const modulesOf = (doc) => doc?.macros?.modules || [];

/** A copy of the document for a save format: macro-free formats lose the macros; macro-enabled ones
 *  get each VBA module's text in the project's code page (`encoded`) for vbaProject.bin. */
export function macrosForFormat(doc, format) {
  if (!doc?.macros) return doc;
  const enabled = ['pptm', 'ppsm', 'potm', 'myspeech'].includes(format);
  if (!enabled) { const c = { ...doc }; delete c.macros; return c; }
  if (format === 'myspeech') return doc;
  const cp = doc.macros.codepage || 1252;
  return { ...doc, macros: { ...doc.macros, modules: doc.macros.modules.map((m) => (m.lang === 'basic' ? { ...m, encoded: bytesToB64(encodeCodepage(fullModuleText(m), cp)) } : m)) } };
}

/** The next free module name: Module1, Module2 … (JsModule1 … for JavaScript, Class1 … for classes). */
export function nextModuleName(doc, lang = 'basic', kind = 'standard') {
  const base = lang === 'js' ? 'JsModule' : kind === 'class' ? 'Class' : 'Module';
  const used = new Set(modulesOf(doc).map((m) => m.name.toLowerCase()));
  for (let i = 1; ; i++) if (!used.has(`${base}${i}`.toLowerCase())) return `${base}${i}`;
}

/** Source of a new, empty macro. */
export function macroTemplate(lang, name, description = '') {
  if (lang === 'js') return `async function ${name}() {\n${description ? `  // ${description}\n` : ''}  \n}\n`;
  return `Sub ${name}()\n${description ? `' ${description}\n` : ''}    \nEnd Sub\n`;
}

/** Removes a procedure / function from a module source (Macros › Delete). */
export function removeProcedure(source, lang, name) {
  const lines = String(source).replace(/\r\n?/g, '\n').split('\n');
  const esc = name.replace(/[^\w]/g, '');
  if (lang === 'js') {
    const start = lines.findIndex((l) => new RegExp(`^\\s*(async\\s+)?function\\s+${esc}\\s*\\(`).test(l));
    if (start < 0) return source;
    let depth = 0, seen = false, end = start;
    for (let i = start; i < lines.length; i++) {
      for (const c of lines[i].replace(/(["'`])(?:\\.|(?!\1).)*\1|\/\/.*$/g, '')) { if (c === '{') { depth++; seen = true; } else if (c === '}') depth--; }
      if (seen && depth <= 0) { end = i; break; }
      end = i;
    }
    lines.splice(start, end - start + 1);
    return lines.join('\n').replace(/\n{3,}/g, '\n\n');
  }
  const start = lines.findIndex((l) => new RegExp(`^\\s*(public\\s+|private\\s+)?(static\\s+)?(sub|function)\\s+${esc}\\b`, 'i').test(l));
  if (start < 0) return source;
  const kind = /function/i.test(lines[start]) && !/\bsub\s/i.test(lines[start]) ? 'function' : 'sub';
  let end = lines.findIndex((l, i) => i > start && new RegExp(`^\\s*end\\s+${kind}\\b`, 'i').test(l));
  if (end < 0) end = lines.length - 1;
  lines.splice(start, end - start + 1);
  return lines.join('\n').replace(/\n{3,}/g, '\n\n');
}
