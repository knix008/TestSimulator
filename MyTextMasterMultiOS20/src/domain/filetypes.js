// The types of files the program opens, each with an icon of its own: in Windows Explorer
// (scripts/render-icons.mjs draws src-tauri/icons/filetypes/*.ico and filetypes.json from this table,
// src-tauri/src/filetypes.rs registers them) and in the program's own lists and tabs (icons.js, "type-<id>").
import { baseName, extOf } from './doctypes.js';

// Whether Windows opens an extension with this program:
//   always  the program's own files and Markdown
//   switch  when nothing else does, and all of them with Settings › General › File icons
//   free    only when nothing else does (other programs are the usual ones for these)
//   never   only offered under "Open with" (pictures, films, scripts that run on a double click)
const type = (id, label, mark, colors, ko, en, claim, ext) => ({ id, label, mark, colors, name: { ko, en }, ext: ext.split(' ').map((e) => (/[=]/.test(e) ? e.split('=') : [e, claim])) });

/** mark: what the page shows; a word is written, the names in ART are drawn. */
export const FILE_TYPES = [
  type('markdown', 'MD', '@markdown', ['#5b8cff', '#6a2df0'], 'Markdown 문서', 'Markdown document', 'always', 'md markdown mdown mkd mdx'),
  type('html', 'HTML', '@code', ['#ff9f43', '#e8431a'], 'HTML 문서', 'HTML document', 'free', 'html htm xhtml shtml'),
  type('text', 'TXT', '@lines', ['#7c93b8', '#465a7d'], '텍스트 문서', 'Text document', 'switch', 'txt text'),
  type('log', 'LOG', '@log', ['#8b97a8', '#39424f'], '로그 파일', 'Log file', 'switch', 'log'),
  type('csv', 'CSV', '@table', ['#3ddc84', '#0f8a4b'], 'CSV 표', 'CSV table', 'free', 'csv'),
  type('tsv', 'TSV', '@table', ['#2fd3b5', '#0b7d73'], 'TSV 표', 'TSV table', 'free', 'tsv'),
  type('json', 'JSON', '@braces', ['#ffc53d', '#d98200'], 'JSON 데이터', 'JSON data', 'switch', 'json'),
  type('xml', 'XML', '@code', ['#26c6da', '#00778a'], 'XML 데이터', 'XML data', 'switch', 'xml'),
  type('yaml', 'YAML', '@tree', ['#ff7a90', '#c3224b'], 'YAML 데이터', 'YAML data', 'switch', 'yml yaml'),
  type('toml', 'TOML', '@tree', ['#c98a5e', '#8a431c'], 'TOML 설정', 'TOML settings', 'switch', 'toml'),
  type('config', 'CFG', '@gear', ['#9aa7bd', '#56627a'], '설정 파일', 'Settings file', 'switch', 'ini cfg conf properties env gitignore'),
  type('css', 'CSS', 'CSS', ['#4f9dff', '#1b4fd6'], '스타일 시트', 'Style sheet', 'switch', 'css scss less'),
  type('javascript', 'JS', 'JS', ['#ffdf4d', '#e0a400'], 'JavaScript 코드', 'JavaScript source', 'switch', 'js mjs cjs jsx'),
  type('typescript', 'TS', 'TS', ['#4aa3ff', '#1e62c9'], 'TypeScript 코드', 'TypeScript source', 'switch', 'ts tsx'),
  type('vue', 'VUE', 'V', ['#58d6a0', '#23855c'], 'Vue 구성 요소', 'Vue component', 'switch', 'vue'),
  type('python', 'PY', 'PY', ['#5aa9e6', '#27598f'], 'Python 코드', 'Python source', 'switch', 'py'),
  type('java', 'JAVA', 'JV', ['#ff8a65', '#c2371a'], 'Java 코드', 'Java source', 'switch', 'java'),
  type('kotlin', 'KT', 'KT', ['#c77dff', '#e0508b'], 'Kotlin 코드', 'Kotlin source', 'switch', 'kt'),
  type('c', 'C', 'C', ['#7ea6e0', '#33589c'], 'C 코드', 'C source', 'switch', 'c h'),
  type('cpp', 'C++', 'C++', ['#5b9bd5', '#0a4a8f'], 'C++ 코드', 'C++ source', 'switch', 'cpp hpp'),
  type('csharp', 'C#', 'C#', ['#b57edc', '#6a1b9a'], 'C# 코드', 'C# source', 'switch', 'cs'),
  type('rust', 'RS', 'RS', ['#f08a5d', '#a3401b'], 'Rust 코드', 'Rust source', 'switch', 'rs'),
  type('go', 'GO', 'GO', ['#4dd8f0', '#0089a8'], 'Go 코드', 'Go source', 'switch', 'go'),
  type('ruby', 'RB', 'RB', ['#ff6b6b', '#a4161a'], 'Ruby 코드', 'Ruby source', 'switch', 'rb'),
  type('php', 'PHP', 'PHP', ['#a5a9e6', '#565ba6'], 'PHP 코드', 'PHP source', 'switch', 'php'),
  type('swift', 'SWIFT', 'SW', ['#ffa45b', '#ee4323'], 'Swift 코드', 'Swift source', 'switch', 'swift'),
  type('lua', 'LUA', 'LUA', ['#6c8cff', '#1c2a9c'], 'Lua 코드', 'Lua source', 'switch', 'lua'),
  type('perl', 'PL', 'PL', ['#7fa8c9', '#39577a'], 'Perl 코드', 'Perl source', 'switch', 'pl'),
  type('r', 'R', 'R', ['#74a9ff', '#1f5fbf'], 'R 코드', 'R source', 'switch', 'r'),
  type('shell', 'SH', '@prompt', ['#66d17a', '#1f6e3a'], '셸 스크립트', 'Shell script', 'switch', 'sh bash zsh'),
  type('batch', 'BAT', '@prompt', ['#a0aec0', '#3c4758'], '배치 파일', 'Batch file', 'never', 'bat cmd'),
  type('powershell', 'PS1', '@prompt', ['#5fa8ff', '#123a86'], 'PowerShell 스크립트', 'PowerShell script', 'never', 'ps1'),
  type('sql', 'SQL', '@database', ['#ffb35c', '#c9620f'], 'SQL 스크립트', 'SQL script', 'switch', 'sql'),
  type('diff', 'DIFF', '@diff', ['#8bd450', '#4a8a14'], '변경 내용(패치)', 'Patch', 'switch', 'diff patch'),
  type('tex', 'TEX', 'TeX', ['#5fc9b5', '#17705f'], 'TeX 문서', 'TeX document', 'free', 'tex'),
  type('markup', 'RST', '@lines', ['#b79cff', '#6b46c1'], '서식 있는 텍스트 원본', 'Markup text', 'switch', 'rst adoc'),
  type('subtitle', 'SUB', '@subtitle', ['#f78fd0', '#b0267f'], '자막 파일', 'Subtitles', 'free', 'srt vtt'),
  type('svg', 'SVG', '@vector', ['#ffb84d', '#e0691a'], 'SVG 그림', 'SVG picture', 'free', 'svg'),
  type('image', 'IMG', '@image', ['#46d5b3', '#0e8f9c'], '그림', 'Picture', 'never', 'png jpg jpeg jfif gif webp bmp ico avif apng'),
  type('video', 'VIDEO', '@video', ['#ff6f91', '#a5154a'], '동영상', 'Video', 'never', 'mp4 m4v webm mkv mov ogv avi mpg mpeg 3gp wmv'),
  type('audio', 'AUDIO', '@audio', ['#c084fc', '#7020c9'], '오디오', 'Audio', 'never', 'mp3 wav flac ogg oga opus m4a aac weba wma aif aiff mid midi'),
  type('pdf', 'PDF', '@pdf', ['#ff6b5e', '#c01c12'], 'PDF 문서', 'PDF document', 'never', 'pdf'),
  type('binary', 'BIN', '@binary', ['#7d8aa0', '#232c3d'], '이진 파일', 'Binary file', 'never', 'bin dat'),
  type('session', 'SESSION', '@session', ['#67b7ff', '#7a3bff'], 'MyTextMaster 세션', 'MyTextMaster session', 'always', 'mtsession'),
  type('project', 'PROJECT', '@project', ['#ffc94d', '#f0671f'], 'MyTextMaster 프로젝트', 'MyTextMaster project', 'always', 'mtproj'),
];

const byId = new Map(FILE_TYPES.map((entry) => [entry.id, entry]));
const byExt = new Map(FILE_TYPES.flatMap((entry) => entry.ext.map(([ext]) => [ext, entry.id])));
const KIND_TYPE = { hex: 'binary', image: 'image', video: 'video', audio: 'audio', pdf: 'pdf', markdown: 'markdown', html: 'html' };
// Files with a name and no extension, and those of the hex editor without a type of their own.
const NAMES = { dockerfile: 'shell', makefile: 'shell' };
const HEX = new Set('exe dll so dylib o obj class zip 7z rar gz tar iso img db sqlite woff woff2 ttf otf'.split(' '));

/** The type of a file from its name; unknown ones are text. */
export function fileType(name) {
  const ext = extOf(name);
  const base = baseName(name).toLowerCase();
  return byId.get(byExt.get(ext || base.replace(/^\./, '')) ?? NAMES[base] ?? (HEX.has(ext) ? 'binary' : 'text'));
}
/** Names for icon(): of a file, and of an open document (its kind may not be the one of its name). */
export const fileIcon = (name) => `type-${fileType(name).id}`;
export const docIcon = (doc) => (doc.kind === 'compare' ? 'compare' : KIND_TYPE[doc.kind] ? `type-${KIND_TYPE[doc.kind]}` : fileIcon(doc.name));

// ───────── pictures: drawn in a 100 × 100 box, in one colour (C)

const S = 'fill="none" stroke="C" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"';
const ART = {
  markdown: `<path d="M6 76V26l22 27 22-27v50M78 26v46M62 57l16 17 16-17" ${S}/>`,
  code: `<path d="M28 26L6 50l22 24M72 26l22 24-22 24M58 18L42 82" ${S}/>`,
  lines: `<path d="M10 20h80M10 42h80M10 64h80M10 86h44" ${S}/>`,
  log: `<path d="M34 20h58M34 50h58M34 80h40" ${S}/><g fill="C"><circle cx="12" cy="20" r="7"/><circle cx="12" cy="50" r="7"/><circle cx="12" cy="80" r="7"/></g>`,
  table: `<path d="M10 14h80v72H10zM10 38h80M10 62h80M38 14v72" ${S}/>`,
  braces: `<path d="M36 10c-16 0-18 8-18 18v8c0 9-4 14-12 14 8 0 12 5 12 14v8c0 10 2 18 18 18M64 10c16 0 18 8 18 18v8c0 9 4 14 12 14-8 0-12 5-12 14v8c0 10-2 18-18 18" ${S}/>`,
  tree: `<path d="M16 12v68h26M16 44h26M58 12h34M58 44h34M58 80h34" ${S}/>`,
  gear: `<circle cx="50" cy="50" r="24" ${S}/><path d="M50 6v16M50 78v16M6 50h16M78 50h16M19 19l11 11M70 70l11 11M81 19L70 30M30 70L19 81" ${S}/>`,
  prompt: `<path d="M10 22l28 28-28 28M50 80h40" ${S}/>`,
  database: `<ellipse cx="50" cy="22" rx="38" ry="14" ${S}/><path d="M12 22v56c0 8 17 14 38 14s38-6 38-14V22M12 50c0 8 17 14 38 14s38-6 38-14" ${S}/>`,
  diff: `<path d="M50 8v48M26 32h48M26 86h48" ${S}/>`,
  subtitle: `<path d="M10 18h80v64H10zM24 48h18M54 48h22M24 66h32M68 66h8" ${S}/>`,
  vector: `<path d="M16 80C20 20 80 20 84 80" ${S}/><g fill="C"><rect x="4" y="70" width="24" height="24" rx="4"/><rect x="72" y="70" width="24" height="24" rx="4"/><rect x="38" y="22" width="24" height="24" rx="4"/></g>`,
  image: `<path d="M8 14h84v72H8zM10 78l26-30 18 20 14-14 24 24" ${S}/><circle cx="68" cy="34" r="8" fill="C"/>`,
  video: `<path d="M24 12l62 38-62 38z" fill="C" stroke="C" stroke-width="10" stroke-linejoin="round"/>`,
  audio: `<path d="M34 76V22l52-10v54" ${S}/><g fill="C"><ellipse cx="22" cy="78" rx="17" ry="13"/><ellipse cx="74" cy="68" rx="17" ry="13"/></g>`,
  pdf: `<path d="M48 8c-12 0-2 38 30 54 20 10 20-8-8-6C34 58 8 76 10 86c4 14 48-50 44-72-1-4-3-6-6-6z" ${S}/>`,
  binary: `<path d="M12 12h20v28H12zM60 12h10v28M12 60h10v28M56 60h22v28H56zM52 40h34M6 88h32" ${S}/>`,
  session: `<path d="M28 26V10h64v50H76M8 30h66v58H8zM8 48h66" ${S}/>`,
  project: `<path d="M8 22h30l12 14h42v48H8z" ${S}/><path d="M34 62l12 11 22-22" ${S}/>`,
};

const PAGE = 'M44 0h252l104 104v380a44 44 0 0 1-44 44H44a44 44 0 0 1-44-44V44A44 44 0 0 1 44 0z';
const write = (text, x, y, size, fill, width) => `<text x="${x}" y="${y}" font-family="'Segoe UI','Noto Sans',Arial,sans-serif" font-weight="800" font-size="${size}" text-anchor="middle" fill="${fill}"${width ? ` textLength="${width}" lengthAdjust="spacingAndGlyphs"` : ''}>${text}</text>`;
/** The mark in a box of `size` with its centre at x, y. */
function mark(entry, x, y, size, color, weight = 1) {
  const art = entry.mark.startsWith('@') ? ART[entry.mark.slice(1)] : null;
  if (art) return `<g transform="translate(${x - size / 2} ${y - size / 2}) scale(${size / 100})">${art.replaceAll('"C"', `"${color}"`).replaceAll('stroke-width="10"', `stroke-width="${10 * weight}"`)}</g>`;
  const { length } = entry.mark;
  const height = [1, 1.25, 1, 0.78][length] * size;
  return write(entry.mark, x, y + height * 0.36, height, color, length > 1 ? size * 1.24 : 0);
}

/** The icon of a type as SVG text. small: up to 24 pixels (a coloured page with the mark alone). */
export function fileTypeSvg(id, { small = false } = {}) {
  const entry = byId.get(id) ?? byId.get('text');
  const [a, b] = entry.colors;
  const color = '<linearGradient id="c" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="A"/><stop offset="1" stop-color="B"/></linearGradient>'.replace('A', a).replace('B', b);
  if (small) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 528 528"><defs>${color}</defs><g transform="translate(40 0) scale(1.1 1)"><path d="${PAGE}" fill="url(#c)"/><path d="M296 0v70a34 34 0 0 0 34 34h70z" fill="#fff" opacity="0.75"/></g>${mark(entry, 260, 316, 270, '#ffffff', 1.5)}</svg>`;
  }
  // The page as in the program's icon (shadow, edge, face), the mark, and a ribbon around it with the name of the type.
  const size = Math.min(128, 560 / Math.max(3, entry.label.length));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><defs>${color}
<linearGradient id="p" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#dbe3f6"/></linearGradient>
<linearGradient id="f" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#a9b6d8"/></linearGradient>
<linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.45"/><stop offset="0.5" stop-color="#fff" stop-opacity="0.08"/><stop offset="1" stop-color="#000" stop-opacity="0.16"/></linearGradient>
<filter id="s" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="16"/></filter></defs>
<g transform="translate(168 40) scale(1.72)"><path d="${PAGE}" fill="#0b1030" opacity="0.38" filter="url(#s)" transform="translate(0 12)"/><path d="${PAGE}" fill="${b}" transform="translate(0 12)"/><path d="${PAGE}" fill="url(#p)"/><path d="M296 8l96 98h-64a32 32 0 0 1-32-32z" fill="#0b1030" opacity="0.25" filter="url(#s)"/><path d="M296 0v70a34 34 0 0 0 34 34h70z" fill="url(#f)"/></g>
${mark(entry, 482, 400, 300, 'url(#c)').replaceAll('url(#c)', b)}
<rect x="118" y="658" width="788" height="196" rx="46" fill="#0b1030" opacity="0.45" filter="url(#s)" transform="translate(0 16)"/>
<rect x="118" y="662" width="788" height="196" rx="46" fill="${b}"/><rect x="118" y="646" width="788" height="196" rx="46" fill="url(#c)"/><rect x="118" y="646" width="788" height="196" rx="46" fill="url(#g)"/>
${write(entry.label, 512, 744 + size * 0.36, size, '#ffffff')}</svg>`;
}
