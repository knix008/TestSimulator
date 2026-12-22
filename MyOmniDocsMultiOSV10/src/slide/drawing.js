// Drawing commands the presentation and the spreadsheet share (slideui.js adds them; the spreadsheet takes
// them from there, see sheet/shapes.js): connectors, writing by hand, decorative text and letter effects,
// picture tools (crop, cut to a shape, light, transparency), alternative text, copying animations, and the
// captions and the trimming of clips. A dialog command run with `{ values }` takes them instead of asking.
import { cropPicture } from './crop.js';
import { inkPart } from './inkcommands.js';
import { parseCues, writeVtt, toVtt, clock } from './vtt.js';
import { wordArtPng, normalizeArt } from '../ui/wordart.js';
import { openWordArt, openTextEffects } from '../ui/wordartwindow.js';
import { section, row, num, text, actions, buttons } from '../office/panel.js';
import { bodyDialog, formRow, formRows, fontNames } from '../office/common.js';
import { showMenu } from '../ui/menu.js';
import { confirmDialog } from '../ui/dialog.js';
import { inkData } from '../ui/ink.js';
import { newId } from './slideeditor.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { plainText } from './render.js';
import { t, getLanguage } from '../i18n.js';

const given = (arg) => (arg && typeof arg === 'object' && !(arg instanceof Element) && arg.values ? arg.values : null);
const clone = (v) => JSON.parse(JSON.stringify(v));
const CONNECTORS = [['straight', '', 'slLine'], ['elbow', 'bentConnector3', 'drElbow'], ['curved', 'curvedConnector3', 'drCurved']];
const ENDS = [['none', ''], ['end', 'end'], ['start', 'start'], ['both', 'both']];
/** What an element can wear: text in shapes, text boxes and table cells. */
const hasText = (el) => Boolean(el?.text || el?.type === 'table' || ['shape', 'text'].includes(el?.type));
const bytesText = (base64) => new TextDecoder('utf-8').decode(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));

export function drawingPart(app, { ed, has, hasSel, C, shapeMenu }) {
  const sel = () => ed()?.selected?.[0];
  const is = (type) => () => hasSel() && sel()?.type === type;

  // ───────────────────────── connectors, ink

  function connectorMenu(anchor) {
    showMenu(CONNECTORS.flatMap(([id, shape, glyph], i) => [...(i ? ['sep'] : []), ...ENDS.map(([ends, arrow]) => ({ label: `${t(`draw.connector.${id}`)} – ${t(`draw.ends.${ends}`)}`, icon: ends === 'none' ? glyph : ends === 'end' ? 'slArrow' : ends === 'start' ? 'arrowStart' : 'drArrowBoth', run: () => useConnector(id, ends) }))]), anchor);
  }
  function useConnector(kind, ends = 'none') {
    const shape = CONNECTORS.find(([id]) => id === kind)?.[1] ?? '';
    const arrow = ENDS.find(([id]) => id === ends)?.[1] ?? '';
    ed().setTool({ type: 'line', ...(shape ? { shape } : {}), ...(arrow ? { arrow } : {}) });
  }

  // ───────────────────────── decorative text, letter effects

  async function wordArt(arg, target = is('wordart')() ? sel() : null) {
    const e = ed();
    const v = given(arg);
    const art = v ? normalizeArt({ ...(target?.art ?? {}), ...v }) : await openWordArt({ art: target?.art ?? null, fonts: fontNames(app) });
    if (!art) return;
    const { width, height } = wordArtPng(art, 1);
    if (!target) { e.insert({ type: 'wordart', w: width, h: height, art, name: art.text.split('\n')[0].slice(0, 40) }, { label: 'wordArt' }); return; }
    // A drawing that was stretched stays stretched as much.
    const was = wordArtPng(target.art, 1);
    const [kx, ky] = [target.w / was.width, target.h / was.height];
    e.change('wordArt', () => {
      const el = e.find(target.id);
      if (!el) return;
      const [cx, cy] = [el.x + el.w / 2, el.y + el.h / 2];
      Object.assign(el, { art, w: width * kx, h: height * ky });
      el.x = cx - el.w / 2; el.y = cy - el.h / 2;
    });
  }
  async function textEffects(arg) {
    const e = ed();
    const v = given(arg);
    const state = e.textState();
    const range = e.editing ? getSelection()?.rangeCount && getSelection().getRangeAt(0).cloneRange() : null;
    const effect = v ? v.effect : await openTextEffects({ effect: state.effect ?? '', sample: e.editing ? String(getSelection()) : plainText(sel()?.text).split('\n')[0] });
    if (effect === null || effect === undefined) return;
    if (e.editing && range) { e.editing.box.focus(); const s = getSelection(); s.removeAllRanges(); s.addRange(range); }
    e.formatText('effect', effect || null);
  }

  // ───────────────────────── pictures

  function cutMenu(anchor) {
    shapeMenu(anchor, (shape) => setCut(shape));
  }
  const setCut = (shape) => ed().updateSelected('cutShape', (el) => { if (el.type !== 'image') return; if (!shape || shape === 'rect') delete el.shape; else el.shape = shape; });
  const setLook = (patch) => ed().updateSelected('pictureLook', (el) => {
    if (el.type !== 'image') return;
    for (const [k, v] of Object.entries(patch)) { if (v === null || v === (k === 'opacity' ? 1 : 0)) delete el[k]; else el[k] = v; }
  });
  function lookMenu(anchor) {
    const el = sel();
    const percent = (v) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}%`;
    const part = (key, label, glyph, list, usual) => ({ label: t(label), icon: glyph, items: list.map((v) => ({ label: key === 'opacity' ? percent(1 - v).replace('+', '') : percent(v), icon: glyph, checked: Math.abs((el?.[key] ?? usual) - v) < 0.005 ? true : undefined, run: () => setLook({ [key]: v }) })) });
    showMenu([
      part('bright', 'draw.bright', 'drBright', [0.4, 0.2, 0, -0.2, -0.4], 0),
      part('contrast', 'draw.contrast', 'drContrast', [0.4, 0.2, 0, -0.2, -0.4], 0),
      part('opacity', 'slide.transparency', 'opacity', [1, 0.85, 0.7, 0.5, 0.3], 1),
      'sep', { label: t('draw.lookReset'), icon: 'refresh', run: () => setLook({ bright: 0, contrast: 0, opacity: 1 }) },
    ], anchor);
  }
  async function altText(arg) {
    const el = sel();
    const v = given(arg) ?? await bodyDialog({
      title: t('draw.altText'), glyph: 'drAltText', width: 500,
      body: `<p class="dialog-note">${escapeHtml(t('draw.altHint'))}</p><textarea class="alt-text" data-d="alt" rows="4" spellcheck="${app.spellcheck?.() ? 'true' : 'false'}" autofocus>${escapeHtml(el?.alt ?? '')}</textarea>`,
      read: (box) => ({ alt: box.querySelector('[data-d="alt"]').value.trim() }),
    });
    if (v) ed().updateSelected('alt', (x) => { if (v.alt) x.alt = v.alt; else delete x.alt; });
  }

  // ───────────────────────── animations

  function animationPainter() {
    const e = ed();
    if (e.animPainter) { e.setAnimPainter(null); return; }
    const from = sel();
    if (!from?.anim?.length) { app.notify('info', t('draw.painterNone')); return; }
    e.setAnimPainter(clone(from.anim));
    app.notify('info', t('draw.painterOn'));
  }

  // ───────────────────────── clips

  const tracksOf = (el) => el?.media?.captions ?? [];
  async function captions(arg, target = sel()) {
    if (target?.type !== 'media') return;
    let tracks = clone(tracksOf(target));
    const v = given(arg);
    if (v) tracks = (v.captions ?? []).map((c) => ({ label: c.label ?? '', lang: c.lang ?? '', vtt: toVtt(c.vtt) }));
    else {
      if (!tracks.length) tracks.push({ label: '', lang: getLanguage(), vtt: writeVtt([]) });
      let at = 0;
      const list = () => tracks.map((c, i) => `<option value="${i}" ${i === at ? 'selected' : ''}>${escapeHtml(c.label || c.lang || `${t('draw.captions')} ${i + 1}`)}</option>`).join('');
      const tool = (id, glyph, label) => `<button type="button" class="button" data-cap="${id}" title="${escapeHtml(label)}">${icon(glyph)}<span>${escapeHtml(label)}</span></button>`;
      const result = await bodyDialog({
        title: t('draw.captions'), glyph: 'drCaptions', width: 640,
        body: `${formRows([
          formRow('drCaptions', t('draw.captionTrack'), `<select data-cap="track">${list()}</select>`),
          formRow('tag', t('draw.captionLabel'), '<input type="text" data-cap="label" placeholder="English"/>'),
          formRow('globe', t('draw.captionLang'), '<input type="text" data-cap="lang" placeholder="en" maxlength="12"/>'),
        ])}<div class="cap-tools">${tool('add', 'plus', t('draw.captionAdd'))}${tool('file', 'folderOpen', t('draw.captionFile'))}${tool('remove', 'trash', t('draw.captionRemove'))}</div>
          <textarea class="cap-text" data-cap="vtt" rows="11" spellcheck="false"></textarea><div class="insp-note muted" data-cap="count"></div>`,
        onMount: (box) => {
          const q = (k) => box.querySelector(`[data-cap="${k}"]`);
          const tell = () => { const n = parseCues(q('vtt').value).length; q('count').textContent = t('draw.captionCount', { n }); };
          const load = () => {
            const c = tracks[at];
            q('track').innerHTML = list();
            q('label').value = c?.label ?? ''; q('lang').value = c?.lang ?? ''; q('vtt').value = c?.vtt ?? '';
            for (const k of ['label', 'lang', 'vtt', 'remove', 'track']) q(k).disabled = !c;
            tell();
          };
          const store = () => { if (tracks[at]) Object.assign(tracks[at], { label: q('label').value.trim(), lang: q('lang').value.trim(), vtt: q('vtt').value }); };
          box.addEventListener('input', (event) => { if (event.target.dataset.cap !== 'track') { store(); tell(); } });
          box.addEventListener('change', (event) => { if (event.target.dataset.cap === 'track') { at = Number(event.target.value); load(); } else if (event.target.dataset.cap === 'label') q('track').innerHTML = list(); });
          box.addEventListener('click', async (event) => {
            const b = event.target.closest('button[data-cap]');
            if (!b) return;
            const sample = `WEBVTT\n\n${clock(0)} --> ${clock(3)}\n`;
            if (b.dataset.cap === 'add') { tracks.push({ label: '', lang: getLanguage(), vtt: sample }); at = tracks.length - 1; load(); }
            if (b.dataset.cap === 'remove') { tracks.splice(at, 1); at = Math.max(0, at - 1); load(); }
            if (b.dataset.cap === 'file') {
              const file = await app.chooseFile(['vtt', 'srt']);
              if (!file?.data) return;
              if (!tracks[at]) { tracks.push({ label: '', lang: '' }); at = tracks.length - 1; }
              const name = String(file.name).replace(/\.[^.]*$/, '');
              Object.assign(tracks[at], { vtt: toVtt(bytesText(file.data)), label: tracks[at].label || name });
              load();
            }
          });
          if (parseCues(tracks[0].vtt).length === 0) tracks[0].vtt = `WEBVTT\n\n${clock(0)} --> ${clock(3)}\n`;
          load();
        },
        read: () => ({ ok: true }),
      });
      if (!result) return;
    }
    tracks = tracks.map((c) => ({ ...c, vtt: toVtt(c.vtt) })).filter((c) => parseCues(c.vtt).some((x) => x.text.trim()));
    ed().updateSelected('captions', (x) => { if (x.media) { if (tracks.length) x.media.captions = tracks; else delete x.media.captions; } });
    app.renderPanels('right');
  }

  async function trimClip(arg, target = sel()) {
    if (target?.type !== 'media') return;
    const m = target.media ?? {};
    const tag = m.kind === 'audio' ? 'audio' : 'video';
    const v = given(arg) ?? await bodyDialog({
      title: t('draw.trim'), glyph: 'drTrim', width: 620,
      body: `<div class="trim-view"><${tag} class="trim-clip ${tag}" controls preload="auto"></${tag}></div>
        <div class="trim-bar"><span class="trim-part"></span><input type="range" data-no-stepper data-trim="from" min="0" max="1" step="0.01" aria-label="${escapeHtml(t('draw.trimStart'))}"/><input type="range" data-no-stepper data-trim="to" min="0" max="1" step="0.01" aria-label="${escapeHtml(t('draw.trimEnd'))}"/></div>
        ${formRows([
    formRow('drTrim', t('draw.trimStart'), `<input type="number" data-trim="start" min="0" step="0.1" data-unit="s"/><button type="button" class="button" data-trim="startHere">${icon('drHere')}<span>${escapeHtml(t('draw.trimHere'))}</span></button>`),
    formRow('drTrim', t('draw.trimEnd'), `<input type="number" data-trim="end" min="0" step="0.1" data-unit="s"/><button type="button" class="button" data-trim="endHere">${icon('drHere')}<span>${escapeHtml(t('draw.trimHere'))}</span></button>`),
  ])}<div class="insp-note muted" data-trim="length"></div>`,
      onMount: (box) => {
        const q = (k) => box.querySelector(`[data-trim="${k}"]`);
        const clip = box.querySelector('.trim-clip');
        let length = m.duration || 0;
        let [from, to] = [m.trimStart ?? 0, m.trimEnd || length];
        const show = () => {
          const whole = length || Math.max(to, 1);
          for (const k of ['from', 'to']) q(k).max = String(whole);
          q('from').value = String(from); q('to').value = String(to);
          q('start').value = from.toFixed(2); q('end').value = to.toFixed(2);
          Object.assign(box.querySelector('.trim-part').style, { left: `${(from / whole) * 100}%`, width: `${((to - from) / whole) * 100}%` });
          q('length').textContent = t('draw.trimLength', { part: (to - from).toFixed(1), whole: whole.toFixed(1) });
        };
        const set = (a, b, seek) => { const whole = length || 1e6; from = Math.min(Math.max(0, a), whole - 0.1); to = Math.max(from + 0.1, Math.min(whole, b)); if (clip.readyState > 0 && seek !== undefined) clip.currentTime = seek ? to : from; show(); };
        clip.addEventListener('loadedmetadata', () => { if (Number.isFinite(clip.duration)) { length = clip.duration; if (!m.trimEnd || to > length) to = length; } show(); });
        clip.addEventListener('timeupdate', () => { if (!clip.paused && clip.currentTime >= to) clip.pause(); });
        clip.addEventListener('play', () => { if (clip.currentTime < from || clip.currentTime >= to - 0.05) clip.currentTime = from; });
        clip.src = target.src ?? '';
        box.addEventListener('input', (event) => {
          const n = Number(event.target.value);
          if (event.target.dataset.trim === 'from') set(Math.min(n, to - 0.1), to, 0);
          if (event.target.dataset.trim === 'to') set(from, Math.max(n, from + 0.1), 1);
        });
        box.addEventListener('change', (event) => { const n = Number(event.target.value); if (event.target.dataset.trim === 'start') set(n, to, 0); if (event.target.dataset.trim === 'end') set(from, n, 1); });
        box.addEventListener('click', (event) => { const k = event.target.closest('button[data-trim]')?.dataset.trim; if (k === 'startHere') set(clip.currentTime, to); if (k === 'endHere') set(from, clip.currentTime); });
        box.trimmed = () => ({ start: from, end: length && to >= length - 0.02 ? 0 : to, duration: length });
        show();
      },
      read: (box) => box.trimmed(),
    });
    if (!v) return;
    const r = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
    ed().updateSelected('trim', (x) => {
      if (!x.media) return;
      for (const [k, n] of [['trimStart', r(v.start)], ['trimEnd', r(v.end)], ['duration', r(v.duration) || x.media.duration || 0]]) { if (n > 0) x.media[k] = n; else delete x.media[k]; }
    });
    app.renderPanels('right');
  }

  // ───────────────────────── ink of the show

  /** After a show: asks whether what was written stays on the slides. `inks`: slide index → strokes. */
  async function keepInk(e, inks, answer = null) {
    const n = inks?.size ?? 0;
    if (!n) return false;
    const yes = answer ?? await confirmDialog({ title: t('show.keepTitle'), message: t('show.keepAsk', { n }), yes: t('show.keep'), no: t('show.discard'), icon: 'inkMode' });
    if (yes !== 'yes') return false;
    e.change('ink', () => {
      for (const [index, strokes] of inks) {
        const data = inkData(strokes);
        if (!data.box || !e.pres.slides[index]) continue;
        const [x, y, x1, y1] = data.box;
        e.pres.slides[index].elements.push({ id: newId('k'), type: 'ink', rot: 0, x, y, w: x1 - x, h: y1 - y, ink: { box: data.box, strokes: data.strokes } });
      }
    });
    app.refresh();
    return true;
  }

  /** The handwriting chosen, or all on the page, as text. */
  async function inkToText(e) {
    const some = e.slide.elements.some((el) => el.type === 'ink');
    try {
      const n = await e.inkToText();
      app.notify(n ? 'success' : 'info', t(n ? 'ink.text.done' : some ? 'ink.text.nothing' : 'ink.text.none', { n }));
      if (n) app.refresh();
    } catch (error) { app.notify('error', String(error?.message ?? error)); }
  }

  const inks = inkPart(app, { ed, has, C });
  const commands = {
    'sl.connector': C('draw.connector', 'drConnector', (arg) => (given(arg) ? useConnector(given(arg).kind, given(arg).ends) : connectorMenu(app.anchor('sl.connector')))),
    'sl.ink': C('draw.ink', 'inkMode', () => ed().setInk(!ed().ink), { checked: () => has() && Boolean(ed().ink) }),
    'sl.inkToText': C('draw.inkText', 'inkText', () => inkToText(ed()), { enabled: () => has() && Boolean(ed().slide?.elements.some((el) => el.type === 'ink' && !el.locked)) }),
    // The Draw tools: pencil, lasso, action pen, Ink to shape, ruler, replay, Ink to math (inkcommands.js).
    ...inks.commands,
    'sl.wordArt': C('draw.wordArt', 'wordArt', (arg) => wordArt(arg)),
    'sl.textEffects': C('draw.textEffects', 'textEffects', (arg) => textEffects(arg), { enabled: () => hasSel() && ed().selected.some(hasText) }),
    'sl.cropPicture': C('draw.crop', 'drCrop', () => cropPicture(ed()), { enabled: () => is('image')() && !sel()?.locked, checked: () => has() && Boolean(ed().cropping) }),
    'sl.cutShape': C('draw.cutShape', 'drCutShape', (arg) => (given(arg) ? setCut(given(arg).shape) : cutMenu(app.anchor('sl.cutShape'))), { enabled: is('image') }),
    'sl.pictureLook': C('draw.pictureLook', 'drLook', (arg) => (given(arg) ? setLook(given(arg)) : lookMenu(app.anchor('sl.pictureLook'))), { enabled: is('image') }),
    'sl.altText': C('draw.altTextCmd', 'drAltText', (arg) => altText(arg), { enabled: hasSel }),
    'sl.animationPainter': C('draw.animationPainter', 'drAnimPainter', () => animationPainter(), { enabled: () => hasSel() || (has() && Boolean(ed().animPainter)), checked: () => has() && Boolean(ed().animPainter) }),
    'sl.captions': C('draw.captionsCmd', 'drCaptions', (arg) => captions(arg), { enabled: is('media') }),
    'sl.trimClip': C('draw.trimCmd', 'drTrim', (arg) => trimClip(arg), { enabled: is('media') }),
  };

  /** The format panel's part for a picture, decorative text, handwriting or a clip. */
  function formatSection(el) {
    if (el.type === 'image') {
      const pct = (k) => Math.round((el.crop?.[k] ?? 0) * 100);
      return section('picture', t('slide.picture'), [
        buttons([['sl.cropPicture', 'drCrop', t('draw.crop')], ['sl.cutShape', 'drCutShape', t('draw.cutShape')]]),
        row('drCrop', t('slide.cropLeft'), num('cropL', pct('l'), 0, 90, 1, '%')), row('drCrop', t('slide.cropTop'), num('cropT', pct('t'), 0, 90, 1, '%')),
        row('drCrop', t('slide.cropRight'), num('cropR', pct('r'), 0, 90, 1, '%')), row('drCrop', t('slide.cropBottom'), num('cropB', pct('b'), 0, 90, 1, '%')),
        row('drBright', t('draw.bright'), num('bright', Math.round((el.bright ?? 0) * 100), -100, 100, 5, '%')),
        row('drContrast', t('draw.contrast'), num('contrast', Math.round((el.contrast ?? 0) * 100), -100, 100, 5, '%')),
        row('opacity', t('slide.transparency'), num('opacity', Math.round((1 - (el.opacity ?? 1)) * 100), 0, 100, 5, '%')),
        actions([['replacePicture', 'picture', t('slide.replacePicture')], ['resetPicture', 'refresh', t('slide.resetPicture')]]),
      ].join(''));
    }
    if (el.type === 'wordart') return section('wordArt', t('history.wordArt'), [row('textTool', t('slide.text'), text('artText', el.art?.text ?? '')), buttons([['sl.wordArt', 'wordArt', t('draw.wordArtEdit')]])].join(''));
    if (el.type === 'ink') return section('inkMode', t('draw.ink'), [row('list', t('draw.strokes'), `<code>${el.ink?.strokes?.length ?? 0}</code>`), buttons([['sl.inkToText', 'inkText', t('draw.inkText')], ['sl.ink', 'inkMode', t('draw.inkMore')]])].join(''));
    if (el.type === 'media') {
      const m = el.media ?? {};
      return section('drCaptions', t('draw.clip'), [
        row('drTrim', t('draw.trimStart'), num('trimStart', m.trimStart ?? 0, 0, 100000, 0.1, 's')),
        row('drTrim', t('draw.trimEnd'), num('trimEnd', m.trimEnd ?? 0, 0, 100000, 0.1, 's'), t('draw.trimEndHint')),
        row('drCaptions', t('draw.captions'), `<code>${escapeHtml(tracksOf(el).map((c) => c.label || c.lang || '?').join(', ') || t('sheet.none'))}</code>`),
        buttons([['sl.trimClip', 'drTrim', t('draw.trim')], ['sl.captions', 'drCaptions', t('draw.captions')]]),
      ].join(''));
    }
    return '';
  }

  function onField(key, value, input, e) {
    const n = Number(value);
    if (key === 'bright' || key === 'contrast') { setLook({ [key]: Math.max(-1, Math.min(1, n / 100 || 0)) }); return true; }
    if (key === 'opacity') { setLook({ opacity: Math.max(0, Math.min(1, 1 - n / 100)) }); return true; }
    if (key === 'artText') { if (value.trim()) wordArt({ values: { text: value } }); return true; }
    if (key === 'alt') { e.updateSelected('alt', (x) => { if (value) x.alt = value; else delete x.alt; }, { merge: true }); return true; }
    if (key === 'trimStart' || key === 'trimEnd') { e.updateSelected('trim', (x) => { if (x.media) { if (n > 0) x.media[key] = n; else delete x.media[key]; } }); return true; }
    void input;
    return false;
  }

  /** What the right-click menu adds for an element. */
  const menuIds = (hit) => ({ image: ['sl.cropPicture', 'sl.cutShape', 'sl.pictureLook'], wordart: ['sl.wordArt'], ink: ['sl.inkToText', 'sl.ink'], media: ['sl.trimClip', 'sl.captions'] }[hit?.type] ?? (hasText(hit) ? ['sl.textEffects'] : []));
  const altRow = (el) => row('drAltText', t('draw.altText'), text('alt', el.alt ?? ''));

  return { commands, keepInk, formatSection, onField, menuIds, altRow, inkMenuIds: inks.menuIds, hooks: { editArt: (e, el) => wordArt(null, el), inkToText, ...inks.hooks } };
}
