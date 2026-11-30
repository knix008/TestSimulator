// A picture for every programming language: a page with the language's own coloured badge and short name
// (C, C++, JS, PY, RS …), used by the tabs, the explorer, the language menus and the status bar.
// The page outline follows the theme (currentColor); the badge keeps the language's colour in every theme.
import { registerIcons } from './icons.js';

// id → [badge text, badge colour, text colour]
export const LANG_BADGES = {
  c: ['C', '#5c6bc0'], cpp: ['C++', '#00599c'], objc: ['OC', '#438eff'], csharp: ['C#', '#68217a'],
  java: ['JV', '#e76f00'], kotlin: ['KT', '#7f52ff'], scala: ['SC', '#dc322f'], groovy: ['GR', '#4298b8'],
  dart: ['DT', '#0175c2'], swift: ['SW', '#f05138'], javascript: ['JS', '#f7df1e', '#222'], typescript: ['TS', '#3178c6'],
  go: ['GO', '#00add8'], rust: ['RS', '#b7410e'], php: ['PHP', '#777bb4'], python: ['PY', '#3776ab'],
  ruby: ['RB', '#cc342d'], lua: ['LUA', '#000080'], perl: ['PL', '#39457e'], julia: ['JL', '#9558b2'],
  elixir: ['EX', '#6e4a7e'], r: ['R', '#276dc3'], matlab: ['M', '#e16737'], pascal: ['PAS', '#e3f171', '#222'],
  vb: ['VB', '#945db7'], fortran: ['F', '#734f96'], verilog: ['V', '#1f7a5a'], vhdl: ['VHD', '#2e7d32'],
  haskell: ['HS', '#5e5086'], erlang: ['ERL', '#a90533'], shell: ['SH', '#4eaa25'], powershell: ['PS', '#2671be'],
  batch: ['BAT', '#4d4d4d'], sql: ['SQL', '#e38c00'], asm: ['ASM', '#6e4c13'], html: ['HTM', '#e34c26'],
  xml: ['XML', '#0060ac'], css: ['CSS', '#1572b6'], scss: ['SCS', '#c6538c'], less: ['LES', '#1d365d'],
  json: ['{ }', '#cbcb41', '#222'], yaml: ['YML', '#cb171e'], toml: ['TML', '#9c4221'], ini: ['INI', '#6d8086'],
  markdown: ['MD', '#083fa1'], makefile: ['MK', '#427819'], cmake: ['CMK', '#064f8c'], dockerfile: ['DKR', '#2496ed'],
  diff: ['+/-', '#41b883'], plaintext: ['TXT', '#8a8f98'],
};

// extension → language (the explorer and the project tree know only the file name)
const EXTS = {
  c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', cxx: 'cpp', 'c++': 'cpp', hpp: 'cpp', hh: 'cpp', hxx: 'cpp', ino: 'cpp', inl: 'cpp', ipp: 'cpp', tpp: 'cpp',
  m: 'objc', mm: 'objc', cs: 'csharp', csx: 'csharp', java: 'java', kt: 'kotlin', kts: 'kotlin', scala: 'scala', sc: 'scala', groovy: 'groovy', gradle: 'groovy',
  dart: 'dart', swift: 'swift', js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'typescript',
  go: 'go', rs: 'rust', php: 'php', phtml: 'php', py: 'python', pyw: 'python', pyi: 'python', rb: 'ruby', rake: 'ruby', gemspec: 'ruby', lua: 'lua',
  pl: 'perl', pm: 'perl', jl: 'julia', ex: 'elixir', exs: 'elixir', r: 'r', pas: 'pascal', pp: 'pascal', dpr: 'pascal', lpr: 'pascal',
  vb: 'vb', vbs: 'vb', bas: 'vb', f: 'fortran', for: 'fortran', f90: 'fortran', f95: 'fortran', f03: 'fortran', v: 'verilog', sv: 'verilog', svh: 'verilog', vh: 'verilog',
  vhd: 'vhdl', vhdl: 'vhdl', hs: 'haskell', lhs: 'haskell', erl: 'erlang', hrl: 'erlang', sh: 'shell', bash: 'shell', zsh: 'shell', ksh: 'shell', fish: 'shell',
  ps1: 'powershell', psm1: 'powershell', psd1: 'powershell', bat: 'batch', cmd: 'batch', sql: 'sql', asm: 'asm', s: 'asm', nasm: 'asm', inc: 'asm',
  html: 'html', htm: 'html', xhtml: 'html', vue: 'html', svelte: 'html', xml: 'xml', xsd: 'xml', xsl: 'xml', xslt: 'xml', svg: 'xml', csproj: 'xml', vcxproj: 'xml', plist: 'xml', resx: 'xml', xaml: 'xml',
  css: 'css', scss: 'scss', sass: 'scss', less: 'less', json: 'json', jsonc: 'json', json5: 'json', geojson: 'json', yaml: 'yaml', yml: 'yaml', toml: 'toml',
  ini: 'ini', cfg: 'ini', conf: 'ini', properties: 'ini', reg: 'ini', editorconfig: 'ini', md: 'markdown', markdown: 'markdown', mk: 'makefile', mak: 'makefile',
  cmake: 'cmake', dockerfile: 'dockerfile', diff: 'diff', patch: 'diff', txt: 'plaintext', log: 'plaintext', text: 'plaintext',
};
const NAMES = { makefile: 'makefile', gnumakefile: 'makefile', 'cmakelists.txt': 'cmake', dockerfile: 'dockerfile', containerfile: 'dockerfile', '.bashrc': 'shell', '.zshrc': 'shell', '.profile': 'shell', gemfile: 'ruby', rakefile: 'ruby' };

/** The language of a file by its name only (null when the name says nothing). */
export function languageOfPath(path) {
  const name = String(path ?? '').split(/[\\/]/).pop().toLowerCase();
  if (NAMES[name]) return NAMES[name];
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? EXTS[name.slice(dot + 1)] ?? null : null;
}

/** The icon name of a language (`lang-<id>`; a generic code page for languages without a badge, user languages too). */
export const langIcon = (id) => (id && LANG_BADGES[id] ? `lang-${id}` : 'fileCode');

/** The icon name of a file: its language's when the name tells it, otherwise the generic code page. */
export const fileIconOf = (path) => langIcon(languageOfPath(path));

const PAGE = '<path d="M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v5h5"/>';
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

function badge([text, color, ink = '#fff']) {
  // the badge sits over the lower half of the page; longer names get a wider badge and smaller letters
  const n = [...text].length;
  const width = n >= 3 ? 17 : n === 2 ? 14 : 11;
  const size = n >= 3 ? 6.6 : 7.6;
  const x = 12.5 - width / 2;
  return `${PAGE}<rect x="${x}" y="11.5" width="${width}" height="9" rx="2" fill="${color}" stroke="none"/>`
    + `<text x="12.5" y="18.3" font-size="${size}" font-weight="800" text-anchor="middle" fill="${ink}" stroke="none" font-family="Segoe UI, Arial, sans-serif" letter-spacing="-0.3">${esc(text)}</text>`;
}

export const LANG_ICONS = Object.fromEntries(Object.entries(LANG_BADGES).map(([id, b]) => [`lang-${id}`, badge(b)]));

registerIcons(LANG_ICONS);
