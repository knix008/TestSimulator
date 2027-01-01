// The decorative text dialog and the one for effects on ordinary text. Both are used by every
// editor: openWordArt({ art }) → the new art (ui/wordart.js draws it) or null; openTextEffects({ effect,
// sample }) → the effect's text ("outline:#c00000:0.75;…", '' none) or null. In the browser a dialog in the
// page, on the desktop a window of its own.
import { openDialog } from './dialog.js';
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { useWindows, runInWindow } from './winbridge.js';
import { WARPS, ART_PRESETS, artFromPreset, normalizeArt, wordArtCanvas, parseEffect, effectText, textEffectCss } from './wordart.js';

const FONTS = ['', 'Malgun Gothic', 'Batang', 'Gulim', 'Gungsuh', 'Arial', 'Arial Black', 'Georgia', 'Impact', 'Segoe UI', 'Times New Roman', 'Trebuchet MS', 'Verdana', 'Comic Sans MS'];
const row = (glyph, label, control) => `<div class="row"><span class="row-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span><span class="row-control">${control}</span></div>`;
const select = (id, value, options, title) => `<select data-art="${id}" aria-label="${escapeHtml(title)}">${options.map(([v, label]) => `<option value="${escapeHtml(v)}" ${String(v) === String(value) ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select>`;
const number = (id, value, min, max, step, title) => `<input type="number" data-art="${id}" value="${value}" min="${min}" max="${max}" step="${step}" aria-label="${escapeHtml(title)}">`;
const color = (id, value, title) => `<input type="color" data-art="${id}" value="${value}" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}">`;
const toggle = (id, on) => `<label class="switch-wrap"><input type="checkbox" data-art="${id}" ${on ? 'checked' : ''}/><span class="switch"></span></label>`;
const round = (v) => Math.round(v * 100) / 100;

/** Draws `art` as large as it fits into a canvas element's box. */
function paint(canvas, art, pad = 8) {
  const ratio = globalThis.devicePixelRatio || 1;
  const w = canvas.clientWidth || Number(canvas.getAttribute('width'));
  const h = canvas.clientHeight || Number(canvas.getAttribute('height'));
  canvas.width = Math.round(w * ratio);
  canvas.height = Math.round(h * ratio);
  const g = canvas.getContext('2d');
  const made = wordArtCanvas(art, 2 * ratio);
  const k = Math.min((canvas.width - pad * 2 * ratio) / made.canvas.width, (canvas.height - pad * 2 * ratio) / made.canvas.height, 1);
  g.imageSmoothingQuality = 'high';
  g.drawImage(made.canvas, (canvas.width - made.canvas.width * k) / 2, (canvas.height - made.canvas.height * k) / 2, made.canvas.width * k, made.canvas.height * k);
}

export const WORDART_SIZE = { width: 860, height: 640 };

/** The decorative text dialog: { art, fonts } → the art, or null. */
export async function openWordArt(params = {}) {
  const result = useWindows() ? await runInWindow('wordart', params, { title: t('wordart.title'), ...WORDART_SIZE, fixed: true }) : await renderWordArt(params);
  return result && typeof result === 'object' ? normalizeArt(result) : null;
}

export async function renderWordArt({ art: given = null, fonts = [] } = {}) {
  let art = normalizeArt(given ?? { text: t('wordart.sample'), ...artFromPreset('ocean') });
  const list = [...new Set([art.font, ...FONTS, ...fonts])];
  const effectRow = (kind, glyph, parts) => row(glyph, t(`wordart.${kind}`), `${toggle(`${kind}.on`, Boolean(art[kind]))}<span class="art-parts" data-parts="${kind}" ${art[kind] ? '' : 'inert'}>${parts}</span>`);
  const fields = () => {
    const o = art.outline ?? { color: '#000000', width: 1 };
    const s = art.shadow ?? { color: '#000000', opacity: 0.4, dx: 2, dy: 2, blur: 3 };
    const g = art.glow ?? { color: '#ffc000', radius: 6, opacity: 0.7 };
    const r = art.reflection ?? { opacity: 0.4, size: 0.5, gap: 1 };
    return `<div class="form-rows art-rows">
      ${row('wordArt', t('wordart.text'), `<textarea data-art="text" rows="2" spellcheck="false" autofocus>${escapeHtml(art.text)}</textarea>`)}
      ${row('font', t('wordart.font'), `${select('font', art.font, list.map((f) => [f, f || t('wordart.fontDefault')]), t('wordart.font'))}${number('size', art.size, 6, 300, 1, t('wordart.size'))}`)}
      ${row('textStyle', t('wordart.style'), `<button type="button" class="small-button ${art.bold ? 'on' : ''}" data-art-toggle="bold" aria-pressed="${art.bold}" title="${escapeHtml(t('cmd.bold'))}">${icon('bold')}</button><button type="button" class="small-button ${art.italic ? 'on' : ''}" data-art-toggle="italic" aria-pressed="${art.italic}" title="${escapeHtml(t('cmd.italic'))}">${icon('italic')}</button>${select('align', art.align, ['left', 'center', 'right'].map((a) => [a, t(`wordart.align.${a}`)]), t('wordart.align'))}${number('spacing', art.spacing, -20, 100, 0.5, t('wordart.spacing'))}`)}
      ${row('fillColor', t('wordart.fill'), `${select('fill.kind', art.fill.kind, ['solid', 'gradient', 'none'].map((k) => [k, t(`wordart.fill.${k}`)]), t('wordart.fill'))}${color('fill.color', art.fill.color, t('wordart.color'))}${color('fill.color2', art.fill.color2, t('wordart.color2'))}${number('fill.angle', art.fill.angle, 0, 360, 15, t('wordart.angle'))}`)}
      ${effectRow('outline', 'artOutline', `${color('outline.color', o.color, t('wordart.color'))}${number('outline.width', o.width, 0.1, 20, 0.25, t('wordart.width'))}`)}
      ${effectRow('shadow', 'artShadow', `${color('shadow.color', s.color, t('wordart.color'))}${number('shadow.dx', s.dx, -60, 60, 0.5, t('wordart.dx'))}${number('shadow.dy', s.dy, -60, 60, 0.5, t('wordart.dy'))}${number('shadow.blur', s.blur, 0, 60, 0.5, t('wordart.blur'))}`)}
      ${effectRow('glow', 'artGlow', `${color('glow.color', g.color, t('wordart.color'))}${number('glow.radius', g.radius, 0, 60, 1, t('wordart.radius'))}`)}
      ${effectRow('reflection', 'artReflection', `${number('reflection.size', Math.round(r.size * 100), 5, 100, 5, t('wordart.reflectionSize'))}${number('reflection.opacity', Math.round(r.opacity * 100), 0, 100, 5, t('wordart.opacity'))}`)}
      ${row('artWarp', t('wordart.bend'), `<input type="range" data-art="bend" min="5" max="100" value="${Math.round(art.bend * 100)}" aria-label="${escapeHtml(t('wordart.bend'))}"><output>${Math.round(art.bend * 100)}%</output>`)}
    </div>`;
  };
  const tiles = () => `<h4>${icon('palette')}<span>${escapeHtml(t('wordart.presets'))}</span></h4>
    <div class="art-tiles">${ART_PRESETS.map(([id]) => `<button type="button" class="art-tile" data-preset="${id}" title="${escapeHtml(t(`wordart.preset.${id}`))}" aria-label="${escapeHtml(t(`wordart.preset.${id}`))}"><canvas width="80" height="38"></canvas></button>`).join('')}</div>
    <h4>${icon('artWarp')}<span>${escapeHtml(t('wordart.warp'))}</span></h4>
    <div class="art-tiles art-warps">${WARPS.map(({ id }) => `<button type="button" class="art-tile ${art.warp === id ? 'on' : ''}" data-warp="${id}" title="${escapeHtml(t(`wordart.warp.${id}`))}" aria-label="${escapeHtml(t(`wordart.warp.${id}`))}" aria-pressed="${art.warp === id}"><canvas width="80" height="38"></canvas></button>`).join('')}</div>`;
  const result = await openDialog({
    id: 'wordart', title: t('wordart.title'), icon: 'wordArt', width: WORDART_SIZE.width, height: WORDART_SIZE.height, className: 'wordart-dialog',
    body: `<div class="art-layout"><section class="art-side">${tiles()}</section><section class="art-main"><div class="art-preview"><canvas></canvas></div><div class="art-form">${fields()}</div></section></div>`,
    buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('wordart.insert'), icon: 'check', primary: true }],
    onMount: (box) => {
      const preview = box.querySelector('.art-preview canvas');
      const draw = () => paint(preview, art, 12);
      const drawTiles = () => {
        for (const b of box.querySelectorAll('[data-preset]')) paint(b.firstChild, { ...artFromPreset(b.dataset.preset), text: t('wordart.tile'), size: 30, reflection: null }, 3);
        for (const b of box.querySelectorAll('[data-warp]')) paint(b.firstChild, { text: 'ABCDE', size: 20, font: 'Arial', fill: { kind: 'solid', color: '#4472c4' }, warp: b.dataset.warp }, 3);
      };
      const refresh = () => { box.querySelector('.art-form').innerHTML = fields(); draw(); };
      requestAnimationFrame(() => { draw(); drawTiles(); });
      box.addEventListener('input', (event) => {
        const el = event.target;
        const key = el.dataset?.art;
        if (!key) return;
        const value = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) : el.value;
        const [part, name] = key.split('.');
        if (name === 'on') {
          const usual = { outline: { color: '#000000', width: 1 }, shadow: {}, glow: {}, reflection: {} }[part];
          art = normalizeArt({ ...art, [part]: value ? usual : null });
          box.querySelector(`[data-parts="${part}"]`).inert = !value;
        } else if (part === 'reflection') art = normalizeArt({ ...art, reflection: { ...art.reflection, [name]: value / 100 } });
        else if (name) art = normalizeArt({ ...art, [part]: { ...art[part], [name]: value } });
        else if (key === 'bend') { art = normalizeArt({ ...art, bend: value / 100 }); el.nextElementSibling.textContent = `${el.value}%`; }
        else art = normalizeArt({ ...art, [key]: value });
        draw();
      });
      box.addEventListener('click', (event) => {
        const preset = event.target.closest('[data-preset]');
        if (preset) { art = normalizeArt({ ...art, ...artFromPreset(preset.dataset.preset) }); refresh(); }
        const warp = event.target.closest('[data-warp]');
        if (warp) {
          art = normalizeArt({ ...art, warp: warp.dataset.warp });
          for (const b of box.querySelectorAll('[data-warp]')) { b.classList.toggle('on', b === warp); b.setAttribute('aria-pressed', String(b === warp)); }
          draw();
        }
        const flip = event.target.closest('[data-art-toggle]');
        if (flip) { const id = flip.dataset.artToggle; art = normalizeArt({ ...art, [id]: !art[id] }); flip.classList.toggle('on', art[id]); flip.setAttribute('aria-pressed', String(art[id])); draw(); }
      });
    },
    onButton: (id) => id !== 'ok' || Boolean(art.text.trim()),
  });
  return result === 'ok' ? art : null;
}

// ───────────────────────── effects on ordinary text

const EFFECT_PRESETS = ['', 'outline:#2f5496:0.5', 'outline:#c00000:0.75', 'shadow:#808080:1.5:1.5:1.5', 'shadow:#000000:1:1:0', 'shadow:#2f5496:0:1.5:3', 'glow:#ffc000:4', 'glow:#00b0f0:6', 'glow:#ff6699:5', 'outline:#ffffff:0.5;shadow:#000000:1:1:2'];
const styleText = (effect) => Object.entries(textEffectCss(effect)).filter(([, v]) => v).map(([k, v]) => `${k}:${v}`).join(';');

/** The text effects dialog: { effect, sample } → the effect's text ('' none), or null when cancelled. */
export async function openTextEffects(params = {}) {
  const result = useWindows() ? await runInWindow('texteffects', params, { title: t('texteffect.title'), width: 560, height: 420 }) : await renderTextEffects(params);
  return result && typeof result === 'object' && typeof result.effect === 'string' ? result.effect : null;
}

export async function renderTextEffects({ effect = '', sample = '' } = {}) {
  let fx = parseEffect(effect);
  const usual = { outline: { color: '#2f5496', width: 0.5 }, shadow: { color: '#808080', dx: 1.5, dy: 1.5, blur: 1.5 }, glow: { color: '#ffc000', radius: 4 } };
  const rows = () => {
    const part = (kind, glyph, parts) => row(glyph, t(`wordart.${kind}`), `${toggle(`${kind}.on`, Boolean(fx[kind]))}<span class="art-parts" data-parts="${kind}" ${fx[kind] ? '' : 'inert'}>${parts}</span>`);
    const v = { outline: { ...usual.outline, ...fx.outline }, shadow: { ...usual.shadow, ...fx.shadow }, glow: { ...usual.glow, ...fx.glow } };
    return `${part('outline', 'artOutline', `${color('outline.color', v.outline.color, t('wordart.color'))}${number('outline.width', v.outline.width, 0.1, 20, 0.25, t('wordart.width'))}`)}
      ${part('shadow', 'artShadow', `${color('shadow.color', v.shadow.color, t('wordart.color'))}${number('shadow.dx', v.shadow.dx, -20, 20, 0.5, t('wordart.dx'))}${number('shadow.dy', v.shadow.dy, -20, 20, 0.5, t('wordart.dy'))}${number('shadow.blur', v.shadow.blur, 0, 20, 0.5, t('wordart.blur'))}`)}
      ${part('glow', 'artGlow', `${color('glow.color', v.glow.color, t('wordart.color'))}${number('glow.radius', v.glow.radius, 0.5, 40, 0.5, t('wordart.radius'))}`)}`;
  };
  const text = sample.trim().slice(0, 40) || t('texteffect.sample');
  const result = await openDialog({
    id: 'texteffects', title: t('texteffect.title'), icon: 'textEffects', width: 560, className: 'wordart-dialog',
    body: `<div class="fx-tiles">${EFFECT_PRESETS.map((p, i) => `<button type="button" class="art-tile" data-effect="${p}" title="${escapeHtml(p ? `${t('texteffect.preset')} ${i}` : t('texteffect.none'))}"><span style="${styleText(p)}">${escapeHtml(t('wordart.tile'))}</span></button>`).join('')}</div>
      <div class="fx-preview"><span>${escapeHtml(text)}</span></div><div class="form-rows">${rows()}</div>`,
    buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
    onMount: (box) => {
      const show = () => { box.querySelector('.fx-preview span').style.cssText = styleText(effectText(fx)); };
      show();
      box.addEventListener('input', (event) => {
        const el = event.target;
        if (!el.dataset?.art) return;
        const [kind, name] = el.dataset.art.split('.');
        if (name === 'on') { if (el.checked) fx[kind] = { ...usual[kind] }; else delete fx[kind]; box.querySelector(`[data-parts="${kind}"]`).inert = !el.checked; } else fx[kind] = { ...usual[kind], ...fx[kind], [name]: el.type === 'number' ? round(Number(el.value) || 0) : el.value };
        show();
      });
      box.addEventListener('click', (event) => {
        const tile = event.target.closest('[data-effect]');
        if (!tile) return;
        fx = parseEffect(tile.dataset.effect);
        box.querySelector('.form-rows').innerHTML = rows();
        show();
      });
    },
  });
  return result === 'ok' ? { effect: effectText(fx) } : null;
}
