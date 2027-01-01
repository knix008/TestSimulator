// What stands before \begin{document}: which packages are there, and where another line goes.

/** Text without its comments, every place where it was. */
export const plain = (t) => t.replace(/(?<!\\)((?:\\\\)*)%[^\n]*/g, (m, a) => a + ' '.repeat(m.length - a.length));
/** Korean from beginning to end: then the names of tables and figures and the date are Korean, too. */
export const mostlyHangul = (t) => { const w = plain(t).replace(/\\[A-Za-z]+/g, ''); return (w.match(/[가-힣]/g) ?? []).length > (w.match(/[A-Za-z]+/g) ?? []).length; };
export const hasHangul = (t) => /[ᄀ-ᇿ㄰-㆏가-힯]/.test(plain(t));
/** Classes and packages that set Korean by themselves. */
const KOREAN = ['kotex', 'xetexko', 'luatexko', 'xeCJK', 'CJKutf8', 'CJK', 'ko.TeX', 'dhucs', 'polyglossia'];
const KOREAN_CLASSES = ['oblivoir', 'xoblivoir', 'memucs', 'beamer-ko'];
export const setsKorean = (info) => KOREAN_CLASSES.includes(info.class) || info.packages.some((p) => KOREAN.includes(p.name));

/** Where the preamble ends. */
const preamble = (t) => { const p = plain(t); const i = p.search(/\\begin\s*\{document\}/); return i < 0 ? p : p.slice(0, i); };
const lineEnd = (t, i) => { const e = t.indexOf('\n', i); return e < 0 ? t.length : e; };
export function packagesOf(t) { return [...preamble(t).matchAll(/\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g)].flatMap((m) => m[1].split(',').map((x) => x.trim()).filter(Boolean)); }

/**
 * The change that puts a line into the preamble: after the last \usepackage (`pre`: at its very end), or after
 * \documentclass. → { from, to, insert } or null when it stands there already.
 */
export function lineInto(t, line, { late = false } = {}) {
  const p = preamble(t);
  if (p.split('\n').some((l) => l.trim() === line.trim())) return null;
  const packages = [...p.matchAll(/\\(?:usepackage|RequirePackage|usetikzlibrary)\s*(?:\[[^\]]*\])?\s*\{[^}]*\}/g)]; const last = packages[packages.length - 1];
  const kind = /\\documentclass\s*(?:\[[^\]]*\])?\s*\{[^}]*\}/.exec(p);
  if (late && p.length < t.length) { const at = p.length; const alone = at === 0 || t[at - 1] === '\n'; return { from: at, to: at, insert: `${alone ? '' : '\n'}${line}\n` }; }
  const after = last ? last.index + last[0].length : kind ? kind.index + kind[0].length : -1;
  if (after < 0) return { from: 0, to: 0, insert: `${line}\n` };
  const at = lineEnd(t, after);
  return { from: at, to: at, insert: `\n${line}` };
}
/** The change that brings a package in, or null. hyperref and cleveref go last, as they ask for. */
export function packageInto(t, name, options = '') {
  if (packagesOf(t).includes(name)) return null;
  const all = plain(t); const line = `\\usepackage${options ? `[${options}]` : ''}{${name}}`;
  if (name !== 'hyperref' && name !== 'cleveref') {
    const p = preamble(t); const end = [...p.matchAll(/^[ \t]*\\usepackage\s*(?:\[[^\]]*\])?\s*\{(hyperref|cleveref)\}/gm)][0];
    if (end && all) return { from: end.index, to: end.index, insert: `${line}\n` };
  } else if (name === 'hyperref') {
    const end = /^[ \t]*\\usepackage\s*(?:\[[^\]]*\])?\s*\{cleveref\}/m.exec(preamble(t));
    if (end) return { from: end.index, to: end.index, insert: `${line}\n` };
  }
  return lineInto(t, line);
}
/** The magic line `% !TEX root = ../main.tex` of a file that is part of another. */
export const rootOf = (t) => /^%\s*!\s*T[eE]X\s+root\s*=\s*(.+?)\s*$/m.exec(t.slice(0, 2000))?.[1] ?? '';

// ───────── fonts of the computer
/** What a font is chosen for → [the command, the package that has it]. */
export const FONT_ROLES = { main: ['setmainfont', 'fontspec'], sans: ['setsansfont', 'fontspec'], mono: ['setmonofont', 'fontspec'], hangul: ['setmainhangulfont', 'kotex'], hangulsans: ['setsanshangulfont', 'kotex'], hangulmono: ['setmonohangulfont', 'kotex'], math: ['setmathfont', 'unicode-math'] };
const fontLine = (t, role) => { const m = new RegExp(`\\\\${FONT_ROLES[role][0]}(?![A-Za-z])\\s*(\\[[^\\]]*\\])?\\s*\\{([^{}]*)\\}([ \\t]*\\[[^\\]]*\\])?`).exec(preamble(t)); return m && { from: m.index, to: m.index + m[0].length, name: m[2].trim() }; };
/** The fonts a document names: { main: 'Cambria', … } */
export const fontsOf = (t) => Object.fromEntries(Object.keys(FONT_ROLES).map((r) => [r, fontLine(t, r)?.name ?? '']).filter((x) => x[1]));
/** The change that sets the font of a role, or takes it away (name ''). null when there is nothing to do. */
export function fontInto(t, role, name) {
  const old = fontLine(t, role); const line = `\\${FONT_ROLES[role][0]}{${name}}`;
  if (!old) return name ? lineInto(t, line) : null;
  if (old.name === name) return null;
  if (name) return { from: old.from, to: old.to, insert: line };
  // A line of its own goes as a whole.
  const start = t.lastIndexOf('\n', old.from - 1) + 1; const end = lineEnd(t, old.to); const alone = !t.slice(start, old.from).trim() && !t.slice(old.to, end).trim();
  return alone ? { from: start, to: Math.min(t.length, end + 1), insert: '' } : { from: old.from, to: old.to, insert: '' };
}
