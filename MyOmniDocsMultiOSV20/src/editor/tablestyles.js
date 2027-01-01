// The table styles (the gallery of Table → Table style): what each part of a table looks like, and the
// style sheet that shows it. The block between the marks is plain JSON: the document core reads this
// very file (crates/docscore/src/tablestyle.rs), so files, printing and the screen always agree.
//
// A style is a form in a colour ("band-blue"); the single ones stand alone. Colours in a form are the
// letters of its palette: A the accent, D dark, M middle, L light, W white. Parts: all (every cell),
// h the first row, t the last row, f / l the first / last column, b every other row, c every other
// column. borders: the lines the style begins with, line: what they look like, look: the parts it
// begins with.
export const TABLE_STYLE_DATA = /* styles:begin */ {
  "palettes": {
    "blue": { "A": "#2f6fb7", "D": "#1c3f6e", "M": "#a9c7e8", "L": "#e8f0f9", "W": "#ffffff" },
    "teal": { "A": "#178a84", "D": "#0d4f4c", "M": "#9bd3cf", "L": "#e4f4f3", "W": "#ffffff" },
    "green": { "A": "#4c8c34", "D": "#2b521d", "M": "#b4d5a5", "L": "#edf6e8", "W": "#ffffff" },
    "amber": { "A": "#c27a12", "D": "#70440a", "M": "#ecca94", "L": "#fcf3e3", "W": "#ffffff" },
    "red": { "A": "#b83a3a", "D": "#6c1f1f", "M": "#e6adad", "L": "#faeaea", "W": "#ffffff" },
    "violet": { "A": "#7550ad", "D": "#432c68", "M": "#c6b4e2", "L": "#f1ecf9", "W": "#ffffff" },
    "gray": { "A": "#5f6873", "D": "#2f353c", "M": "#c3c9d0", "L": "#f0f2f4", "W": "#ffffff" }
  },
  "forms": {
    "lines": { "borders": "horizontal", "line": "0.5pt solid M", "look": "hb", "h": { "bold": true, "color": "D", "top": "1pt solid A", "bottom": "1.5pt solid A" }, "t": { "bold": true, "top": "1pt solid A", "bottom": "1.5pt solid A" }, "f": { "bold": true }, "l": { "bold": true }, "b": { "fill": "L" }, "c": { "fill": "L" } },
    "band": { "borders": "grid", "line": "0.5pt solid M", "look": "hb", "h": { "bold": true, "fill": "A", "color": "W" }, "t": { "bold": true, "fill": "W", "top": "1.5pt double A" }, "f": { "bold": true, "color": "D" }, "l": { "bold": true, "color": "D" }, "b": { "fill": "L" }, "c": { "fill": "L" } },
    "block": { "borders": "grid", "line": "1pt solid W", "look": "hbf", "all": { "fill": "L" }, "h": { "bold": true, "fill": "A", "color": "W" }, "t": { "bold": true, "fill": "A", "color": "W" }, "f": { "bold": true, "fill": "M", "color": "D" }, "l": { "bold": true, "fill": "M", "color": "D" }, "b": { "fill": "M" }, "c": { "fill": "M" } },
    "frame": { "borders": "outer", "line": "1.5pt solid A", "look": "h", "h": { "bold": true, "fill": "L", "color": "D", "bottom": "1pt solid A" }, "t": { "bold": true, "fill": "L", "top": "1pt solid A" }, "f": { "bold": true, "color": "D" }, "l": { "bold": true, "color": "D" }, "b": { "fill": "L" }, "c": { "fill": "L" } },
    "ledger": { "borders": "horizontal", "line": "0.5pt dotted A", "look": "ht", "h": { "bold": true, "color": "D", "top": "1.5pt solid D", "bottom": "0.75pt solid D" }, "t": { "bold": true, "color": "D", "top": "0.75pt solid D", "bottom": "2.25pt double D" }, "f": { "italic": true }, "l": { "bold": true }, "b": { "fill": "L" }, "c": { "fill": "L" } },
    "column": { "borders": "outer", "line": "0.75pt solid A", "look": "hcf", "h": { "bold": true, "fill": "D", "color": "W" }, "t": { "bold": true, "fill": "M", "color": "D" }, "f": { "bold": true, "color": "D" }, "l": { "bold": true, "color": "D" }, "b": { "fill": "L" }, "c": { "fill": "L" } },
    "soft": { "borders": "grid", "line": "0.5pt solid M", "look": "hf", "h": { "bold": true, "fill": "M", "color": "D" }, "t": { "bold": true, "fill": "M", "color": "D" }, "f": { "bold": true, "fill": "L", "color": "D" }, "l": { "bold": true, "fill": "L", "color": "D" }, "b": { "fill": "L" }, "c": { "fill": "L" } },
    "night": { "borders": "horizontal", "line": "0.5pt solid A", "look": "hb", "all": { "fill": "D", "color": "W" }, "h": { "bold": true, "fill": "D", "color": "M", "bottom": "1.5pt solid M" }, "t": { "bold": true, "fill": "D", "color": "M", "top": "1.5pt solid M" }, "f": { "bold": true, "color": "M" }, "l": { "bold": true, "color": "M" }, "b": { "fill": "A" }, "c": { "fill": "A" } }
  },
  "single": {
    "plain": { "look": "h", "t": { "bold": true, "top": "1pt solid #404040" }, "f": { "bold": true }, "l": { "bold": true }, "b": { "fill": "#f2f2f2" }, "c": { "fill": "#f2f2f2" } },
    "grid": { "borders": "grid", "look": "h", "h": { "bold": true, "fill": "#f2f2f2" }, "t": { "bold": true, "fill": "#f2f2f2" }, "f": { "bold": true, "fill": "#f2f2f2" }, "l": { "bold": true, "fill": "#f2f2f2" }, "b": { "fill": "#f7f7f7" }, "c": { "fill": "#f7f7f7" } },
    "striped": { "look": "hb", "t": { "bold": true, "top": "1pt solid #404040" }, "f": { "bold": true }, "l": { "bold": true }, "b": { "fill": "#f2f2f2" }, "c": { "fill": "#f2f2f2" } },
    "header": { "look": "h", "h": { "bold": true, "bottom": "1.5pt solid #404040" }, "t": { "bold": true, "top": "1.5pt solid #404040" }, "f": { "bold": true }, "l": { "bold": true }, "b": { "fill": "#f2f2f2" }, "c": { "fill": "#f2f2f2" } },
    "dark": { "look": "hb", "h": { "bold": true, "fill": "#1f3864", "color": "#ffffff" }, "t": { "bold": true, "fill": "#b4c6e7" }, "f": { "bold": true }, "l": { "bold": true }, "b": { "fill": "#dae3f3" }, "c": { "fill": "#dae3f3" } },
    "colorful": { "look": "hbf", "h": { "bold": true, "fill": "#c55a11", "color": "#ffffff" }, "t": { "bold": true, "fill": "#f7caac" }, "f": { "bold": true }, "l": { "bold": true }, "b": { "fill": "#fbe5d6" }, "c": { "fill": "#fbe5d6" } },
    "minimal": { "borders": "horizontal", "look": "h", "h": { "bold": true }, "t": { "bold": true, "top": "1pt solid #404040" }, "f": { "bold": true }, "l": { "bold": true }, "b": { "fill": "#f7f7f7" }, "c": { "fill": "#f7f7f7" } },
    "accent": { "look": "h", "h": { "bold": true, "fill": "#e7edf6", "color": "#1f3864" }, "t": { "bold": true, "fill": "#e7edf6" }, "f": { "bold": true }, "l": { "bold": true }, "b": { "fill": "#f5f8fc" }, "c": { "fill": "#f5f8fc" } }
  }
} /* styles:end */;

const { palettes, forms, single } = TABLE_STYLE_DATA;
export const STYLE_COLORS = Object.keys(palettes);
export const STYLE_FORMS = Object.keys(forms);
export const SINGLE_STYLES = Object.keys(single);
/** Every style's id, the single ones first, then the forms in each colour. */
export const ALL_TABLE_STYLES = [...SINGLE_STYLES, ...STYLE_FORMS.flatMap((f) => STYLE_COLORS.map((c) => `${f}-${c}`))];
/** The parts of a style that can be switched on and off, in the order of their letters. */
export const LOOK_PARTS = ['h', 't', 'f', 'l', 'b', 'c'];
/** The look of the lines no style colours. */
export const PLAIN_LINE = '0.75pt solid #8c8c8c';

const cache = new Map();
/** A style with its colours filled in: { borders, line, look, all, h, t, f, l, b, c } (null: no such style). */
export function tableStyle(id) {
  if (cache.has(id)) return cache.get(id);
  let out = single[id] ?? null;
  const [form, color] = String(id ?? '').split('-');
  if (!out && forms[form] && palettes[color]) {
    const p = palettes[color];
    const paint = (v) => (typeof v === 'string' ? v.replace(/\b[ADMLW]\b/g, (k) => p[k]) : v);
    out = Object.fromEntries(Object.entries(forms[form]).map(([k, v]) => [k, v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([a, b]) => [a, paint(b)])) : k === 'line' ? paint(v) : v]));
  }
  cache.set(id, out);
  return out;
}

/** The parts a table shows: its own choice, or what its style begins with. */
export function lookOf(table) {
  const own = table.dataset.look;
  return own === undefined ? tableStyle(table.dataset.style)?.look ?? 'h' : own;
}

const cssOf = (p) => [p.fill && `background-color:${p.fill}`, p.color && `color:${p.color}`, p.bold && 'font-weight:700', p.italic && 'font-style:italic', p.top && `border-top:${p.top}`, p.bottom && `border-bottom:${p.bottom}`].filter(Boolean).join(';');

/** The style sheet of one style (the core's tablestyle.rs `css` writes the same rules). */
export function tableStyleCss(id) {
  const s = tableStyle(id);
  if (!s) return '';
  const me = `table[data-style="${id}"]${'[data-style]'.repeat(2)}`;
  const out = [];
  if (s.line) {
    out.push(`${me}[data-borders="grid"] > * > tr > * { border:${s.line}; }`, `${me}[data-borders="horizontal"] > * > tr > * { border-bottom:${s.line}; }`, `${me}[data-borders="outer"] { border:${s.line}; }`);
  }
  const on = (letter) => (s.look.includes(letter) ? `:is([data-look*="${letter}"], :not([data-look]))` : `[data-look*="${letter}"]`);
  const off = (letter) => (s.look.includes(letter) ? `[data-look]:not([data-look*="${letter}"])` : ':not([data-look*="' + letter + '"])');
  const rule = (level, when, cells, part) => { const css = part ? cssOf(part) : ''; if (css) out.push(`${me}${'[data-style]'.repeat(level)}${when} > ${cells} { ${css}; }`); };
  rule(1, '', '* > tr > *', s.all);
  rule(2, on('c') + on('f'), '* > tr > :is(:nth-child(2n):not([data-at]), [data-at~="even"])', s.c);
  rule(2, on('c') + off('f'), '* > tr > :is(:nth-child(2n+1):not([data-at]), [data-at~="odd"])', s.c);
  rule(5, on('b') + on('h'), '* > tr:nth-child(2n) > *', s.b);
  rule(5, on('b') + off('h'), '* > tr:nth-child(2n+1) > *', s.b);
  rule(9, on('f'), '* > tr > :is(:first-child:not([data-at]), [data-at~="first"])', s.f);
  rule(9, on('l'), '* > tr > :is(:last-child:not([data-at]), [data-at~="last"])', s.l);
  rule(12, on('t'), '* > tr:last-child > *', s.t);
  rule(12, on('h'), '* > tr:first-child > *', s.h);
  return out.join('\n');
}

/** Writes on the cells of styled tables with merged cells which column they stand in (the core's tablestyle.rs `marks`). */
export function markColumns(root) {
  for (const table of root.querySelectorAll('table[data-style]')) {
    const cells = [...table.rows].flatMap((row) => [...row.cells]);
    if (!cells.some((c) => c.colSpan > 1 || c.rowSpan > 1)) {
      for (const c of cells) if (c.hasAttribute('data-at')) c.removeAttribute('data-at');
      continue;
    }
    const taken = [];
    const at = new Map();
    let columns = 0;
    [...table.rows].forEach((row, r) => {
      let c = 0;
      for (const cell of row.cells) {
        while (taken[r]?.[c]) c += 1;
        for (let y = r; y < r + cell.rowSpan; y += 1) for (let x = c; x < c + cell.colSpan; x += 1) (taken[y] ??= [])[x] = true;
        at.set(cell, [c, c + cell.colSpan]);
        c += cell.colSpan;
        columns = Math.max(columns, c);
      }
    });
    for (const [cell, [a, b]] of at) {
      const mark = `${a % 2 ? 'even' : 'odd'}${a === 0 ? ' first' : ''}${b >= columns ? ' last' : ''}`;
      if (cell.dataset.at !== mark) cell.dataset.at = mark;
    }
  }
}

/** Puts the style sheet of every style into a page (once). */
export function installTableStyles(doc = document) {
  if (doc.getElementById('table-styles')) return;
  const el = doc.createElement('style');
  el.id = 'table-styles';
  el.textContent = ALL_TABLE_STYLES.map(tableStyleCss).join('\n');
  doc.head.appendChild(el);
}

/** A small picture of a style for the gallery: a real table in it. */
export function styleSample(id, look = null, rows = 5, cols = 4) {
  const s = tableStyle(id);
  const cells = Array.from({ length: rows }, () => `<tr>${'<td><i></i></td>'.repeat(cols)}</tr>`).join('');
  return `<table class="tbl-sample" data-style="${id}" data-borders="${s?.borders ?? 'grid'}"${look === null ? '' : ` data-look="${look}"`}><tbody>${cells}</tbody></table>`;
}
