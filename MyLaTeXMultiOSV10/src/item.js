// What the caret stands in - a heading, a picture, a figure, a table, a formula, a list, a reference … - as things
// with properties. Each property knows its value and which changes of the text give it another one. The panel at the
// right draws them (panels.js); this file knows only texts and places, so it can be tested without a page.
import { T } from './i18n.js';
import { HEADS, SIZES } from './inserts.js';

/** The end of a group that opens at `i`, or -1. */
function shut(t, i) {
  const [a, b] = t[i] === '[' ? ['[', ']'] : ['{', '}']; let depth = 0; let curly = 0;
  for (let k = i; k < t.length && k < i + 40000; k += 1) {
    const c = t[k];
    if (c === '\\') k += 1; else if (c === '%') { k = t.indexOf('\n', k); if (k < 0) return -1; } else if (a === '[' && c === '{') curly += 1; else if (a === '[' && c === '}') { curly -= 1; if (curly < 0) return -1; } else if (c === a && !curly) depth += 1; else if (c === b && !curly) { depth -= 1; if (!depth) return k; }
  }
  return -1;
}
/** The [ ] and { } groups that follow a place: { open, from, to, text } with the places of what is inside. */
export function groups(t, i, most = 6) {
  const out = [];
  while (out.length < most) {
    let k = i; while (t[k] === ' ' || (t[k] === '\n' && t[k + 1] !== '\n' && /[ \t]*[[{]/y.test(t.slice(k + 1, k + 40)))) k += 1;
    if (t[k] !== '[' && t[k] !== '{') break;
    const e = shut(t, k); if (e < 0) break;
    out.push({ open: t[k], from: k + 1, to: e, text: t.slice(k + 1, e) }); i = e + 1;
  }
  return out;
}
const commented = (t, i) => { const a = t.lastIndexOf('\n', i - 1) + 1; return /(^|[^\\])%/.test(t.slice(a, i)); };
const parts = (name, from, end, g) => ({ name: name.replace('*', ''), star: name.endsWith('*'), from, end, all: g, opt: g.find((x) => x.open === '[') ?? null, args: g.filter((x) => x.open === '{') });
/** The commands around a place, the innermost first. */
export function commandsAt(t, pos) {
  const out = []; const a = Math.max(0, pos - 6000); const find = /\\([A-Za-z@]+\*?)/g; find.lastIndex = a;
  for (let m = find.exec(t); m && m.index <= pos; m = find.exec(t)) {
    if (['begin', 'end', 'item'].includes(m[1]) || commented(t, m.index)) continue;
    const g = groups(t, m.index + m[0].length); const end = g.length ? g[g.length - 1].to + 1 : m.index + m[0].length;
    if (end >= pos) out.push({ ...parts(m[1], m.index, end, g), after: m.index + m[0].length });
  }
  return out.reverse();
}
/** The environments around a place, the innermost first. */
export function envsAt(t, pos) {
  const stack = []; const find = /\\(begin|end)\s*\{([^{}\n]*)\}/g; const done = [];
  for (let m = find.exec(t); m; m = find.exec(t)) {
    if (commented(t, m.index)) continue;
    if (m[1] === 'begin') { if (m.index > pos && !stack.some((s) => s.at <= pos)) break; stack.push({ at: m.index, name: m[2], nameAt: m.index + m[0].indexOf('{') + 1, after: m.index + m[0].length }); continue; }
    let k = stack.length - 1; while (k >= 0 && stack[k].name !== m[2]) k -= 1;
    if (k < 0) continue;
    const s = stack[k]; stack.length = k; const end = m.index + m[0].length;
    if (s.at <= pos && end >= pos) { const g = takes(s.name) ? groups(t, s.after, takes(s.name)) : []; const inner = g.length ? g[g.length - 1].to + 1 : s.after; done.push({ ...parts(s.name, s.at, end, g), env: true, nameAt: s.nameAt, endAt: m.index + m[0].indexOf('{') + 1, full: s.name, after: s.after, inner: [inner, m.index], body: t.slice(inner, m.index) }); }
    if (m.index > pos && !stack.some((x) => x.at <= pos)) break;
  }
  return done;
}
const takes = (name) => ({ tabular: 2, array: 2, longtable: 2, 'tabular*': 3, tabularx: 3, minipage: 4, subfigure: 2, wrapfigure: 4, multicols: 2, frame: 2, thebibliography: 1, tikzpicture: 1, axis: 1, lstlisting: 1, tcolorbox: 1, figure: 1, 'figure*': 1, table: 1, 'table*': 1, itemize: 1, enumerate: 1, description: 1, theorem: 1, lemma: 1, definition: 1, example: 1, proof: 1, algorithm: 1, algorithmic: 1, alignat: 1 })[name] ?? 0;

/** "a=1, b={x,y}, c" as [[name, value | null]] */
export function pairs(s) {
  const out = []; let depth = 0; let at = 0;
  for (let i = 0; i <= s.length; i += 1) { const c = s[i]; if (c === '\\') { i += 1; continue; } if (c === '{' || c === '[') depth += 1; if (c === '}' || c === ']') depth -= 1; if (i === s.length || (c === ',' && !depth)) { const x = s.slice(at, i).trim(); at = i + 1; if (!x) continue; const e = x.indexOf('='); out.push(e < 0 ? [x, null] : [x.slice(0, e).trim(), x.slice(e + 1).trim()]); } }
  return out;
}
const written = (l) => l.map(([k, v]) => (v === null ? k : `${k}=${v}`)).join(', ');
const put = (g, insert) => [{ from: g.from, to: g.to, insert }];
/** The [ ] of a thing with other words in it; '' takes it away. */
function setOpt(x, words) { if (x.opt) return words ? put(x.opt, words) : [{ from: x.opt.from - 1, to: x.opt.to + 1, insert: '' }]; return words ? [{ from: x.after, to: x.after, insert: `[${words}]` }] : []; }
const get = (x, k) => pairs(x.opt?.text ?? '').find((p) => p[0] === k)?.[1] ?? '';
const has = (x, k) => pairs(x.opt?.text ?? '').some((p) => p[0] === k);
/** One name of the [ ]: null takes it away, true is a name without a value. */
function setPair(x, k, v) { const l = pairs(x.opt?.text ?? ''); const i = l.findIndex((p) => p[0] === k); const now = v === null || v === '' || v === false ? null : [k, v === true ? null : /[,\]=]/.test(v) && !/^\{.*\}$/s.test(v) ? `{${v}}` : v]; if (i >= 0) { if (now) l[i] = now; else l.splice(i, 1); } else if (now) l.push(now); return setOpt(x, written(l)); }
/** One of several words of the [ ] (11pt of 10pt, 11pt, 12pt). */
function setOne(x, words, v) { const l = pairs(x.opt?.text ?? '').filter((p) => !words.includes(p[0])); if (v) l.unshift([v, null]); return setOpt(x, written(l)); }
const oneOf = (x, words) => pairs(x.opt?.text ?? '').map((p) => p[0]).find((k) => words.includes(k)) ?? '';

const f = (type, icon, label, value, set, more = {}) => ({ type, icon, label, value, set, ...more });
const text = (icon, label, value, set, more) => f('text', icon, label, value, set, more);
const pick = (icon, label, value, options, set, more) => f('select', icon, label, value, set, { options: options.some(([v]) => String(v) === String(value)) ? options : [[value, value || '—'], ...options], ...more });
const flip = (icon, label, value, set, more) => f('toggle', icon, label, Boolean(value), set, more);
const arg = (x, n, icon, label, more) => (x.args[n] ? [text(icon, label, x.args[n].text, (v) => put(x.args[n], v), more)] : []);
const rename = (x, to) => (x.env ? [{ from: x.nameAt, to: x.nameAt + x.full.length, insert: to }, { from: x.endAt, to: x.endAt + x.full.length, insert: to }] : [{ from: x.from + 1, to: x.after, insert: to }]);

/** A command within a body, not one of an environment further in. */
function inside(x, name) {
  const find = new RegExp(`\\\\${name}(?![A-Za-z])`, 'g'); find.lastIndex = 0;
  for (let m = find.exec(x.body); m; m = find.exec(x.body)) {
    const before = x.body.slice(0, m.index); if (commented(x.body, m.index)) continue;
    const nested = (before.match(/\\begin\{sub/g) ?? []).length > (before.match(/\\end\{sub/g) ?? []).length; if (nested) continue;
    const at = x.inner[0] + m.index; const g = groups(x.body, m.index + m[0].length, 2).map((y) => ({ ...y, from: y.from + x.inner[0], to: y.to + x.inner[0] }));
    return { ...parts(name, at, g.length ? g[g.length - 1].to + 1 : at + m[0].length, g), after: at + m[0].length };
  }
  return null;
}
/** A line of its own at the end of a body, with the margin of the lines there. */
const lineAtEnd = (x, words) => { const pad = /\n([ \t]+)\S/.exec(x.body)?.[1] ?? '  '; const tail = /\n[ \t]*$/.exec(x.body); const at = x.inner[1] - (tail ? tail[0].length : 0); return [{ from: at, to: at, insert: `\n${pad}${words}` }]; };
const labelOf = (x, kind) => { const l = inside(x, 'label'); const v = l?.args[0]?.text ?? ''; return text('tag', T('이름표', 'Label'), v, (n) => (l ? (n ? { rename: [v, n] } : [{ from: l.from, to: l.end, insert: '' }]) : n ? lineAtEnd(x, `\\label{${n}}`) : []), { hint: `${kind}:…` }); };
const captionOf = (x) => { const c = inside(x, 'caption'); return text('caption', T('설명', 'Caption'), c?.args[0]?.text ?? '', (n) => (c ? (n ? put(c.args[0], n) : [{ from: c.from, to: c.end, insert: '' }]) : n ? lineAtEnd(x, `\\caption{${n}}`) : [])); };

const MATHS = ['equation', 'align', 'gather', 'multline', 'displaymath', 'eqnarray', 'flalign'];
const MATRICES = ['matrix', 'pmatrix', 'bmatrix', 'Bmatrix', 'vmatrix', 'Vmatrix', 'smallmatrix', 'cases'];
const LISTS = ['itemize', 'enumerate', 'description'];
const REFS = ['ref', 'eqref', 'autoref', 'cref', 'Cref', 'pageref', 'nameref', 'vref'];
const CITES = ['cite', 'citep', 'citet', 'citeauthor', 'citeyear', 'parencite', 'textcite', 'footcite', 'autocite', 'nocite'];
const LETTERS = ['textbf', 'textit', 'emph', 'underline', 'texttt', 'textsc', 'textsf', 'textrm', 'textsl', 'textsuperscript', 'textsubscript', 'sout'];
const headName = (n) => ({ part: T('부', 'Part'), chapter: T('장', 'Chapter'), section: T('절', 'Section'), subsection: T('소절', 'Subsection'), subsubsection: T('소소절', 'Subsubsection'), paragraph: T('문단 제목', 'Paragraph'), subparagraph: T('작은 문단 제목', 'Subparagraph') })[n];
const sizes = [['', T('보통', 'Usual')], ...['.25', '.33', '.5', '.66', '.75', '.8', '.9', ''].slice(0, 7).map((k) => [`${k}\\linewidth`, `${Math.round(Number(k) * 100)} % ${T('글 너비', 'of the text')}`]), ['\\linewidth', `100 % ${T('글 너비', 'of the text')}`]];
const spots = () => [['', T('정하지 않음', 'Not said')], ['htbp', T('여기, 위, 아래, 따로 (htbp)', 'Here, top, bottom, page (htbp)')], ['h', T('여기쯤 (h)', 'About here (h)')], ['H', T('바로 여기 (H)', 'Right here (H)')], ['t', T('쪽 위 (t)', 'Top of a page (t)')], ['b', T('쪽 아래 (b)', 'Bottom of a page (b)')], ['p', T('따로 한 쪽 (p)', 'Page of its own (p)')], ['!htbp', '!htbp']];

/** what: { labels, sources, pictures, texs, bibs } the names there are. → { icon, name, from, to, fields, tools } or null */
function command(x, what) {
  const n = x.name; const names = (l) => l.map((v) => [v, v]); const one = (icon, name, fields, tools = []) => ({ icon, name, from: x.from, to: x.end, fields, tools });
  if (HEADS.includes(n)) return one('heading', headName(n), [
    pick('outlineLevels', T('단계', 'Level'), n, HEADS.map((h) => [h, headName(h)]), (v) => rename(x, `${v}${x.star ? '*' : ''}`)), ...arg(x, 0, 'edit', T('제목', 'Heading')),
    text('toc', T('차례에 쓸 짧은 제목', 'Short one for the contents'), x.opt?.text ?? '', (v) => setOpt(x, v)), flip('listNumber', T('번호 매기기', 'Numbered'), !x.star, (v) => rename(x, `${n}${v ? '' : '*'}`)),
    ...(() => { const l = /^\s*\\label\{([^}]*)\}/.exec(what.after ?? ''); return [text('tag', T('이름표', 'Label'), l?.[1] ?? '', (v) => (l ? (v ? { rename: [l[1], v] } : [{ from: x.end, to: x.end + l[0].length, insert: '' }]) : v ? [{ from: x.end, to: x.end, insert: `\\label{${v}}` }] : []), { hint: 'sec:…' })]; })(),
  ], ['promote', 'demote']);
  if (n === 'includegraphics') return one('picture', T('그림', 'Picture'), [
    x.args[0] ? pick('file', T('파일', 'File'), x.args[0].text, names(what.pictures), (v) => put(x.args[0], v)) : null,
    pick('sizeWidth', T('너비', 'Width'), get(x, 'width'), sizes, (v) => setPair(x, 'width', v)), text('resizeWidth', T('너비 직접', 'Width by hand'), get(x, 'width'), (v) => setPair(x, 'width', v), { hint: '5cm' }), text('sizeHeight', T('높이', 'Height'), get(x, 'height'), (v) => setPair(x, 'height', v), { hint: '3cm' }),
    f('number', 'percent', T('배율', 'Scale'), get(x, 'scale'), (v) => setPair(x, 'scale', v === null ? '' : String(v)), { min: 0.05, max: 10, step: 0.1 }), f('number', 'rotateRight', T('회전 (°)', 'Turn (°)'), get(x, 'angle'), (v) => setPair(x, 'angle', v ? String(v) : ''), { min: -360, max: 360, step: 15 }),
    flip('lock', T('비율 유지', 'Keep its shape'), has(x, 'keepaspectratio'), (v) => setPair(x, 'keepaspectratio', v)), text('pictureCrop', T('잘라 내기 (왼 아래 오 위)', 'Trim (l b r t)'), get(x, 'trim'), (v) => { const l = pairs(x.opt?.text ?? '').filter((p) => p[0] !== 'trim' && p[0] !== 'clip'); if (v) l.push(['trim', v], ['clip', null]); return setOpt(x, written(l)); }, { hint: '1cm 0 1cm 0' }),
  ].filter(Boolean), ['replacePicture', 'openTarget']);
  if (REFS.includes(n)) return one('crossRef', T('참조', 'Reference'), [pick('tag', T('가리키는 곳', 'Points at'), x.args[0]?.text ?? '', names(what.labels), (v) => put(x.args[0], v)), pick('styles', T('방식', 'Kind'), n, [['ref', T('번호', 'Number')], ['eqref', T('(번호) 수식', '(number) formula')], ['cref', T('이름과 번호', 'Name and number')], ['autoref', T('이름과 번호 (링크)', 'Name and number (link)')], ['pageref', T('쪽', 'Page')], ['nameref', T('제목', 'Title')]], (v) => ({ edits: rename(x, v), need: { eqref: 'amsmath', cref: 'cleveref', autoref: 'hyperref', nameref: 'hyperref' }[v] }))], ['openTarget']);
  if (CITES.includes(n)) return one('mergeField', T('인용', 'Citation'), [text('key', T('문헌 이름', 'Sources'), x.args[0]?.text ?? '', (v) => put(x.args[0], v)), pick('add', T('문헌 더하기', 'Add a source'), '', [['', '—'], ...what.sources.map((s) => [s, s])], (v) => (v ? put(x.args[0], [...x.args[0].text.split(',').map((s) => s.trim()).filter(Boolean), v].join(',')) : [])), text('pagesPanel', T('쪽 등 덧붙임', 'Page or note'), x.opt?.text ?? '', (v) => setOpt(x, v), { hint: 'p.~12' })], ['openTarget']);
  if (n === 'label') return one('tag', T('이름표', 'Label'), [text('tag', T('이름 (참조도 함께 바뀜)', 'Name (references follow)'), x.args[0]?.text ?? '', (v) => (v ? { rename: [x.args[0].text, v] } : []))]);
  if (n === 'documentclass') return one('docProps', T('문서 종류', 'Kind of document'), [
    ...(x.args[0] ? [pick('template', T('종류', 'Class'), x.args[0].text, ['article', 'report', 'book', 'beamer', 'letter', 'oblivoir', 'memoir', 'scrartcl', 'standalone'].map((v) => [v, v]), (v) => put(x.args[0], v))] : []),
    pick('fontUp', T('글자 크기', 'Letter size'), oneOf(x, ['10pt', '11pt', '12pt']), [['', T('보통 (10pt)', 'Usual (10pt)')], ['10pt', '10pt'], ['11pt', '11pt'], ['12pt', '12pt']], (v) => setOne(x, ['10pt', '11pt', '12pt'], v)),
    pick('paperSize', T('용지', 'Paper'), oneOf(x, ['a4paper', 'a5paper', 'b5paper', 'letterpaper', 'legalpaper']), [['', T('정하지 않음', 'Not said')], ['a4paper', 'A4'], ['a5paper', 'A5'], ['b5paper', 'B5'], ['letterpaper', 'Letter'], ['legalpaper', 'Legal']], (v) => setOne(x, ['a4paper', 'a5paper', 'b5paper', 'letterpaper', 'legalpaper'], v)),
    flip('columns', T('두 단', 'Two columns'), has(x, 'twocolumn'), (v) => setPair(x, 'twocolumn', v)), flip('oddEven', T('양면', 'Two sides'), has(x, 'twoside'), (v) => setOne(x, ['twoside', 'oneside'], v ? 'twoside' : '')), flip('landscape', T('가로', 'Landscape'), has(x, 'landscape'), (v) => setPair(x, 'landscape', v)), flip('filePage', T('제목을 따로 한 쪽에', 'Title page'), has(x, 'titlepage'), (v) => setPair(x, 'titlepage', v)), flip('edit', T('초안 (넘친 줄 표시)', 'Draft (marks long lines)'), has(x, 'draft'), (v) => setPair(x, 'draft', v)),
  ], ['fonts']);
  if (['setmainfont', 'setsansfont', 'setmonofont', 'setmainhangulfont', 'setsanshangulfont', 'setmonohangulfont', 'setmathfont', 'fontspec', 'hangulfontspec'].includes(n)) return one('font', T('글꼴', 'Font'), [...arg(x, 0, 'font', T('이름', 'Name')), text('gear', T('선택 사항', 'Options'), x.opt?.text ?? '', (v) => setOpt(x, v))], ['fonts']);
  if (n === 'usepackage' || n === 'RequirePackage') return one('embedObject', T('패키지', 'Package'), [...arg(x, 0, 'embedObject', T('이름', 'Name')), text('gear', T('선택 사항', 'Options'), x.opt?.text ?? '', (v) => setOpt(x, v))], ['packageSettings']);
  if (n === 'geometry') return one('margins', T('쪽 여백', 'Margins'), ['margin', 'left', 'right', 'top', 'bottom'].map((k, i) => { const y = { opt: x.args[0], after: 0 }; return text(['margins', 'alignLeft', 'alignRight', 'alignTop', 'alignBottom'][i], [T('모두', 'All'), T('왼쪽', 'Left'), T('오른쪽', 'Right'), T('위', 'Top'), T('아래', 'Bottom')][i], get(y, k), (v) => { const l = pairs(x.args[0].text).filter((p) => p[0] !== k); if (v) l.push([k, v]); return put(x.args[0], written(l)); }, { hint: '25mm' }); }));
  if (n === 'href' || n === 'url') return one('hyperlink', T('링크', 'Link'), [...arg(x, 0, 'globe', T('주소', 'Address')), ...arg(x, 1, 'edit', T('보이는 글', 'Words'))], ['openTarget']);
  if (['textcolor', 'colorbox', 'color'].includes(n)) return one('textColor', T('색', 'Colour'), [...(x.args[0] ? [pick('palette', T('색', 'Colour'), x.args[0].text, ['black', 'gray', 'red', 'orange', 'yellow', 'green', 'teal', 'cyan', 'blue', 'violet', 'purple', 'magenta', 'brown'].map((v) => [v, v]), (v) => put(x.args[0], v))] : []), ...arg(x, 1, 'edit', T('글', 'Words'))]);
  if (LETTERS.includes(n)) return one('letterShape', T('글자 모양', 'Letters'), [pick('styles', T('모양', 'Look'), n, [['textbf', T('굵게', 'Bold')], ['textit', T('기울임', 'Italic')], ['emph', T('강조', 'Emphasis')], ['underline', T('밑줄', 'Underline')], ['texttt', T('고정폭', 'Typewriter')], ['textsc', T('작은 대문자', 'Small capitals')], ['textsf', T('돋움', 'Sans serif')], ['textsuperscript', T('위 첨자', 'Superscript')], ['textsubscript', T('아래 첨자', 'Subscript')]], (v) => rename(x, v)), ...arg(x, 0, 'edit', T('글', 'Words'))], ['unwrap']);
  if (n === 'footnote' || n === 'caption') return one(n === 'caption' ? 'caption' : 'footnote', n === 'caption' ? T('설명', 'Caption') : T('각주', 'Footnote'), [...arg(x, 0, 'edit', T('글', 'Words'), { long: true }), ...(n === 'caption' ? [text('toc', T('차례에 쓸 짧은 글', 'Short one for the list'), x.opt?.text ?? '', (v) => setOpt(x, v))] : [])]);
  if (['input', 'include', 'subfile'].includes(n)) return one('textFromFile', T('끼워 넣은 파일', 'File taken in'), [...(x.args[0] ? [pick('file', T('파일', 'File'), x.args[0].text, names(what.texs), (v) => put(x.args[0], v))] : []), pick('convertKind', T('방식', 'How'), n, [['input', T('그 자리에', 'Right here')], ['include', T('새 쪽에서', 'On a new page')]], (v) => rename(x, v))], ['openTarget']);
  if (n === 'bibliography' || n === 'addbibresource') return one('database', T('문헌 파일', 'File of sources'), [...arg(x, 0, 'file', T('파일', 'File'))], ['openTarget', 'bibliographyPanel']);
  if (n === 'bibliographystyle') return one('listShape', T('문헌 목록 모양', 'Look of the sources'), [pick('styles', T('모양', 'Style'), x.args[0]?.text ?? '', ['plain', 'unsrt', 'abbrv', 'alpha', 'plainnat', 'abbrvnat', 'unsrtnat', 'ieeetr', 'acm', 'apalike', 'siam'].map((v) => [v, v]), (v) => put(x.args[0], v))]);
  if (['title', 'author', 'date'].includes(n)) return one('title' === n ? 'mdWrite' : n === 'author' ? 'user' : 'calendar', { title: T('문서 제목', 'Title of the document'), author: T('지은이', 'Author'), date: T('날짜', 'Date') }[n], arg(x, 0, 'edit', T('글', 'Words')));
  if (n === 'vspace' || n === 'hspace') return one('spaceAfter', T('간격', 'Space'), [...arg(x, 0, 'sizeHeight', T('크기', 'Size')), flip('pageBreak', T('쪽 끝에서도 지키기', 'Also at the edge'), x.star, (v) => rename(x, `${n}${v ? '*' : ''}`))]);
  if (['frac', 'dfrac', 'tfrac', 'binom'].includes(n)) return one('equation', T('분수', 'Fraction'), [pick('styles', T('크기', 'Size'), n, [['frac', T('보통', 'Usual')], ['dfrac', T('크게', 'Large')], ['tfrac', T('작게', 'Small')], ['binom', T('이항 계수', 'Binomial')]], (v) => rename(x, v)), ...arg(x, 0, 'rowAbove', T('위', 'Above')), ...arg(x, 1, 'rowBelow', T('아래', 'Below'))]);
  if (n === 'sqrt') return one('equation', T('근호', 'Root'), [text('superscript', T('몇 제곱근', 'Degree'), x.opt?.text ?? '', (v) => setOpt(x, v)), ...arg(x, 0, 'edit', T('안쪽', 'Inside'))]);
  if (!x.all.length) return null;
  return one('mdCode', `\\${n}`, [...x.all].map((g, i) => text(g.open === '[' ? 'gear' : 'edit', g.open === '[' ? T('선택 사항', 'Options') : T(`값 ${x.args.indexOf(g) + 1}`, `Value ${x.args.indexOf(g) + 1}`), g.text, (v) => put(g, v), { n: i })), []);
}
function env(x, what) {
  const n = x.name; const one = (icon, name, fields, tools = []) => ({ icon, name, from: x.from, to: x.end, fields, tools, env: x });
  if (['figure', 'table', 'subfigure', 'wrapfigure'].includes(n)) {
    const pic = inside(x, 'includegraphics'); const float = n === 'figure' || n === 'table'; const c = inside(x, 'centering');
    return one(n === 'table' ? 'caption' : 'imageInline', { figure: T('그림 틀', 'Figure'), table: T('표 틀', 'Table'), subfigure: T('작은 그림', 'Part of a figure'), wrapfigure: T('글 속 그림', 'Figure in the text') }[n], [captionOf(x), labelOf(x, n === 'table' ? 'tab' : 'fig'),
      ...(float ? [pick('position', T('놓일 곳', 'Place'), x.opt?.text ?? '', spots(), (v) => ({ edits: setOpt(x, v), need: v === 'H' ? 'float' : '' })), flip('columns', T('두 단에 걸쳐', 'Over both columns'), x.star, (v) => rename(x, `${n}${v ? '*' : ''}`))] : []), ...(n === 'subfigure' && x.args[0] ? [text('sizeWidth', T('너비', 'Width'), x.args[0].text, (v) => put(x.args[0], v))] : []), ...(n === 'wrapfigure' ? [pick('imageWrap', T('쪽', 'Side'), x.args[0]?.text ?? 'r', [['r', T('오른쪽', 'Right')], ['l', T('왼쪽', 'Left')]], (v) => put(x.args[0], v)), ...arg(x, 1, 'sizeWidth', T('너비', 'Width'))] : []),
      flip('textAlignCenter', T('가운데로', 'Centred'), c, (v) => (v ? [{ from: x.inner[0], to: x.inner[0], insert: '\n  \\centering' }] : [{ from: c.from, to: c.end, insert: '' }])),
      ...(pic ? [pick('sizeWidth', T('그림 너비', 'Width of the picture'), get(pic, 'width'), sizes, (v) => setPair(pic, 'width', v))] : [])], n === 'table' ? ['i_table'] : []);
  }
  if (['tabular', 'tabularx', 'longtable', 'array'].includes(n)) {
    const spec = x.args[x.args.length - 1]; const cols = spec ? spec.text.replace(/\{[^{}]*\}/g, '').replace(/[^lcrXpmbSD]/g, '').length : 0; const lines = /\\toprule/.test(x.body) ? 'book' : /\\hline/.test(x.body) ? 'lines' : 'none';
    return one('table', T('표', 'Table'), [f('fact', 'info', T('크기', 'Size'), `${(x.body.match(/\\\\/g) ?? []).length} × ${cols}`), ...(spec ? [text('colsEven', T('열 모양 (l c r p{ })', 'Columns (l c r p{ })'), spec.text, (v) => put(spec, v))] : []), ...(n === 'tabularx' ? arg(x, 0, 'sizeWidth', T('너비', 'Width')) : []), f('fact', 'cellBorders', T('줄', 'Rules'), { book: T('위·가운데·아래 (booktabs)', 'Top, middle, bottom (booktabs)'), lines: T('줄 있음', 'Lines'), none: T('없음', 'None') }[lines])], ['editTable', 'rowAdd', 'colAdd', 'rowDrop', 'colDrop', 'tidyTable']);
  }
  if (MATHS.includes(n) || n === 'math') return one('equation', T('수식', 'Formula'), [pick('styles', T('종류', 'Kind'), n, [['equation', T('한 줄', 'One line')], ['align', T('줄 맞춤 (&)', 'Aligned at &')], ['gather', T('가운데로 모음', 'Centred lines')], ['multline', T('여러 줄에 걸침', 'Over several lines')], ['flalign', T('양 끝 맞춤', 'To both edges')]], (v) => ({ edits: rename(x, `${v}${x.star ? '*' : ''}`), need: v === 'equation' ? '' : 'amsmath' })), flip('listNumber', T('번호 매기기', 'Numbered'), !x.star, (v) => ({ edits: rename(x, `${n}${v ? '' : '*'}`), need: 'amsmath' })), labelOf(x, 'eq')], ['editFormula']);
  if (MATRICES.includes(n)) { const rows = x.body.split('\\\\'); return one('grid', T('행렬', 'Matrix'), [f('fact', 'info', T('크기', 'Size'), `${rows.filter((r) => r.trim()).length} × ${(rows[0].match(/(?<!\\)&/g) ?? []).length + 1}`), pick('cellBorders', T('괄호', 'Brackets'), n, [['matrix', T('없음', 'None')], ['pmatrix', '( )'], ['bmatrix', '[ ]'], ['Bmatrix', '{ }'], ['vmatrix', '| |'], ['Vmatrix', '‖ ‖'], ['cases', T('경우 {', 'Cases {')]], (v) => rename(x, v))], ['rowAdd', 'colAdd', 'rowDrop', 'colDrop', 'tidyTable']); }
  if (LISTS.includes(n)) { const y = x; return one(n === 'enumerate' ? 'listNumber' : 'listBullet', T('목록', 'List'), [pick('listShape', T('종류', 'Kind'), n, [['itemize', T('글머리표', 'Bullets')], ['enumerate', T('번호', 'Numbers')], ['description', T('용어 설명', 'Descriptions')]], (v) => rename(x, v)), f('fact', 'info', T('항목 수', 'Items'), String((x.body.match(/\\item(?![A-Za-z])/g) ?? []).length)),
    ...(n === 'description' ? [] : [pick('tag', T('표시', 'Mark'), get(y, 'label'), n === 'enumerate' ? [['', '1.'], ['(\\arabic*)', '(1)'], ['(\\alph*)', '(a)'], ['\\Alph*.', 'A.'], ['(\\roman*)', '(i)'], ['\\Roman*.', 'I.']] : [['', '•'], ['--', '–'], ['$\\ast$', '∗'], ['$\\circ$', '∘'], ['$\\triangleright$', '▹'], ['$\\square$', '☐']], (v) => ({ edits: setPair(x, 'label', v), need: v ? 'enumitem' : '' }))]),
    flip('lineSpacing', T('촘촘하게', 'Close together'), has(x, 'nosep'), (v) => ({ edits: setPair(x, 'nosep', v), need: v ? 'enumitem' : '' })), ...(n === 'enumerate' ? [flip('stepForward', T('앞 목록에 이어서', 'Go on from the last list'), has(x, 'resume'), (v) => ({ edits: setPair(x, 'resume', v), need: v ? 'enumitem' : '' }))] : [])], ['i_item']); }
  if (n === 'lstlisting') return one('console', T('프로그램 코드', 'Program code'), [pick('mdCode', T('언어', 'Language'), get(x, 'language'), [['', T('정하지 않음', 'Not said')], ...['Python', 'C', 'C++', 'Java', 'JavaScript', 'R', 'Matlab', 'SQL', 'bash', 'HTML', 'TeX'].map((v) => [v, v])], (v) => setPair(x, 'language', v)), text('caption', T('설명', 'Caption'), get(x, 'caption').replace(/^\{(.*)\}$/s, '$1'), (v) => setPair(x, 'caption', v)), text('tag', T('이름표', 'Label'), get(x, 'label'), (v) => setPair(x, 'label', v), { hint: 'lst:…' }), flip('lineNumbers', T('줄 번호', 'Line numbers'), get(x, 'numbers') === 'left', (v) => setPair(x, 'numbers', v ? 'left' : 'none'))]);
  if (n === 'minipage') return one('mdBoth', T('작은 쪽', 'Small page'), [...arg(x, 0, 'sizeWidth', T('너비', 'Width')), pick('valignTop', T('맞춤', 'Lined up at'), x.opt?.text ?? '', [['', T('가운데', 'Middle')], ['t', T('첫 줄', 'First line')], ['b', T('마지막 줄', 'Last line')]], (v) => setOpt(x, v))]);
  if (n === 'multicols') return one('columns', T('여러 단', 'Columns'), arg(x, 0, 'columns', T('단 수', 'Number')));
  if (n === 'frame') return one('presentation', T('발표 화면', 'Slide'), [text('edit', T('제목', 'Title'), x.args[0]?.text ?? '', (v) => (x.args[0] ? put(x.args[0], v) : [{ from: x.after, to: x.after, insert: `{${v}}` }])), text('gear', T('선택 사항', 'Options'), x.opt?.text ?? '', (v) => setOpt(x, v), { hint: 'fragile' })]);
  if (['theorem', 'lemma', 'definition', 'example', 'corollary', 'proposition', 'remark', 'proof'].includes(n)) return one('bulb', T('정리와 증명', 'Theorem or proof'), [pick('styles', T('종류', 'Kind'), n, [['theorem', T('정리', 'Theorem')], ['lemma', T('보조정리', 'Lemma')], ['definition', T('정의', 'Definition')], ['example', T('예제', 'Example')], ['proof', T('증명', 'Proof')]], (v) => ({ edits: rename(x, v), theorem: v })), text('edit', T('이름', 'Name'), x.opt?.text ?? '', (v) => setOpt(x, v)), labelOf(x, 'thm')]);
  if (['center', 'flushleft', 'flushright', 'quote', 'quotation', 'verse'].includes(n)) return one('textAlignCenter', T('문단 모음', 'Block of text'), [pick('styles', T('모양', 'Look'), n, [['center', T('가운데', 'Centred')], ['flushleft', T('왼쪽', 'Left')], ['flushright', T('오른쪽', 'Right')], ['quote', T('인용', 'Quotation')], ['verse', T('시', 'Verse')]], (v) => rename(x, v))], ['unwrap']);
  if (n === 'document') return null;
  return one('template', n, [text('styles', T('이름', 'Name'), x.full, (v) => (/^[A-Za-z@]+\*?$/.test(v) ? rename(x, v) : [])), ...x.all.map((g) => text(g.open === '[' ? 'gear' : 'edit', g.open === '[' ? T('선택 사항', 'Options') : T('값', 'Value'), g.text, (v) => put(g, v)))]);
}
/** Everything the place stands in, from the inside out (at most four things). */
export function itemsAt(t, pos, what) {
  const envs = envsAt(t, pos); const none = { labels: [], sources: [], pictures: [], texs: [], ...what };
  const cmds = commandsAt(t, pos).filter((c) => !envs[0] || c.from >= envs[0].from);
  const raw = envs[0] && ['verbatim', 'lstlisting', 'minted', 'comment'].includes(envs[0].name) && pos > envs[0].inner[0] ? [] : cmds;
  // A line that begins with a heading: the caret behind it is still at the heading.
  return [...raw.map((c) => command(c, { ...none, after: t.slice(c.end, c.end + 200) })), ...envs.map((e) => env(e, none))].filter(Boolean).slice(0, 4);
}
export { SIZES };
