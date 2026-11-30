// Syntax colour schemes of the editor (Source Insight / UltraEdit style), each with a light and a dark variant that
// follows the app theme. A scheme is a set of CSS variables on the document root; the editor's highlight style and
// the symbol classes read them (editor/source.js), so switching costs nothing.

const S = (light, dark) => ({ light, dark });

export const PALETTES = {
  default: S(
    { keyword: '#0033b3', comment: '#5f7f5f', string: '#067d17', number: '#1750eb', type: '#008080', function: '#00627a', definition: '#871094', property: '#871094', macro: '#9e880d', operator: '#383a42', tag: '#0033b3', heading: '#0033b3', link: '#2f6fdd', variable: '#1d1d1d', inserted: '#1a7f37', deleted: '#cf222e' },
    { keyword: '#cf8e6d', comment: '#7a8a7a', string: '#6aab73', number: '#2aacb8', type: '#4ec9b0', function: '#56a8f5', definition: '#c77dbb', property: '#c77dbb', macro: '#d5b778', operator: '#bcbec4', tag: '#d5b778', heading: '#56a8f5', link: '#6cb6ff', variable: '#dcdcdc', inserted: '#73c991', deleted: '#f47067' },
  ),
  sourceInsight: S(
    { keyword: '#0000ff', comment: '#008000', string: '#a31515', number: '#c00000', type: '#2b91af', function: '#800000', definition: '#000080', property: '#800080', macro: '#6f008a', operator: '#000000', tag: '#0000ff', heading: '#800000', link: '#0000ee', variable: '#000080', inserted: '#007000', deleted: '#c00000', functionWeight: '700', typeWeight: '700' },
    { keyword: '#569cd6', comment: '#6a9955', string: '#ce9178', number: '#f48771', type: '#4ec9b0', function: '#ffcc66', definition: '#9cdcfe', property: '#c586c0', macro: '#d16969', operator: '#d4d4d4', tag: '#569cd6', heading: '#ffcc66', link: '#4fc1ff', variable: '#9cdcfe', inserted: '#6a9955', deleted: '#f48771', functionWeight: '700', typeWeight: '700' },
  ),
  ultraEdit: S(
    { keyword: '#0000ff', comment: '#008000', string: '#808080', number: '#ff0000', type: '#8000ff', function: '#000000', definition: '#000000', property: '#804000', macro: '#008080', operator: '#ff00ff', tag: '#0000ff', heading: '#0000ff', link: '#0000ff', variable: '#000000', inserted: '#008000', deleted: '#ff0000', functionWeight: '700', keywordWeight: '400', commentStyle: 'normal' },
    { keyword: '#66b2ff', comment: '#57a64a', string: '#b5b5b5', number: '#ff6b6b', type: '#c38cff', function: '#ffffff', definition: '#ffffff', property: '#e0a060', macro: '#4dd0d0', operator: '#ff80ff', tag: '#66b2ff', heading: '#66b2ff', link: '#66b2ff', variable: '#e8e8e8', inserted: '#57a64a', deleted: '#ff6b6b', functionWeight: '700', keywordWeight: '400', commentStyle: 'normal' },
  ),
  monokai: S(
    { keyword: '#c7254e', comment: '#8a8a7a', string: '#a68b00', number: '#7b4fd0', type: '#1f8ea3', function: '#4f8f00', definition: '#4f8f00', property: '#1f8ea3', macro: '#c7254e', operator: '#555', tag: '#c7254e', heading: '#4f8f00', link: '#1f8ea3', variable: '#272822', inserted: '#4f8f00', deleted: '#c7254e' },
    { keyword: '#f92672', comment: '#88846f', string: '#e6db74', number: '#ae81ff', type: '#66d9ef', function: '#a6e22e', definition: '#a6e22e', property: '#66d9ef', macro: '#f92672', operator: '#f8f8f2', tag: '#f92672', heading: '#a6e22e', link: '#66d9ef', variable: '#f8f8f2', inserted: '#a6e22e', deleted: '#f92672' },
  ),
  solarized: S(
    { keyword: '#859900', comment: '#93a1a1', string: '#2aa198', number: '#d33682', type: '#b58900', function: '#268bd2', definition: '#268bd2', property: '#6c71c4', macro: '#cb4b16', operator: '#586e75', tag: '#268bd2', heading: '#cb4b16', link: '#268bd2', variable: '#586e75', inserted: '#859900', deleted: '#dc322f' },
    { keyword: '#859900', comment: '#586e75', string: '#2aa198', number: '#d33682', type: '#b58900', function: '#268bd2', definition: '#268bd2', property: '#6c71c4', macro: '#cb4b16', operator: '#93a1a1', tag: '#268bd2', heading: '#cb4b16', link: '#268bd2', variable: '#93a1a1', inserted: '#859900', deleted: '#dc322f' },
  ),
  github: S(
    { keyword: '#cf222e', comment: '#6e7781', string: '#0a3069', number: '#0550ae', type: '#953800', function: '#8250df', definition: '#953800', property: '#0550ae', macro: '#116329', operator: '#24292f', tag: '#116329', heading: '#0550ae', link: '#0969da', variable: '#24292f', inserted: '#116329', deleted: '#82071e' },
    { keyword: '#ff7b72', comment: '#8b949e', string: '#a5d6ff', number: '#79c0ff', type: '#ffa657', function: '#d2a8ff', definition: '#ffa657', property: '#79c0ff', macro: '#7ee787', operator: '#c9d1d9', tag: '#7ee787', heading: '#79c0ff', link: '#58a6ff', variable: '#c9d1d9', inserted: '#7ee787', deleted: '#ffa198' },
  ),
  mono: S(
    { keyword: '#111', comment: '#888', string: '#444', number: '#444', type: '#111', function: '#111', definition: '#111', property: '#333', macro: '#333', operator: '#555', tag: '#111', heading: '#111', link: '#111', variable: '#222', inserted: '#111', deleted: '#555' },
    { keyword: '#eee', comment: '#888', string: '#bbb', number: '#bbb', type: '#eee', function: '#fff', definition: '#eee', property: '#ccc', macro: '#ccc', operator: '#aaa', tag: '#eee', heading: '#fff', link: '#fff', variable: '#ddd', inserted: '#eee', deleted: '#aaa' },
  ),
};
export const PALETTE_IDS = Object.keys(PALETTES);

/** Sets the scheme's variables (and the editor surface colours derived from the app theme) on `root`. */
export function applyPalette(id, dark, root = globalThis.document?.documentElement) {
  if (!root) return;
  const p = (PALETTES[id] ?? PALETTES.default)[dark ? 'dark' : 'light'];
  const set = (k, v) => root.style.setProperty(k, v);
  for (const [k, v] of Object.entries(p)) if (!/Weight|Style$/.test(k)) set(`--syn-${k}`, v);
  set('--syn-function-weight', p.functionWeight ?? '600');
  set('--syn-type-weight', p.typeWeight ?? '600');
  set('--syn-keyword-weight', p.keywordWeight ?? '600');
  set('--syn-comment-style', p.commentStyle ?? 'italic');
}

/** The editor's font, size and line height as CSS variables. */
export function applyEditorFont(settings, root = globalThis.document?.documentElement) {
  if (!root) return;
  const family = settings.editorFont ? `"${settings.editorFont}", ` : '';
  root.style.setProperty('--ed-font', `${family}"Cascadia Code", "Cascadia Mono", Consolas, "D2Coding", "JetBrains Mono", "Fira Code", Menlo, "DejaVu Sans Mono", monospace`);
  root.style.setProperty('--ed-size', `${settings.editorFontSize ?? 14}px`);
  root.style.setProperty('--ed-line', String(settings.editorLineHeight ?? 1.5));
  root.style.setProperty('--ed-ligatures', settings.ligatures ? 'normal' : 'none');
}
