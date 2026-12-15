// Font kinds: which icon a font gets in the font drop-downs (system, sans, serif, mono, script,
// display or Korean), guessed from its CSS family list or its name.

const has = (text, words) => words.some((w) => text.includes(w));

/** The kind of a font value ('' is the system font). */
export function fontKind(value) {
  const v = String(value ?? '').toLowerCase();
  if (!v) return 'system';
  if (has(v, ['monospace', 'mono', 'code', 'consol', 'courier', 'terminal', 'fixed'])) return 'mono';
  if (has(v, ['cursive', 'script', 'hand', 'brush', 'pen', 'comic', 'marker', 'pacifico', 'ink'])) return 'script';
  if (has(v, ['impact', 'black', 'heavy', 'display', 'poster', 'condensed', 'stencil', 'fantasy'])) return 'display';
  if (has(v, ['batang', 'myungjo', '명조', 'gungsuh', '궁서', '바탕'])) return 'serif';
  if (has(v, ['malgun', 'gulim', 'dotum', 'nanum', 'gothic', '고딕', '굴림', '돋움', ' sd ', 'hangul', 'myeongjo'])
    || /[ㄱ-힝]/.test(v)) return 'hangul';
  if (/(^|[^-])serif/.test(v) || has(v, ['times', 'georgia', 'garamond', 'roman', 'cambria', 'palatino', 'book', 'baskerville', 'didot', 'bodoni'])) return 'serif';
  return 'sans';
}

export const FONT_KIND_ICONS = { system: 'fontSystem', sans: 'fontSans', serif: 'fontSerif', mono: 'fontMono', script: 'fontScript', display: 'fontDisplay', hangul: 'fontHangul' };

/** The icon name of a font value. */
export const fontIcon = (value) => FONT_KIND_ICONS[fontKind(value)];

/** The attributes of a font <option>: its kind's icon, and the font itself to draw the name in. */
export function fontOptionAttrs(value) {
  const family = String(value ?? '').replace(/"/g, "'");
  return `data-icon="${fontIcon(value)}"${family ? ` style="font-family: ${family}"` : ''}`;
}
