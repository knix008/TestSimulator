// Inspector (Format / Slide / Document tabs) sections of the media package: playback
// options, bookmarks, captions and video format for video / audio, camera options, 3D model
// views / rotation / pan & zoom, the slide's recording and the document soundtrack.
import { store } from '../core/store.js';
import { t, L } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { h, section, row, numField, select, seg, check, ibtn, colorButton } from '../editor/controls.js';
import { icon } from '../editor/uiIcons.js';
import { shapeIconSvg } from '../render/shapes.js';
import { canvas } from '../editor/canvas.js';
import { VOLUME_LEVELS, START_MODES, MEDIA_SHAPES, VIEW_PRESETS, volumeLevel, SOUNDTRACK_MODES } from './mediaModel.js';
import { fmtTime } from './showMedia.js';
import * as mo from './mediaOps.js';
import { editorState, editorNode } from './mediaEditor.js';

const M = (e, label, fn, key) => mo.changeEl(e.id, label, fn, key);
const btnRow = (...b) => h('div', { class: 'ibtn-row', style: 'margin-top:4px' }, ...b);

// ───────── video / audio ─────────
export function mediaSections(e) {
  const out = [];
  const audio = e.kind === 'audio';
  const play = section(t('md.playback'), 'play',
    row(t('md.trim'), ibtn('trim', `${t('md.trim')}…`, () => import('./mediaDialogs.js').then((m) => m.trimDialog(e.id))), h('span', { class: 'dlg-hint', style: 'margin:0', text: `${fmtTime(e.start || 0)} – ${e.end == null ? t('md.toEnd') : fmtTime(e.end)}` })),
    row(t('md.start'), select(START_MODES.map((m) => ({ value: m, label: t(`md.start.${m}`) })), e.startMode || 'click', (v) => mo.setStartMode(e.id, v))),
    row(t('md.volume'), seg(Object.keys(VOLUME_LEVELS).map((k) => ({ value: k, label: t(`md.vol.${k}`) })), volumeLevel(e.volume ?? 1, e.muted), (v) => M(e, t('md.volume'), (x) => { x.muted = v === 'mute'; x.volume = v === 'mute' ? (x.volume || 1) : VOLUME_LEVELS[v]; }))),
    row(t('md.fadeIn'), numField(e.fadeIn || 0, { min: 0, max: 60, step: 0.25, decimals: 2, unit: 's', onChange: (v) => M(e, t('md.fadeIn'), (x) => { x.fadeIn = v; }, 'fadeIn') })),
    row(t('md.fadeOut'), numField(e.fadeOut || 0, { min: 0, max: 60, step: 0.25, decimals: 2, unit: 's', onChange: (v) => M(e, t('md.fadeOut'), (x) => { x.fadeOut = v; }, 'fadeOut') })),
  );
  if (!audio) play.append(row('', check(t('md.fullScreen'), e.fullScreen, (v) => M(e, t('md.fullScreen'), (x) => { x.fullScreen = v; }))));
  play.append(
    row('', check(t('md.hideNotPlaying'), e.hideWhenNotPlaying, (v) => M(e, t('md.hideNotPlaying'), (x) => { x.hideWhenNotPlaying = v; }))),
    row('', check(t('md.loop'), e.loop, (v) => M(e, t('md.loop'), (x) => { x.loop = v; }))),
    row('', check(t('md.rewind'), e.rewind, (v) => M(e, t('md.rewind'), (x) => { x.rewind = v; }))),
  );
  if (audio) {
    play.append(
      row('', check(t('md.acrossSlides'), e.acrossSlides, (v) => M(e, t('md.acrossSlides'), (x) => { x.acrossSlides = v; }))),
      row('', check(t('md.hideIcon'), e.hideIcon, (v) => M(e, t('md.hideIcon'), (x) => { x.hideIcon = v; }))),
      row(t('md.audioStyles'), btnRow(ibtn('close', t('md.noStyle'), () => mo.playInBackground(e.id, false)), ibtn('bgAudio', t('md.playBackground'), () => mo.playInBackground(e.id, true)))),
    );
  }
  out.push(play);
  // bookmarks
  const bm = section(t('md.bookmarks'), 'bookmark');
  for (const b of e.bookmarks || []) {
    bm.append(h('div', { class: 'insp-row' }, h('label', { text: fmtTime(b.time), title: b.name }),
      h('div', { class: 'insp-ctl' },
        h('input', { type: 'text', value: b.name, onchange: (ev) => M(e, t('md.bookmarks'), (x) => { const y = x.bookmarks.find((q) => q.id === b.id); if (y) y.name = ev.target.value; }), onkeydown: (ev) => ev.stopPropagation() }),
        ibtn('play', '', () => { const n = editorNode(e.id); if (n) n.currentTime = b.time; }, { title: t('md.goBookmark') }),
        ibtn('bookmarkDel', '', () => mo.dropBookmark(e.id, b.id), { title: t('md.removeBookmark') }))));
  }
  if (!(e.bookmarks || []).length) bm.append(h('div', { class: 'dlg-hint', style: 'margin:0 0 4px', text: t('md.noBookmarks') }));
  bm.append(btnRow(ibtn('bookmark', t('md.addBookmark'), () => { const n = editorNode(e.id); mo.bookmarkAt(e.id, n ? n.currentTime : (e.start || 0)); })));
  out.push(bm);
  // captions (video)
  if (!audio) {
    out.push(section(t('md.captions'), 'captions',
      row(t('md.captions'), h('span', { style: 'flex:1;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap', text: e.captions ? (store.doc.media[e.captions]?.name || 'captions.vtt') : t('i.none') })),
      btnRow(ibtn('captions', `${t('md.insertCaptions')}…`, () => mo.insertCaptions(e.id)), e.captions ? ibtn('trash', t('md.removeCaptions'), () => mo.removeCaptions(e.id)) : null)));
    out.push(...frameSections(e, true));
  } else {
    out.push(section(t('md.posterFrame'), 'poster', btnRow(ibtn('image', `${t('md.posterImage')}…`, () => mo.posterFromImage(e.id)), ibtn('refresh', t('md.posterReset'), () => mo.posterReset(e.id)))));
  }
  return out;
}

/** Poster (video), frame shape and border (video and camera). */
function frameSections(e, video) {
  const out = [];
  if (video) {
    out.push(section(t('md.posterFrame'), 'poster',
      btnRow(ibtn('poster', t('md.posterCurrent'), () => { const n = editorNode(e.id); mo.posterFromFrame(e.id, n ? n.currentTime : Math.max(0.1, e.start || 0)); }),
        ibtn('image', `${t('md.posterImage')}…`, () => mo.posterFromImage(e.id)), ibtn('refresh', t('md.posterReset'), () => mo.posterReset(e.id)))));
  }
  const shapeBtn = ibtn('', t('md.shape'), (ev) => {
    const items = MEDIA_SHAPES.map((s) => ({ label: s ? s : t('md.rectangle'), icon: shapeIconSvg(s || 'rect'), checked: (e.mask || null) === s, action: () => M(e, t('md.shape'), (x) => { x.mask = s; }) }));
    const r = ev.currentTarget.getBoundingClientRect();
    window.ContextMenu?.show(r.left, r.bottom + 2, items);
  });
  shapeBtn.innerHTML = `${shapeIconSvg(e.mask || 'rect')}<span>${escapeHtml(e.mask || t('md.rectangle'))}</span>`;
  const ln = e.line || {};
  out.push(section(t(video ? 'md.videoFormat' : 'md.cameraFormat'), video ? 'video' : 'camera',
    row(t('md.shape'), shapeBtn),
    row(t('md.border'), colorButton(ln.color || '#000000', (v) => M(e, t('md.border'), (x) => { x.line = { ...(x.line || {}), color: v || '#000000', width: x.line?.width || (v ? 3 : 0) }; }), { allowNone: false }),
      numField(ln.width || 0, { min: 0, max: 40, unit: 'px', width: 120, onChange: (v) => M(e, t('md.border'), (x) => { x.line = { ...(x.line || { color: '#000000' }), width: v }; }, 'mborder') })),
    row(t('md.radius'), numField(e.radius || 0, { min: 0, max: 400, unit: 'px', onChange: (v) => M(e, t('md.radius'), (x) => { x.radius = v; }, 'mradius') })),
  ));
  return out;
}

// ───────── camera ─────────
export function cameraSections(e) {
  const src = section(t('md.camera'), 'camera',
    row(t('md.source'), ibtn('camera', `${t('md.chooseCamera')}…`, async () => {
      const r = await (await import('./mediaDialogs.js')).cameraPicker({ deviceId: e.deviceId, mirror: e.mirror !== false, title: t('md.chooseCamera') });
      if (r) M(e, t('md.source'), (x) => { x.deviceId = r.deviceId; x.mirror = r.mirror; });
    })),
    row('', check(t('md.mirror'), e.mirror !== false, (v) => M(e, t('md.mirror'), (x) => { x.mirror = v; }))),
    btnRow(ibtn('poster', t('md.cameraSnapshot'), () => cameraSnapshot(e))),
    h('div', { class: 'dlg-hint', style: 'margin:4px 0 0', text: t('md.cameraNote') }),
  );
  return [src, ...frameSections(e, false)];
}
async function cameraSnapshot(e) {
  const v = canvas.slideEl?.querySelector(`.el[data-id="${CSS.escape(e.id)}"] video.el-camera`);
  if (!v || !v.videoWidth) return;
  const cv = document.createElement('canvas');
  cv.width = v.videoWidth; cv.height = v.videoHeight;
  const g = cv.getContext('2d');
  if (e.mirror !== false) { g.translate(cv.width, 0); g.scale(-1, 1); }
  g.drawImage(v, 0, 0);
  const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
  const id = store.addMedia(new Uint8Array(await blob.arrayBuffer()), 'image/png', 'camera.png');
  M(e, t('md.cameraSnapshot'), (x) => { x.poster = id; });
}

// ───────── 3D model ─────────
const thumbs = new Map();   // `${media}|${view}` → data URL
export function modelSections(e) {
  const gallery = h('div', { style: 'display:grid;grid-template-columns:repeat(4,1fr);gap:4px' });
  for (const v of VIEW_PRESETS) {
    const on = e.view === v.id;
    const cell = h('button', { type: 'button', class: `effect-item${on ? ' on' : ''}`, title: L(v), style: 'height:auto;padding:3px;display:flex;flex-direction:column;align-items:center;gap:2px;font-size:10px' });
    const img = h('div', { style: 'width:100%;aspect-ratio:1;border-radius:4px;background:var(--bg-tertiary);display:flex;align-items:center;justify-content:center', html: icon('model3d') });
    cell.append(img, h('span', { style: 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%', text: L(v) }));
    cell.addEventListener('click', () => mo.setModelView(e.id, { orbit: { ...v.rot }, view: v.id }, t('md.views3d')));
    gallery.appendChild(cell);
    viewThumb(e, v).then((url) => { if (url) img.innerHTML = `<img src="${url}" style="width:100%;height:100%;object-fit:contain">`; }).catch(() => {});
  }
  const r = e.orbit || { x: 0, y: 0, z: 0 };
  const R = (k) => (v) => mo.setModelView(e.id, { orbit: { ...(e.orbit || {}), [k]: v }, view: 'custom' }, t('md.rotate3d'), `m3d-rot-${k}`);
  const pz = editorState.panZoom === e.id;
  const out = [
    section(t('md.views3d'), 'views3d', gallery),
    section(t('md.model3d'), 'model3d',
      h('div', { class: 'insp-grid2' },
        numField(Math.round(r.x), { label: 'X', min: -180, max: 180, step: 5, unit: '°', onChange: R('x') }),
        numField(Math.round(r.y), { label: 'Y', min: -180, max: 180, step: 5, unit: '°', onChange: R('y') }),
        numField(Math.round(r.z), { label: 'Z', min: -180, max: 180, step: 5, unit: '°', onChange: R('z') }),
        numField(Math.round((e.zoom || 1) * 100), { label: t('md.zoom'), min: 10, max: 800, step: 10, unit: '%', onChange: (v) => mo.setModelView(e.id, { zoom: v / 100 }, t('md.panZoom'), 'm3d-zoom') })),
      btnRow(
        ibtn('panZoom', t('md.panZoom'), () => { editorState.panZoom = pz ? null : e.id; canvas.drawOverlay(); import('../editor/inspector.js').then((m) => m.refreshInspector()); }, { cls: pz ? 'on' : '' }),
        ibtn('refresh', t('md.resetView'), () => mo.setModelView(e.id, { orbit: { x: 15, y: -30, z: 0 }, zoom: 1, pan: { x: 0, y: 0 }, view: 'custom' }, t('md.resetView'))),
        ibtn('model3d', `${t('md.replaceModel')}…`, () => mo.replaceModel(e.id))),
      ['obj', 'stl'].includes(e.format) ? row(t('i.color'), colorButton(e.color || '#b8c2cf', (v) => mo.setModelView(e.id, { color: v || '#b8c2cf' }, t('i.color')), { allowNone: false, allowTheme: false })) : null,
      h('div', { class: 'dlg-hint', style: 'margin:4px 0 0', text: t('md.model3dHint') }),
    ),
    animationSection(e),
  ];
  return out;
}
/** glTF / FBX animations of the model: play, loop, which clip, speed. */
function animationSection(e) {
  const am = e.animation || { play: true, loop: true, clip: 0, speed: 1 };
  const A = (patch) => mo.changeEl(e.id, t('md.modelAnim'), (x) => { x.animation = { ...(x.animation || am), ...patch }; });
  const clipSel = select([{ value: '0', label: '…' }], String(am.clip || 0), (v) => A({ clip: Number(v) }));
  const hint = h('div', { class: 'dlg-hint', style: 'margin:4px 0 0', text: t('md.modelAnimNone') });
  const sec = section(t('md.modelAnim'), 'play',
    row('', check(t('md.modelAnimPlay'), am.play !== false, (v) => A({ play: v }))),
    row('', check(t('md.modelAnimLoop'), am.loop !== false, (v) => A({ loop: v }))),
    row(t('md.modelAnimClip'), clipSel),
    row(t('md.modelAnimSpeed'), numField(Math.round((am.speed || 1) * 100), { min: 10, max: 400, step: 10, unit: '%', onChange: (v) => A({ speed: v / 100 }) })),
    hint);
  import('./three3d.js').then(async (m) => {
    const model = await m.loadModelUrl(store.mediaUrl(e.media), e.format, { color: e.color });
    const names = m.clipNames(model);
    clipSel.innerHTML = '';
    names.forEach((n, i) => clipSel.appendChild(h('option', { value: String(i), text: n })));
    clipSel.value = String(Math.min(am.clip || 0, Math.max(0, names.length - 1)));
    clipSel.disabled = !names.length;
    hint.textContent = names.length ? t('md.modelAnimCount', { n: names.length }) : t('md.modelAnimNone');
  }).catch(() => {});
  return sec;
}
async function viewThumb(e, v) {
  const key = `${e.media}|${v.id}|${e.color || ''}`;
  if (thumbs.has(key)) return thumbs.get(key);
  const { loadModelUrl, renderModel } = await import('./three3d.js');
  const model = await loadModelUrl(store.mediaUrl(e.media), e.format, { color: e.color });
  const cv = document.createElement('canvas');
  renderModel(model, { rot: v.rot, zoom: 1, pan: { x: 0, y: 0 } }, cv, 96, 96);
  const url = cv.toDataURL('image/png');
  thumbs.set(key, url);
  return url;
}

// ───────── slide: recording ─────────
export function slideMediaSections(s) {
  if (s.isMaster) return [];
  const rec = s.recording;
  const sec = section(t('md.recording'), 'recordShow');
  if (mo.hasRecording(s)) {
    const parts = [`${t('i.duration')} ${fmtTime(rec.duration)}`];
    if (rec.media) parts.push(t('md.narrationShort'));
    if (rec.video) parts.push(t('md.cameraShort'));
    if (rec.ink?.length) parts.push(t('md.inkShort', { n: rec.ink.length }));
    sec.append(h('div', { class: 'dlg-hint', style: 'margin:0 0 6px', text: parts.join(' · ') }));
    if (rec.media) sec.append(h('audio', { controls: true, src: store.mediaUrl(rec.media), style: 'width:100%;height:32px' }));
    sec.append(btnRow(ibtn('recordShow', t('md.rerecord'), () => import('./recordShow.js').then((m) => m.recordShow({ from: store.slideIndex }))), ibtn('clearRec', t('md.clearThis'), () => mo.clearRecordings([s.id]))));
  } else {
    sec.append(h('div', { class: 'dlg-hint', style: 'margin:0 0 4px', text: t('md.noRecording') }), btnRow(ibtn('recordShow', t('cmd.recordFromCurrent'), () => import('./recordShow.js').then((m) => m.recordShow({ from: store.slideIndex })))));
  }
  return [sec];
}

// ───────── document: soundtrack and recordings ─────────
export function documentMediaSections(d) {
  const st = d.soundtrack || { mode: 'off', items: [], volume: 1 };
  const names = st.items.map((id) => d.media[id]?.name || id);
  const snd = section(t('md.soundtrack'), 'soundtrack',
    row(t('md.soundtrackMode'), seg(SOUNDTRACK_MODES.map((m) => ({ value: m, label: t(`md.st.${m}`) })), st.mode, (v) => mo.soundtrackChange(t('md.soundtrack'), (x) => { x.mode = v; }))),
    h('div', { class: 'dlg-hint', style: 'margin:2px 0 4px', text: names.length ? names.map((n, i) => `${i + 1}. ${n}`).join('  ') : t('md.soundtrackEmpty') }),
    btnRow(ibtn('plus', t('md.addAudio'), () => mo.soundtrackAdd()), ibtn('soundtrack', `${t('cmd.soundtrack')}…`, () => import('./mediaDialogs.js').then((m) => m.soundtrackDialog()))),
  );
  const S = (label, fn) => store.change(label, (doc) => { fn(doc.settings); });
  const rec = section(t('md.recording'), 'recordShow',
    row('', check(t('md.useRecordings'), d.settings?.useRecordings !== false, (v) => S(t('md.useRecordings'), (x) => { x.useRecordings = v; }))),
    row('', check(t('md.playNarrations'), d.settings?.playNarrations !== false, (v) => S(t('md.playNarrations'), (x) => { x.playNarrations = v; }))),
    btnRow(ibtn('recordShow', t('cmd.recordFromStart'), () => import('./recordShow.js').then((m) => m.recordShow({ from: 0 }))), ibtn('clearRec', t('cmd.clearRecordingAll'), () => mo.clearRecordings(d.slides.map((x) => x.id)))),
  );
  return [snd, rec];
}
