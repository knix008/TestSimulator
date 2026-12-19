// The design of the whole presentation: own theme colours and fonts, variants, themes kept as files, and the
// size of the slides with what happens to what is on them.
import { walk } from './slideeditor.js';
import { bodyDialog, formRow, formRows, opt, fontNames } from '../office/common.js';
import { showMenu } from '../ui/menu.js';
import { formDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';
import { t } from '../i18n.js';

const given = (arg) => (arg && typeof arg === 'object' && !(arg instanceof Element) && arg.values ? arg.values : null);
const clone = (v) => JSON.parse(JSON.stringify(v));
const SLOTS = ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'];
const ACCENTS = SLOTS.slice(4, 10);
/** Slide sizes in points: [id, width, height, the same as another one]. */
const SIZES = [['16:9', 960, 540], ['4:3', 720, 540], ['16:10', 960, 600], ['letter', 720, 540, 1], ['ledger', 959.04, 719.28], ['a3', 1008, 756], ['a4', 780, 540], ['b4', 852.48, 639.36], ['b5', 564.48, 423.36], ['film', 810, 540], ['banner', 576, 72], ['square', 720, 720], ['story', 540, 960]];
const cm = (pt) => Math.round((pt / 72) * 254) / 100;
const near = (a, b) => Math.abs(a - b) < 0.6;

/** The variants of a theme: its other paper, its light and dark sides changed, its accents moved on. */
export function variantsOf(theme) {
  const c = theme.colors;
  const turned = (n) => Object.fromEntries(ACCENTS.map((a, i) => [a, c[ACCENTS[(i + n) % 6]]]));
  const paper = (color, scheme) => ({ type: 'solid', color, scheme });
  const make = (key, over) => ({ ...clone(theme), id: `${String(theme.id).split('~')[0]}~${key}`, ...over });
  return [
    ['light', make('light', { dark: false, background: paper(c.lt1, 'bg1') })],
    ['tint', make('tint', { dark: false, background: paper(c.lt2, 'bg2'), colors: { ...c, ...turned(1) } })],
    ['dark', make('dark', { dark: true, background: paper(c.dk1, 'bg1') })],
    ['deep', make('deep', { dark: true, background: paper(c.dk2, 'bg2'), colors: { ...c, ...turned(2) } })],
  ];
}

export function designPart(app, { ed, C, themes, applyTheme }) {
  const now = () => ed().pres.theme;

  async function themeColors(arg) {
    const cur = now();
    const list = await themes();
    const v = given(arg) ?? await bodyDialog({
      title: t('slide.themeColors'), glyph: 'slThemeColors', width: 520,
      body: `${formRows([formRow('palette', t('slide.themeSet'), `<select data-th="set">${[['', t('slide.themeOwn')], ...list.map((x) => [x.id, x.name])].map(([k, l]) => opt(k, l, '')).join('')}</select>`)])}<div class="theme-slots">${SLOTS.map((s) => `<label class="theme-slot"><input type="color" data-th="${s}" value="${escapeHtml(cur.colors[s] ?? '#000000')}"/><span>${escapeHtml(t(`slide.slot.${s}`))}</span></label>`).join('')}</div>`,
      onMount: (box) => box.querySelector('[data-th="set"]').addEventListener('change', (event) => { const th = list.find((x) => x.id === event.target.value); if (th) for (const s of SLOTS) box.querySelector(`[data-th="${s}"]`).value = th.colors[s]; }),
      read: (box) => Object.fromEntries(SLOTS.map((s) => [s, box.querySelector(`[data-th="${s}"]`).value])),
    });
    if (!v) return;
    const colors = { ...cur.colors, ...Object.fromEntries(Object.entries(v).filter(([k, x]) => SLOTS.includes(k) && /^#[0-9a-f]{6}$/i.test(x))) };
    const background = clone(cur.background ?? { type: 'solid', color: colors.lt1 });
    // A background that was one of the theme's colours follows it.
    const follow = (c) => { const s = ['lt1', 'dk1', 'lt2', 'dk2', ...ACCENTS].find((k) => String(cur.colors[k]).toLowerCase() === String(c).toLowerCase()); return s ? colors[s] : c; };
    if (background.color) background.color = follow(background.color);
    for (const s of background.stops ?? []) s.color = follow(s.color);
    await applyTheme({ ...clone(cur), id: 'custom', name: t('slide.themeOwn'), colors, background });
  }

  async function themeFonts(arg) {
    const f = now().fonts ?? {};
    const names = fontNames(app);
    const list = (value) => [...new Set([value, ...names])].filter(Boolean).map((n) => [n, n]);
    const v = given(arg) ?? await formDialog({ title: t('slide.themeFonts'), icon: 'slThemeFonts', note: t('slide.themeFonts.note'), fields: [
      { id: 'majorLatin', label: t('slide.font.majorLatin'), icon: 'font', type: 'select', value: f.majorLatin, options: list(f.majorLatin) },
      { id: 'minorLatin', label: t('slide.font.minorLatin'), icon: 'font', type: 'select', value: f.minorLatin, options: list(f.minorLatin) },
      { id: 'major', label: t('slide.font.major'), icon: 'textTool', type: 'select', value: f.major, options: list(f.major) },
      { id: 'minor', label: t('slide.font.minor'), icon: 'textTool', type: 'select', value: f.minor, options: list(f.minor) },
    ] });
    if (!v) return;
    await applyTheme({ ...clone(now()), id: 'custom', name: t('slide.themeOwn'), fonts: { ...f, ...v } });
  }

  function variants(arg) {
    const all = variantsOf(now());
    const pick = given(arg)?.variant;
    if (pick) { const v = all.find(([k]) => k === pick); return v ? applyTheme(v[1]) : null; }
    const face = (th) => `<span class="menu-swatch theme" style="background:linear-gradient(90deg, ${th.background.color} 0 40%, ${th.colors.accent1} 40% 60%, ${th.colors.accent2} 60% 80%, ${th.colors.accent3} 80%)"></span>`;
    showMenu(all.map(([k, th]) => ({ label: t(`slide.variant.${k}`), flag: face(th), checked: now().id === th.id || undefined, run: () => applyTheme(th) })), app.anchor('sl.variants'));
    return null;
  }

  async function saveTheme() {
    const data = await app.core('slide.themeFile', { theme: now() });
    const name = `${(now().name || 'theme').replace(/[\\/:*?"<>|]/g, ' ').trim() || 'theme'}.thmx`;
    await app.saveBytesAs(name, data, [{ name: t('slide.themeFile'), extensions: ['thmx'] }]);
    return { name, data };
  }
  async function loadTheme(arg) {
    const file = given(arg) ?? await app.chooseFile(['thmx', 'pptx', 'potx', 'ppsx', 'pptm', 'potm', 'odp', 'otp', 'ppt', 'pot']);
    if (!file?.data) return;
    let theme;
    try { theme = await app.core('slide.readTheme', { name: file.name, data: file.data }); } catch { app.notify('error', t('slide.themeBad', { name: file.name })); return; }
    await applyTheme(theme);
    app.notify('success', t('slide.themeLoaded', { name: theme.name || file.name }));
  }

  // ───────────────────────── size

  async function size(arg) {
    const e = ed(); const { width: W, height: H } = e.pres;
    const same = SIZES.find(([, w, h, twin]) => !twin && near(w, W) && near(h, H)) ?? SIZES.find(([, w, h]) => near(h, W) && near(w, H));
    const v = given(arg) ?? await formDialog({ title: t('slide.size'), icon: 'slSize', note: t('slide.sizeNote'), fields: [
      { id: 'size', label: t('slide.size'), icon: 'slSize', type: 'select', value: same?.[0] ?? 'custom', options: [...SIZES.map(([id, w, h]) => [id, `${t(`slide.size.${id.replace(':', '_')}`)} — ${cm(w)} × ${cm(h)} cm`]), ['custom', t('slide.size.custom')]] },
      { id: 'w', label: t('insp.width'), icon: 'sizeWidth', type: 'number', value: cm(W), min: 2, max: 140, step: 0.1, unit: 'cm' },
      { id: 'h', label: t('insp.height'), icon: 'sizeHeight', type: 'number', value: cm(H), min: 2, max: 140, step: 0.1, unit: 'cm' },
      { id: 'turn', label: t('slide.orientation'), icon: 'rotateRight', type: 'select', value: H > W ? 'tall' : 'wide', options: [['wide', t('slide.wide')], ['tall', t('slide.tall')]] },
      { id: 'scale', label: t('slide.scaleContent'), icon: 'zoomIn', type: 'select', value: 'fit', options: [['fit', t('slide.scale.fit')], ['max', t('slide.scale.max')], ['none', t('slide.scale.none')]] },
    ] });
    if (!v) return;
    const preset = SIZES.find(([id]) => id === v.size);
    let w = preset ? preset[1] : (Number(v.w) / 2.54) * 72; let h = preset ? preset[2] : (Number(v.h) / 2.54) * 72;
    // "Story" and the banner have one way up only; the others turn.
    if (v.turn && preset && !['story', 'banner'].includes(preset[0]) && w !== h && (v.turn === 'tall') !== (h > w)) [w, h] = [h, w];
    if (!(w > 50 && h > 50)) return;
    const way = v.scale === true ? 'fit' : v.scale || 'none';
    e.change('slideSize', () => {
      const k = way === 'none' ? 1 : way === 'max' ? Math.max(w / W, h / H) : Math.min(w / W, h / H);
      const ox = way === 'none' ? 0 : (w - W * k) / 2; const oy = way === 'none' ? 0 : (h - H * k) / 2;
      const fit = (list) => walk(list, (el) => {
        el.x = el.x * k + ox; el.y = el.y * k + oy; el.w *= k; el.h *= k;
        if (k === 1) return;
        for (const body of [el.text, ...(el.table?.rows ?? []).flat().map((c) => c.text)]) for (const p of body?.paragraphs ?? []) for (const r of p.runs ?? []) if (r.size) r.size = Math.max(1, Math.round(r.size * k * 2) / 2);
        if (el.table) { el.table.colWidths = el.table.colWidths?.map((x) => x * k); el.table.rowHeights = el.table.rowHeights?.map((x) => x * k); }
      });
      for (const slide of e.pres.slides) fit(slide.elements);
      for (const own of [e.pres.master, ...(e.pres.masters ?? []), ...(e.pres.layouts ?? [])]) if (own?.elements) fit(own.elements);
      for (const g of e.pres.guides ?? []) g.pos = g.pos * k + (g.dir === 'h' ? oy : ox);
      e.pres.width = w; e.pres.height = h;
    }, { render: false });
    e.layout();
    app.refresh();
  }

  return { commands: {
    'sl.size': C('slide.size', 'slSize', (arg) => size(arg)),
    'sl.variants': C('slide.variants', 'slVariants', (arg) => variants(arg)),
    'sl.themeColors': C('slide.themeColors', 'slThemeColors', (arg) => themeColors(arg)),
    'sl.themeFonts': C('slide.themeFonts', 'slThemeFonts', (arg) => themeFonts(arg)),
    'sl.saveTheme': C('slide.saveTheme', 'slThemeSave', () => saveTheme()),
    'sl.loadTheme': C('slide.loadTheme', 'slThemeLoad', (arg) => loadTheme(arg)),
  } };
}
