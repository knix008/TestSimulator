// ISO 10303-21 (STEP physical file) reader: the DATA section as a map of instances.
//   #12 = CARTESIAN_POINT('',(0.,1.,2.));             → { type: 'CARTESIAN_POINT', args: ['', [0, 1, 2]] }
//   #13 = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) );  → { type: null, parts: { LENGTH_UNIT: [], … } }
// Values: numbers, strings, enumerations { e: 'T' }, references { r: 12 }, lists (arrays), $ → null,
// * → undefined, typed values { t: 'LENGTH_MEASURE', v: 25.4 }.

export class StepError extends Error {}

/** Parses the text of a STEP file: { header: [...instances], data: Map<id, instance> }. */
export function parsePart21(text) {
  if (!/^\s*ISO-10303-21\s*;/.test(text.slice(0, 200))) throw new StepError('cad.notStep');
  const data = new Map();
  const n = text.length;
  let i = text.indexOf('DATA');
  // The DATA keyword starts a line (also DATA('name') in edition 3).
  while (i >= 0 && !/[;\s]/.test(text[i - 1] ?? ';')) i = text.indexOf('DATA', i + 4);
  if (i < 0) throw new StepError('cad.noData');
  i = text.indexOf(';', i) + 1;

  const ws = () => {
    for (;;) {
      const c = text.charCodeAt(i);
      if (c === 32 || c === 10 || c === 13 || c === 9) { i++; continue; }
      if (c === 47 && text.charCodeAt(i + 1) === 42) { const e = text.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; continue; }
      return;
    }
  };
  const keyword = () => { const s = i; while (i < n) { const c = text.charCodeAt(i); if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 95 || c === 45) i++; else break; } return text.slice(s, i).toUpperCase(); };
  const string = () => {
    // 'It''s' — doubled quotes inside; \X2\…\X0\ and \X\hh encodings decoded.
    i++;
    let s = '';
    for (;;) {
      const e = text.indexOf("'", i);
      if (e < 0) throw new StepError('cad.badString');
      s += text.slice(i, e);
      i = e + 1;
      if (text[i] === "'") { s += "'"; i++; continue; }
      break;
    }
    return decodeString(s);
  };
  const value = () => {
    ws();
    const c = text[i];
    if (c === '(') return list();
    if (c === "'") return string();
    if (c === '#') { i++; const s = i; while (/[0-9]/.test(text[i])) i++; return { r: Number(text.slice(s, i)) }; }
    if (c === '$') { i++; return null; }
    if (c === '*') { i++; return undefined; }
    if (c === '.') { const e = text.indexOf('.', i + 1); const v = text.slice(i + 1, e); i = e + 1; return { e: v.toUpperCase() }; }
    if (c === '"') { const e = text.indexOf('"', i + 1); const v = text.slice(i + 1, e); i = e + 1; return { b: v }; }
    if (/[-+0-9.]/.test(c)) { const s = i; i++; while (i < n && /[0-9.eE+-]/.test(text[i])) i++; return Number(text.slice(s, i)); }
    if (/[A-Za-z]/.test(c)) {
      const t = keyword();
      ws();
      if (text[i] === '(') { const a = list(); return { t, v: a.length === 1 ? a[0] : a }; }
      return { t, v: null };
    }
    throw new StepError(`cad.badValue:${text.slice(i, i + 30)}`);
  };
  const list = () => {
    i++; // (
    const out = [];
    ws();
    if (text[i] === ')') { i++; return out; }
    for (;;) {
      out.push(value());
      ws();
      if (text[i] === ',') { i++; continue; }
      if (text[i] === ')') { i++; return out; }
      throw new StepError(`cad.badList:${text.slice(i, i + 30)}`);
    }
  };

  for (;;) {
    ws();
    if (i >= n) break;
    if (text.startsWith('ENDSEC', i)) break;
    if (text[i] !== '#') { const e = text.indexOf(';', i); if (e < 0) break; i = e + 1; continue; }
    i++;
    const s = i;
    while (/[0-9]/.test(text[i])) i++;
    const id = Number(text.slice(s, i));
    ws();
    if (text[i] !== '=') throw new StepError(`cad.badInstance:${id}`);
    i++;
    ws();
    if (text[i] === '(') {
      // A complex instance: several partial records.
      i++;
      const parts = {};
      for (;;) {
        ws();
        if (text[i] === ')') { i++; break; }
        const name = keyword();
        ws();
        parts[name] = text[i] === '(' ? list() : [];
      }
      data.set(id, { id, type: null, parts });
    } else {
      const type = keyword();
      ws();
      const args = text[i] === '(' ? list() : [];
      data.set(id, { id, type, args });
    }
    ws();
    if (text[i] === ';') i++;
  }
  return { data };
}

function decodeString(s) {
  if (!s.includes('\\')) return s;
  return s
    .replace(/\\X2\\([0-9A-Fa-f]+)\\X0\\/g, (_, h) => h.match(/.{4}/g).map((x) => String.fromCharCode(parseInt(x, 16))).join(''))
    .replace(/\\X4\\([0-9A-Fa-f]+)\\X0\\/g, (_, h) => h.match(/.{8}/g).map((x) => String.fromCodePoint(parseInt(x, 16))).join(''))
    .replace(/\\X\\([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\\\/g, '\\');
}
