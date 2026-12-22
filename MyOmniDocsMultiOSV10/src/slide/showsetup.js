// Starting the slide show and what it needs before: the set-up, custom shows, rehearsed timings, recorded
// narration (and camera), and taking timings and narration away again.
// A dialog command run with `{ values }` (the checks, macros) takes them instead of asking.
import { runSlideshow } from './slideshow.js';
import { prepareShapes, slideTitle } from './render.js';
import { clipLength } from './sounds.js';
import { toUrl } from './picture.js';
import { objectFile, opensHere } from './insertplus.js';
import { newId } from './slideeditor.js';
import { section, row, select, toggle, actions } from '../office/panel.js';
import { bodyDialog, formRow, formRows, opt } from '../office/common.js';
import { showMenu } from '../ui/menu.js';
import { confirmDialog, formDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

const given = (arg) => (arg && typeof arg === 'object' && !(arg instanceof Element) && arg.values ? arg.values : null);
const clock = (secs) => `${Math.floor(secs / 60)}:${String(Math.round(secs) % 60).padStart(2, '0')}`;
const sw = (key, on) => `<label class="switch-wrap"><input type="checkbox" data-k="${key}" ${on ? 'checked' : ''}/><span class="switch"></span></label>`;

/** Records the microphone (and camera) while a show runs: one clip for each slide. */
export class SlideRecorder {
  constructor(stream, video) {
    this.stream = stream;
    this.video = video;
    this.clips = new Map(); // slide index → { chunks, type }
    this.now = null;
    const kinds = video ? ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm'] : ['audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
    this.type = kinds.find((k) => MediaRecorder.isTypeSupported(k)) ?? '';
  }
  slide(i) {
    this.stop();
    const rec = new MediaRecorder(this.stream, { ...(this.type ? { mimeType: this.type } : {}), audioBitsPerSecond: 96000, ...(this.video ? { videoBitsPerSecond: 1_200_000 } : {}) });
    const clip = { chunks: [], type: rec.mimeType || this.type };
    clip.ready = new Promise((resolve) => { rec.onstop = resolve; });
    rec.ondataavailable = (event) => { if (event.data?.size) clip.chunks.push(event.data); };
    rec.start();
    // Going back to a slide records it again.
    this.clips.set(i, clip);
    this.now = rec;
  }
  stop() { if (this.now && this.now.state !== 'inactive') this.now.stop(); this.now = null; }
  leave() { this.stop(); }
  again(i) { this.stop(); this.clips.delete(i); }
  pause(on) { if (!this.now) return; if (on && this.now.state === 'recording') this.now.pause(); else if (!on && this.now.state === 'paused') this.now.resume(); }
  end() { this.stop(); for (const track of this.stream.getTracks()) track.stop(); }
  /** [{ i, src, mime, seconds }] once every clip is written. */
  async results() {
    const out = [];
    for (const [i, clip] of this.clips) {
      await clip.ready;
      const mime = (clip.type || (this.video ? 'video/webm' : 'audio/webm')).split(';')[0];
      const blob = new Blob(clip.chunks, { type: mime });
      if (!blob.size) continue;
      const src = await toUrl(blob);
      out.push({ i, src, mime, seconds: await clipLength(src, this.video ? 'video' : 'audio') });
    }
    return out;
  }
}

export function showPart(app, { ed, has, C, keepInk }) {
  const shows = () => ed()?.pres.customShows ?? [];

  // A file on a slide: what this program reads opens in a tab, all else can only be saved.
  const onObject = Object.assign((el, how) => objectFile(app, el, how === 'save'), { opens: opensHere });

  /** Runs a show and puts the editor where it ended; its ink is asked about. */
  async function play(start, opts = {}) {
    const e = ed();
    if (!e) return null;
    if (e.editing) e.finishEditing();
    if (e.masterMode) e.setMasterMode(false);
    await prepareShapes(e.pres);
    let inks = null;
    const at = await runSlideshow(e.pres, start, { openLink: app.openLink, onObject, ...opts, onInk: (m) => { inks = m; } });
    if (app.activeEditor('slide') !== e) return at;
    e.go(at);
    if (inks) await keepInk(e, inks);
    return at;
  }
  const slideshow = (start) => play(start, { presenter: Boolean(ed()?.pres.show?.presenter) });

  // ───────────────────────── timings

  async function rehearse(arg) {
    const e = ed();
    let times = null;
    await play(null, { rehearse: true, onTimings: (m) => { times = m; } });
    if (!times?.size) return;
    const total = [...times.values()].reduce((a, b) => a + b, 0);
    const yes = given(arg)?.keep ?? (await confirmDialog({ title: t('slide.rehearse'), message: t('show.rehearseAsk', { time: clock(total) }), yes: t('show.keepTimings'), no: t('show.discard'), icon: 'slRehearse' }) === 'yes');
    if (yes) applyTimings(e, times);
  }
  function applyTimings(e, times) {
    e.change('timings', () => {
      for (const [i, secs] of times) { const s = e.pres.slides[i]; if (s) s.transition = { type: 'none', duration: 0.7, advanceOnClick: true, ...(s.transition ?? {}), advanceAfter: Math.max(0.5, Math.round(secs * 10) / 10) }; }
      e.pres.show = { loop: false, ...(e.pres.show ?? {}), useTimings: true };
    });
    app.notify('success', t('slide.timingsSaved', { n: times.size }));
    app.renderPanels('right');
  }

  // ───────────────────────── recording

  async function recordShow(arg) {
    const e = ed();
    const v = given(arg) ?? await formDialog({ title: t('slide.record'), icon: 'slRecord', note: t('slide.recordNote'), fields: [
      { id: 'from', label: t('slide.recordFrom'), icon: 'slPlay', type: 'select', value: 'start', options: [['start', t('slide.recordStart')], ['current', t('slide.recordCurrent')]] },
      { id: 'camera', label: t('slide.recordCamera'), icon: 'slIcCamera', type: 'checkbox', value: false },
      { id: 'timings', label: t('slide.recordTimings'), icon: 'clock', type: 'checkbox', value: true },
    ] });
    if (!v) return;
    let stream = v.stream;
    if (!stream) {
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: v.camera ? { width: 640, height: 360 } : false }); } catch { app.notify('warning', t(v.camera ? 'slide.noCamera' : 'slide.noMicrophone')); return; }
    }
    const recorder = new SlideRecorder(stream, Boolean(v.camera));
    let times = null;
    const end = recorder.end.bind(recorder);
    recorder.end = (m) => { times = m; end(); };
    await play(v.from === 'current' ? e.index : null, { recorder });
    const clips = await recorder.results();
    if (!clips.length && !times?.size) return;
    e.change('record', () => {
      for (const { i, src, mime, seconds } of clips) {
        const s = e.pres.slides[i];
        if (!s) continue;
        s.elements = s.elements.filter((x) => !x.media?.narration);
        const size = v.camera ? { w: 192, h: 108 } : { w: 40, h: 40 };
        s.elements.push({ id: newId('n'), type: 'media', name: t('slide.narration'), x: e.pres.width - size.w - 12, y: e.pres.height - size.h - 12, ...size, src, media: { kind: v.camera ? 'video' : 'audio', mime, autoplay: true, narration: true, ...(v.camera ? {} : { hide: true }), ...(seconds ? { duration: Math.round(seconds * 100) / 100 } : {}) } });
      }
      if (v.timings !== false) {
        for (const [i, secs] of times ?? []) { const s = e.pres.slides[i]; if (s) s.transition = { type: 'none', duration: 0.7, advanceOnClick: true, ...(s.transition ?? {}), advanceAfter: Math.max(0.5, Math.round(secs * 10) / 10) }; }
        e.pres.show = { loop: false, ...(e.pres.show ?? {}), useTimings: true };
      }
    });
    app.refresh();
    app.notify('success', t('slide.recorded', { n: clips.length }));
  }
  /** Takes timings or narration away, on this slide or on all. */
  function clearRecording(what, all) {
    const e = ed();
    e.change('clearRecording', () => {
      for (const s of all ? e.pres.slides : [e.slide]) {
        if (what === 'timings') { if (s.transition) delete s.transition.advanceAfter; } else s.elements = s.elements.filter((x) => !x.media?.narration);
      }
    });
    app.refresh();
  }
  const clearMenu = (anchor) => showMenu([['timings', false], ['timings', true], 'sep', ['narration', false], ['narration', true]].map((x) => (x === 'sep' ? x : { label: t(`slide.clear.${x[0]}.${x[1] ? 'all' : 'one'}`), icon: x[0] === 'timings' ? 'clock' : 'slAudio', run: () => clearRecording(...x) })), anchor);

  // ───────────────────────── set-up

  async function setupShow(arg) {
    const e = ed();
    const s = { loop: false, useTimings: true, mediaControls: true, ...(e.pres.show ?? {}) };
    const n = e.pres.slides.length;
    const which = s.custom && shows().some((c) => c.name === s.custom) ? `c:${s.custom}` : s.from || s.to ? 'range' : 'all';
    const v = given(arg) ?? await bodyDialog({
      title: t('slide.setupShow'), glyph: 'slSetupShow', width: 560,
      body: formRows([
        formRow('slPresenter', t('show.kind'), `<select data-k="kind">${[['', 'speaker'], ['window', 'window'], ['kiosk', 'kiosk']].map(([id, key]) => opt(id, t(`show.kind.${key}`), s.kind ?? '')).join('')}</select>`),
        formRow('slPlay', t('show.which'), `<select data-k="which">${opt('all', t('show.which.all'), which)}${opt('range', t('show.which.range'), which)}${shows().map((c) => opt(`c:${c.name}`, t('show.which.custom', { name: c.name }), which)).join('')}</select>`),
        formRow('pagesPanel', t('show.range'), `<span class="dialog-pair"><input type="number" data-k="from" min="1" max="${n}" value="${s.from || 1}"/><input type="number" data-k="to" min="1" max="${n}" value="${s.to || n}"/></span>`),
        formRow('refresh', t('slide.loopShow'), sw('loop', s.loop)),
        formRow('slAudio', t('show.noNarration'), sw('noNarration', s.noNarration)),
        formRow('slAnimation', t('show.noAnimation'), sw('noAnimation', s.noAnimation)),
        formRow('clock', t('slide.useTimings'), sw('useTimings', s.useTimings !== false)),
        formRow('slVideo', t('show.mediaControls'), sw('mediaControls', s.mediaControls !== false)),
        formRow('slNotes', t('show.usePresenter'), sw('presenter', s.presenter)),
        formRow('inkPen', t('show.penColor'), `<input type="color" data-k="penColor" value="${s.penColor || '#c00000'}"/>`),
        formRow('shLaser', t('show.laserColor'), `<input type="color" data-k="laserColor" value="${s.laserColor || '#ff3030'}"/>`),
      ], 220),
      onMount: (box) => {
        const q = (k) => box.querySelector(`[data-k="${k}"]`);
        const sync = () => { for (const k of ['from', 'to']) q(k).disabled = q('which').value !== 'range'; const kiosk = q('kind').value === 'kiosk'; if (kiosk) q('loop').checked = true; q('loop').disabled = kiosk; };
        box.addEventListener('change', sync);
        sync();
      },
      read: (box) => Object.fromEntries([...box.querySelectorAll('[data-k]')].map((x) => [x.dataset.k, x.type === 'checkbox' ? x.checked : x.value])),
    });
    if (!v) return;
    e.change('setupShow', () => {
      const out = { ...(e.pres.show ?? {}), loop: Boolean(v.loop ?? s.loop), useTimings: Boolean(v.useTimings ?? true) };
      for (const k of ['noNarration', 'noAnimation', 'presenter']) if (v[k] !== undefined) { if (v[k]) out[k] = true; else delete out[k]; }
      if (v.mediaControls !== undefined) out.mediaControls = Boolean(v.mediaControls);
      if (v.kind !== undefined) { if (v.kind) out.kind = v.kind; else delete out.kind; }
      if (v.penColor) out.penColor = v.penColor;
      if (v.laserColor) out.laserColor = v.laserColor;
      if (v.which !== undefined) {
        delete out.custom; delete out.from; delete out.to;
        if (v.which === 'range') { const a = Math.max(1, Math.min(n, Number(v.from) || 1)); const b = Math.max(1, Math.min(n, Number(v.to) || n)); out.from = Math.min(a, b); out.to = Math.max(a, b); } else if (String(v.which).startsWith('c:')) out.custom = String(v.which).slice(2);
      }
      e.pres.show = out;
    });
    app.renderPanels('right');
  }

  // ───────────────────────── custom shows

  async function customShows(arg) {
    const e = ed();
    const v = given(arg);
    if (v?.play) { await play(null, { custom: v.play }); return; }
    let out = v?.shows ?? null;
    let start = null;
    if (!out) {
      const list = JSON.parse(JSON.stringify(shows()));
      let at = 0;
      const fresh = () => { let n = 1; while (list.some((c) => c.name === `${t('show.customName')} ${n}`)) n += 1; return { name: `${t('show.customName')} ${n}`, slides: [] }; };
      if (!list.length) list.push(fresh());
      const titleOf = (s) => `${e.pres.slides.indexOf(s) + 1}. ${slideTitle(s) || t('slide.untitled')}`;
      const b = (act, glyph, label) => `<button type="button" class="icon-button" data-cs="${act}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${icon(glyph)}</button>`;
      const inner = () => {
        const c = list[at];
        const top = `<div class="form-rows" style="--label-col:110px">${formRow('slCustomShow', t('show.custom'), `<span class="dialog-line"><select data-cs-pick>${list.map((x, i) => opt(i, x.name, at)).join('')}</select>${b('new', 'plus', t('show.customNew'))}${b('copy', 'duplicate', t('slide.duplicate'))}${b('delete', 'trash', t('action.delete'))}</span>`)}${c ? formRow('tag', t('slide.name'), `<input type="text" data-cs-name value="${escapeHtml(c.name)}"/>`) : ''}</div>`;
        if (!c) return top;
        return `${top}<div class="pick-lists"><div class="pick-col"><label class="field-label">${escapeHtml(t('show.customFrom'))}</label><select multiple size="11" data-cs-from>${e.pres.slides.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(titleOf(s))}</option>`).join('')}</select></div><div class="pick-mid">${b('add', 'chevronRight', t('show.customAdd'))}${b('remove', 'chevronLeft', t('show.customRemove'))}${b('up', 'chevronUp', t('slide.moveEarlier'))}${b('down', 'chevronDown', t('slide.moveLater'))}</div><div class="pick-col"><label class="field-label">${escapeHtml(t('show.customIn'))}</label><select multiple size="11" data-cs-in>${c.slides.map((id, i) => { const s = e.pres.slides.find((x) => x.id === id); return s ? `<option value="${i}">${escapeHtml(titleOf(s))}</option>` : ''; }).join('')}</select></div></div>`;
      };
      out = await bodyDialog({
        title: t('slide.customShows'), glyph: 'slCustomShow', width: 660,
        body: `<div data-cs-box>${inner()}</div>`,
        extraButtons: [{ id: 'play', label: t('show.customPlay'), icon: 'slPlay' }],
        onMount: (box) => {
          const host = box.querySelector('[data-cs-box]');
          const chosen = () => [...host.querySelectorAll('[data-cs-in] option:checked')].map((o) => Number(o.value));
          const redraw = (marked = []) => { host.innerHTML = inner(); for (const i of marked) { const o = host.querySelector(`[data-cs-in] option[value="${i}"]`); if (o) o.selected = true; } };
          const add = () => { const ids = [...host.querySelectorAll('[data-cs-from] option:checked')].map((o) => o.value); list[at].slides.push(...ids); redraw(); };
          host.addEventListener('change', (event) => { if (event.target.matches('[data-cs-pick]')) { at = Number(event.target.value); redraw(); } });
          host.addEventListener('input', (event) => { if (event.target.matches('[data-cs-name]')) { list[at].name = event.target.value; host.querySelector(`[data-cs-pick] option[value="${at}"]`).textContent = event.target.value; } });
          host.addEventListener('dblclick', (event) => { if (event.target.closest('[data-cs-from]')) add(); });
          host.addEventListener('click', (event) => {
            const act = event.target.closest('[data-cs]')?.dataset.cs;
            if (!act) return;
            const c = list[at];
            if (act === 'new') { list.push(fresh()); at = list.length - 1; redraw(); }
            if (act === 'copy' && c) { list.push({ name: `${c.name} (2)`, slides: [...c.slides] }); at = list.length - 1; redraw(); }
            if (act === 'delete' && c) { list.splice(at, 1); at = Math.max(0, at - 1); redraw(); }
            if (act === 'add') add();
            if (act === 'remove') { const gone = new Set(chosen()); c.slides = c.slides.filter((_, i) => !gone.has(i)); redraw(); }
            if (act === 'up' || act === 'down') {
              const d = act === 'up' ? -1 : 1; const marks = chosen();
              if (!marks.length || marks.some((i) => i + d < 0 || i + d >= c.slides.length)) return;
              for (const i of d < 0 ? marks : [...marks].reverse()) [c.slides[i], c.slides[i + d]] = [c.slides[i + d], c.slides[i]];
              redraw(marks.map((i) => i + d));
            }
          });
          const overlay = box.closest('.dialog-overlay') ?? document;
          overlay.querySelector('[data-dialog-button="play"]')?.addEventListener('click', () => { start = list[at]?.name; box.keepShows?.(); });
          box.keepShows = () => { box.dataset.kept = '1'; save(list); };
        },
        read: () => list,
      });
      if (start) { await play(null, { custom: start }); return; }
      if (!out) return;
    }
    save(out);
  }
  function save(list) {
    const e = ed();
    const clean = list.filter((c) => c.name?.trim() && c.slides?.length).map((c) => ({ name: c.name.trim(), slides: c.slides }));
    e.change('customShows', () => {
      e.pres.customShows = clean;
      if (e.pres.show?.custom && !clean.some((c) => c.name === e.pres.show.custom)) delete e.pres.show.custom;
    }, { render: false });
    app.renderPanels('right');
  }

  const commands = {
    'sl.showStart': C('slide.showStart', 'slPlay', () => slideshow(null), { key: 'F5' }),
    'sl.showCurrent': C('slide.showCurrent', 'slPlayCurrent', () => slideshow(ed().index), { key: 'Shift+F5' }),
    'sl.presenterView': C('slide.presenterView', 'slPresenter', () => play(ed().index, { presenter: true }), { key: 'Alt+F5' }),
    'sl.readingView': C('slide.readingView', 'slReadingView', () => play(ed().index, { kind: 'window' })),
    'sl.rehearse': C('slide.rehearse', 'slRehearse', (arg) => rehearse(arg)),
    'sl.recordShow': C('slide.record', 'slRecord', (arg) => recordShow(arg), { enabled: () => has() && typeof MediaRecorder !== 'undefined' }),
    'sl.clearRecording': C('slide.clearRecording', 'slClearRecording', (arg) => (given(arg) ? clearRecording(given(arg).what, given(arg).all) : clearMenu(app.anchor('sl.clearRecording')))),
    'sl.setupShow': C('slide.setupShow', 'slSetupShow', (arg) => setupShow(arg)),
    'sl.customShows': C('slide.customShows', 'slCustomShow', (arg) => customShows(arg)),
  };

  /** The show's section of the slide tab. */
  function panel(e) {
    const s = e.pres.show ?? {};
    return section('slSetupShow', t('slide.setupShow'), [
      row('slPresenter', t('show.kind'), select('showKind', s.kind ?? '', [['', t('show.kind.speaker')], ['window', t('show.kind.window')], ['kiosk', t('show.kind.kiosk')]])),
      row('refresh', t('slide.loopShow'), toggle('showLoop', Boolean(s.loop))),
      row('clock', t('slide.useTimings'), toggle('showTimings', s.useTimings !== false)),
      actions([['sl.setupShow', 'slSetupShow', t('slide.setupShow')], ['sl.customShows', 'slCustomShow', t('slide.customShows')], ['sl.rehearse', 'slRehearse', t('slide.rehearse')], ['sl.recordShow', 'slRecord', t('slide.record')]]),
    ].join(''));
  }
  function onField(key, value, input, e) {
    const field = { showLoop: 'loop', showTimings: 'useTimings' }[key];
    if (!field && key !== 'showKind') return false;
    e.change('setupShow', () => {
      const s = { loop: false, useTimings: true, ...(e.pres.show ?? {}) };
      if (field) s[field] = Boolean(input?.checked); else if (value) s.kind = value; else delete s.kind;
      e.pres.show = s;
    }, { render: false });
    return true;
  }
  return { commands, panel, onField, play, applyTimings };
}
