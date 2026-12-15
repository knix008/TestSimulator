// The video editor's own popups (popup.js runs them): export, new video, text to speech, captions from a
// script, the export progress, missing media — and the body of Settings › Video.
//
// Each popup is { render(h), click?(target, event, h), change?, input?, key?, primary?, stepper?, message? }
// where `h` is popup.js's helpers. Controls of these popups carry data-video="<what>" (buttons) or
// data-video-field="<field>" (inputs), which popup.js hands here.
import { FORM_POPUPS } from './popup-form.js';
import { ASPECTS, ASPECT_IDS, FRAME_RATES } from './domain/project.js';
import { AUTOSAVE_MINUTES, IMAGE_SECONDS, PREVIEW_QUALITIES } from './domain/settings.js';
import { EXPORT_FORMATS, estimateSize, GIF_MAX, outputSize, QUALITIES, RESOLUTIONS } from './export/exporter.js';
import { AUTO_LENGTHS, AUTO_STYLES } from './domain/autocompose.js';
import { MUSIC } from './domain/presets.js';
import { qrSvg } from './domain/qr.js';
import { VOICE_LANGUAGES, VOICES } from './ai/voice.js';
import { AI_POPUPS } from './popup-ai.js';
import { BACKGROUND_POPUPS } from './popup-background.js';
import { PRINT_POPUPS } from './popup-print.js';

const formatBytes = (bytes) => (bytes >= 1073741824 ? `${(bytes / 1073741824).toFixed(1)} GB` : bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : bytes >= 1024 ? `${Math.round(bytes / 1024)} KB` : `${Math.round(bytes)} B`);
export const formatClock = (seconds) => {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
};

/** The popup's working values (reset with every opening: popup.js refresh clears state.draft). */
function draft(h, initial) {
  if (!h.state.draft) h.state.draft = typeof initial === 'function' ? initial() : { ...initial };
  return h.state.draft;
}

const aspectTiles = (h, current) => `<div class="aspect-tiles" role="radiogroup">${ASPECT_IDS.map((id) => {
  const a = ASPECTS[id];
  const k = 34 / Math.max(a.width, a.height);
  return `<button class="aspect-tile ${current === id ? 'active' : ''}" role="radio" aria-checked="${current === id}" data-video="aspect" data-value="${id}" title="${h.escapeHtml(h.t(`aspect.${id}`))}">
    <i style="width:${Math.round(a.width * k)}px;height:${Math.round(a.height * k)}px"></i><b>${id}</b><span>${h.escapeHtml(h.t(`aspect.${id}`))}</span></button>`;
}).join('')}</div>`;

const segments = (h, field, options, current) => `<span class="segmented" role="radiogroup">${options.map(([value, label, glyph, disabled]) => `
  <button class="segment ${String(current) === String(value) ? 'active' : ''}" role="radio" aria-checked="${String(current) === String(value)}" data-video="${field}" data-value="${h.escapeHtml(value)}" title="${h.escapeHtml(label)}" ${disabled ? 'disabled' : ''}>${glyph ? h.icon(glyph) : ''}${h.escapeHtml(label)}</button>`).join('')}</span>`;

const fieldSelect = (h, field, options, current, label) => `<select data-video-field="${field}" data-icon="speech" title="${h.escapeHtml(label)}" aria-label="${h.escapeHtml(label)}">${options.map(([value, text]) => `<option value="${h.escapeHtml(value)}" ${String(current) === String(value) ? 'selected' : ''}>${h.escapeHtml(text)}</option>`).join('')}</select>`;

const asValue = (old, raw) => (typeof old === 'number' ? Number(raw) : raw === 'true' ? true : raw === 'false' ? false : raw);

// ───────────────────────── export

const exportPopup = {
  primary: 'export-go',
  render(h) {
    const p = h.P();
    const st = h.s();
    const support = p.support ?? {};
    const d = draft(h, () => {
      const format = support[st.exportFormat]?.ok === false ? 'webm' : st.exportFormat;
      return { format, resolution: st.exportResolution, quality: st.exportQuality, fps: p.fps ?? 30, range: p.selection ? 'selection' : 'all' };
    });
    const shape = { width: p.width ?? 1920, height: p.height ?? 1080, fps: p.fps ?? 30 };
    const ranges = [['all', h.t('export.rangeAll'), 'playhead']];
    if (p.selection) ranges.push(['selection', h.t('export.rangeSelection'), 'menuClip']);
    if (p.marks) ranges.push(['marks', h.t('export.rangeMarks'), 'tag']);
    const range = d.range === 'selection' && p.selection ? p.selection : d.range === 'marks' && p.marks ? p.marks : { from: 0, to: p.duration ?? 0 };
    const isVideo = d.format === 'mp4' || d.format === 'webm';
    const isGif = d.format === 'gif';
    const res = isGif ? Math.min(d.resolution, GIF_MAX.side) : d.resolution;
    const size = outputSize(shape, res);
    const estimate = estimateSize({ ...shape, tracks: [], clips: [] }, { format: d.format, resolution: res, quality: d.quality, fps: d.fps, range });
    const tiles = EXPORT_FORMATS.map((f) => {
      const ok = support[f.id]?.ok !== false;
      const note = !ok ? h.t('export.unsupported') : support[f.id]?.encoder === false && support[f.id]?.record ? h.t('export.realtime') : h.t(`export.note.${f.id}`);
      return `<button class="format-tile ${d.format === f.id ? 'active' : ''}" role="radio" aria-checked="${d.format === f.id}" data-video="format" data-value="${f.id}" ${ok ? '' : 'disabled'} title="${h.escapeHtml(`${f.ext.toUpperCase()} — ${note}`)}">${h.icon(f.icon)}<b>${f.ext.toUpperCase()}</b><span>${h.escapeHtml(note)}</span></button>`;
    }).join('');
    const seconds = Math.max(0, range.to - range.from);
    const rows = [
      h.row('playhead', h.t('export.range'), segments(h, 'range', ranges, d.range)),
      d.format !== 'wav' ? h.row('aspectWide', h.t('export.resolution'), segments(h, 'resolution', RESOLUTIONS.map((r) => [r, `${r}p`, '', isGif && r > GIF_MAX.side]), d.resolution)) : '',
      isVideo ? h.row('sparkles', h.t('export.quality'), segments(h, 'quality', QUALITIES.map((q) => [q, h.t(`export.quality.${q}`)]), d.quality)) : '',
      isVideo ? h.row('clock', h.t('export.fps'), segments(h, 'fps', FRAME_RATES.map((f) => [f, `${f}`]), d.fps)) : '',
    ].join('');
    const facts = [
      d.format === 'wav' ? '' : `${size.width} × ${size.height}`,
      d.format === 'png' ? h.t('export.stillAt', { time: formatClock(p.time ?? 0) }) : formatClock(isGif ? Math.min(seconds, GIF_MAX.seconds) : seconds),
      `≈ ${formatBytes(estimate)}`,
    ].filter(Boolean).join(' · ');
    const warn = isGif && seconds > GIF_MAX.seconds ? h.t('export.gifLimit', { seconds: GIF_MAX.seconds }) : !p.duration && d.format !== 'png' ? h.t('export.empty') : '';
    h.root.innerHTML = h.frame({
      glyph: 'exportVideo', title: h.t('export.title'),
      body: `<div class="export-view">
        <div class="format-tiles" role="radiogroup" aria-label="${h.escapeHtml(h.t('export.format'))}">${tiles}</div>
        ${rows}
        <div class="row export-facts">${h.icon('info')}<span id="export-facts">${h.escapeHtml(facts)}</span>${warn ? `<span class="warn">${h.escapeHtml(warn)}</span>` : ''}</div>
      </div>`,
      foot: `<span class="muted">${h.escapeHtml(p.name ?? '')}</span><span class="grow"></span>${h.button('close', h.t('common.cancel'), 'close')}${h.button('export-go', h.t('export.go'), 'exportVideo', 'primary', '', 'data-video="go"')}`,
    });
    h.ready();
  },
  click(target, event, h) {
    const d = h.state.draft;
    const what = target.dataset.video;
    if (what === 'go') {
      const p = h.P();
      const range = d.range === 'selection' && p.selection ? p.selection : d.range === 'marks' && p.marks ? p.marks : null;
      h.update({ exportFormat: d.format, exportResolution: d.resolution, exportQuality: d.quality });
      return h.close({ format: d.format, resolution: d.resolution, quality: d.quality, fps: d.fps, range });
    }
    if (what in d) { d[what] = asValue(d[what], target.dataset.value); h.render(); }
    return undefined;
  },
};

// ───────────────────────── new video

const newVideoPopup = {
  primary: 'newvideo-go',
  render(h) {
    const st = h.s();
    const p = h.P();
    const d = draft(h, { name: p.name ?? '', aspect: p.aspect ?? st.defaultAspect, fps: p.fps ?? st.defaultFps });
    h.root.innerHTML = h.frame({
      glyph: 'clapper', title: p.title ?? h.t('newVideo.title'),
      body: `<div class="editor">
        ${h.row('edit', h.t('newVideo.name'), `<input type="text" data-video-field="name" value="${h.escapeHtml(d.name)}" placeholder="${h.escapeHtml(h.t('newVideo.untitled'))}" aria-label="${h.escapeHtml(h.t('newVideo.name'))}" />`)}
        ${h.row('aspectWide', h.t('newVideo.aspect'), aspectTiles(h, d.aspect))}
        ${h.row('clock', h.t('newVideo.fps'), segments(h, 'fps', FRAME_RATES.map((f) => [f, `${f} fps`]), d.fps))}
      </div>`,
      foot: `<span class="grow"></span>${h.button('close', h.t('common.cancel'), 'close')}${h.button('newvideo-go', p.okLabel ?? h.t('newVideo.create'), 'check', 'primary', '', 'data-video="go"')}`,
    });
    h.root.querySelector('[data-video-field="name"]')?.focus();
    h.ready();
  },
  click(target, event, h) {
    const d = h.state.draft;
    const what = target.dataset.video;
    if (what === 'go') return h.close({ name: d.name.trim(), aspect: d.aspect, fps: d.fps });
    if (what === 'aspect') { d.aspect = target.dataset.value; h.render(); }
    if (what === 'fps') { d.fps = Number(target.dataset.value); h.render(); }
    return undefined;
  },
  input(target, event, h) { if (target.dataset.videoField === 'name') h.state.draft.name = target.value; },
  change(target, event, h) { if (target.dataset.videoField === 'name') h.state.draft.name = target.value; },
};

// ───────────────────────── text to speech

const ttsPopup = {
  render(h) {
    const p = h.P();
    const d = draft(h, { text: p.text ?? '', voice: p.voice ?? (h.desktop ? '' : 'ai:F1'), rate: 0, language: '', fine: false });
    if (h.desktop && !h.state.voices && !h.state.voicesLoading) {
      h.state.voicesLoading = true;
      h.native.listVoices().then((list) => { h.state.voices = list ?? []; }).catch((error) => { h.state.voices = []; h.state.voiceError = h.native.errorText(error); })
        .finally(() => { h.state.voicesLoading = false; h.render(); });
    }
    const voices = h.state.voices ?? [];
    const lang = h.L();
    const sorted = [...voices].sort((a, b) => Number(!String(b.lang ?? '').startsWith(lang)) - Number(!String(a.lang ?? '').startsWith(lang)) || String(a.name).localeCompare(String(b.name)));
    const made = VOICES.map((id) => [`ai:${id}`, `${h.t('tts.aiVoices')} — ${h.t(id[0] === 'F' ? 'tts.woman' : 'tts.man', { n: id[1] })}`]);
    const system = h.desktop ? [['', h.t('tts.defaultVoice')], ...sorted.map((v) => [v.id, `${v.name}${v.lang ? ` (${v.lang})` : ''}`])] : [];
    const voiceControl = h.state.voicesLoading ? `<span class="muted">${h.escapeHtml(h.t('tts.loading'))}</span>` : fieldSelect(h, 'voice', [...system, ...made], d.voice, h.t('tts.voice'));
    const ai = d.voice.startsWith('ai:');
    h.root.innerHTML = h.frame({
      glyph: 'speech', title: h.t('tts.title'),
      body: `<div class="editor">
        <textarea class="tts-text" data-video-field="text" rows="7" placeholder="${h.escapeHtml(h.t('tts.placeholder'))}" aria-label="${h.escapeHtml(h.t('tts.text'))}">${h.escapeHtml(d.text)}</textarea>
        ${h.row('speech', h.t('tts.voice'), voiceControl)}
        ${ai ? h.row('globe', h.t('tts.language'), fieldSelect(h, 'language', [['', h.t('tts.auto')], ...VOICE_LANGUAGES.map((id) => [id, h.t(`tts.lang.${id}`)])], d.language, h.t('tts.language'))) : ''}
        ${h.row('speed', h.t('tts.rate'), h.numberField('tts:rate', d.rate, -10, 10, 1, '', h.t('tts.rate')))}
        ${ai ? h.row('sparkles', h.t('tts.quality'), segments(h, 'quality', [['fast', h.t('tts.fast')], ['fine', h.t('tts.fine')]], d.fine ? 'fine' : 'fast')) : ''}
        ${h.state.voiceError ? `<div class="row warn">${h.escapeHtml(h.state.voiceError)}</div>` : ''}
        <div class="row muted">${h.icon('info')}<span>${h.escapeHtml(h.t('tts.note'))}${ai ? ` ${h.escapeHtml(h.t('tts.noteAi'))}` : ''}</span></div>
      </div>`,
      foot: `<span class="muted" id="tts-count">${h.escapeHtml(h.t('tts.count', { count: d.text.length }))}</span><span class="grow"></span>${h.button('close', h.t('common.cancel'), 'close')}${h.button('tts-go', h.t('tts.add'), 'plus', 'primary', '', `data-video="go" ${d.text.trim() ? '' : 'disabled'}`)}`,
    });
    h.root.querySelector('.tts-text')?.focus();
    h.ready();
  },
  click(target, event, h) {
    const d = h.state.draft;
    if (target.dataset.video === 'go' && d.text.trim()) return h.close({ text: d.text.trim(), voice: d.voice, rate: d.rate, language: d.language, fine: d.fine });
    if (target.dataset.video === 'quality') { d.fine = target.dataset.value === 'fine'; h.render(); }
    return undefined;
  },
  input(target, event, h) {
    if (target.dataset.videoField !== 'text') return;
    h.state.draft.text = target.value;
    const count = h.root.querySelector('#tts-count');
    if (count) count.textContent = h.t('tts.count', { count: target.value.length });
    const go = h.root.querySelector('[data-video="go"]');
    if (go) go.disabled = !target.value.trim();
  },
  change(target, event, h) {
    const field = target.dataset.videoField;
    if (field === 'voice') { h.state.draft.voice = target.value; h.render(); }
    if (field === 'language') h.state.draft.language = target.value;
    if (field === 'text') h.state.draft.text = target.value;
  },
  stepper(scope, field, value, h) { if (scope === 'tts') h.state.draft[field] = value; },
};

// ───────────────────────── captions from a script

const captionScriptPopup = {
  render(h) {
    const p = h.P();
    const d = draft(h, { script: p.script ?? '', words: 8, place: p.selection ? 'selection' : 'all' });
    const places = [['all', h.t('captions.placeAll'), 'playhead']];
    if (p.selection) places.push(['selection', h.t('captions.placeSelection'), 'menuClip']);
    h.root.innerHTML = h.frame({
      glyph: 'captions', title: h.t('captions.scriptTitle'),
      body: `<div class="editor">
        <textarea class="script-text" data-video-field="script" rows="9" placeholder="${h.escapeHtml(h.t('captions.scriptPlaceholder'))}" aria-label="${h.escapeHtml(h.t('captions.script'))}">${h.escapeHtml(d.script)}</textarea>
        ${h.row('textTitle', h.t('captions.words'), h.numberField('captions:words', d.words, 2, 30, 1, '', h.t('captions.words')))}
        ${h.row('playhead', h.t('captions.place'), segments(h, 'place', places, d.place))}
        <div class="row muted">${h.icon('info')}<span>${h.escapeHtml(h.t('captions.scriptNote'))}</span></div>
      </div>`,
      foot: `<span class="grow"></span>${h.button('close', h.t('common.cancel'), 'close')}${h.button('captions-go', h.t('captions.make'), 'captions', 'primary', '', `data-video="go" ${d.script.trim() ? '' : 'disabled'}`)}`,
    });
    h.root.querySelector('.script-text')?.focus();
    h.ready();
  },
  click(target, event, h) {
    const d = h.state.draft;
    if (target.dataset.video === 'go' && d.script.trim()) return h.close({ script: d.script, words: d.words, place: d.place });
    if (target.dataset.video === 'place') { d.place = target.dataset.value; h.render(); }
    return undefined;
  },
  input(target, event, h) {
    if (target.dataset.videoField !== 'script') return;
    h.state.draft.script = target.value;
    const go = h.root.querySelector('[data-video="go"]');
    if (go) go.disabled = !target.value.trim();
  },
  change(target, event, h) { if (target.dataset.videoField === 'script') h.state.draft.script = target.value; },
  stepper(scope, field, value, h) { if (scope === 'captions') h.state.draft[field] = value; },
};

// ───────────────────────── export progress
//
// The main window sends { type: 'render', phase, done, total, elapsed } while it exports, then
// { type: 'render-done', name, size, path } or { type: 'render-failed', message }.

const renderingPopup = {
  render(h) {
    const p = h.P();
    const r = h.state.render ?? { phase: 'prepare', done: 0, total: 0, elapsed: 0 };
    const percent = r.total ? Math.min(100, Math.round((r.done / r.total) * 100)) : null;
    const eta = r.total && r.done > 2 && r.elapsed ? (r.elapsed / r.done) * (r.total - r.done) : null;
    const finished = r.phase === 'done';
    const failed = r.phase === 'failed';
    const status = finished ? h.t('render.done', { size: formatBytes(r.size ?? 0) })
      : failed ? (r.message ?? h.t('render.failed'))
        : `${h.t(`render.phase.${r.phase}`)}${r.total ? ` · ${h.t('render.frames', { done: r.done, total: r.total })}` : ''}`;
    h.root.innerHTML = h.frame({
      glyph: finished ? 'check' : failed ? 'warning' : 'exportVideo', title: p.title ?? h.t('render.title'),
      body: `<div class="progress-view">
        <div class="row">${h.icon('fileVideo')}<span class="path" title="${h.escapeHtml(r.path ?? p.name ?? '')}">${h.escapeHtml(r.path ?? p.name ?? '')}</span></div>
        <div class="progress-bar ${percent == null && !finished && !failed ? 'indeterminate' : ''} ${failed ? 'failed' : ''}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${finished ? 100 : percent ?? 0}"><i style="width:${finished ? 100 : percent ?? 30}%"></i></div>
        <div class="row muted"><span id="render-status">${h.escapeHtml(status)}</span><span class="grow"></span><span>${eta != null && !finished ? h.escapeHtml(h.t('render.left', { time: formatClock(eta) })) : ''}</span><b>${finished ? '100%' : percent == null ? '' : `${percent}%`}</b></div>
      </div>`,
      foot: finished
        ? `${r.path ? h.button('render-folder', h.t('render.showFolder'), 'folderOpen', '', '', 'data-video="folder"') : ''}<span class="grow"></span>${h.button('render-share', h.t('share.action'), 'share', '', '', 'data-video="share"')}${h.button('render-open', h.t('render.open'), 'play', '', '', 'data-video="open"')}${h.button('close', h.t('common.done'), 'check', 'primary')}`
        : failed ? `<span class="grow"></span>${h.button('close', h.t('common.close'), 'close', 'primary')}`
          : `<span class="grow"></span>${h.button('render-cancel', h.t('render.cancel'), 'stop', 'danger', '', 'data-video="cancel"')}`,
    });
    h.ready();
  },
  click(target, event, h) {
    const what = target.dataset.video;
    const r = h.state.render ?? {};
    if (what === 'cancel') { h.action('cancel-export'); return h.close({ cancelled: true }); }
    if (what === 'open') return h.action('open-exported', { path: r.path ?? '' });
    if (what === 'folder') return h.action('show-exported', { path: r.path ?? '' });
    if (what === 'share') { h.action('share-open'); return h.close(null); }
    return undefined;
  },
  key(event, h) {
    if (event.key === 'Escape' && !['done', 'failed'].includes(h.state.render?.phase)) h.action('cancel-export');
  },
  message(message, h) {
    if (message?.type === 'render') { h.state.render = { ...(h.state.render ?? {}), ...message }; h.render(); return true; }
    if (message?.type === 'render-done') { h.state.render = { ...(h.state.render ?? {}), ...message, phase: 'done' }; h.render(); return true; }
    if (message?.type === 'render-failed') { h.state.render = { ...(h.state.render ?? {}), ...message, phase: 'failed' }; h.render(); return true; }
    return false;
  },
};

// ───────────────────────── share
//
// The main window sends { type: 'share-state', file, share, busy, error, canShareFiles } whenever something
// changes. `file` = { name, path?, size } is the last export; `share` = { url, name, size } while it is
// shared on the local network (desktop).

const sharePopup = {
  render(h) {
    const p = h.P();
    const st = h.state.share ?? p;
    const t = h.t;
    const desktop = Boolean(st.desktop);
    const file = st.file ?? null;
    const share = st.share ?? null;
    const busy = st.busy ?? '';
    const fileRow = `<div class="row share-file">${h.icon(file ? 'fileVideo' : 'info')}<span class="path" title="${h.escapeHtml(file?.path ?? file?.name ?? '')}">${h.escapeHtml(file ? `${file.path ?? file.name}${file.size ? ` · ${formatBytes(file.size)}` : ''}` : t('share.noExport'))}</span></div>`;
    let main;
    if (!file) {
      main = `<div class="share-actions">${h.button('share-export', t('share.exportFirst'), 'exportVideo', 'primary', '', 'data-video="export"')}</div>`;
    } else if (!desktop) {
      main = `<p class="muted small">${h.escapeHtml(t(st.canShareFiles ? 'share.webBlurb' : 'share.webDownloadBlurb'))}</p>
        <div class="share-actions">${h.button('share-web', t(st.canShareFiles ? 'share.webShare' : 'share.download'), st.canShareFiles ? 'share' : 'download', 'primary', '', 'data-video="web"')}</div>`;
    } else if (!share) {
      main = `<p class="muted small">${h.escapeHtml(t('share.lanBlurb'))}</p>
        <div class="share-actions">${h.button('share-start', t(busy === 'start' ? 'share.starting' : 'share.start'), 'share', 'primary', '', `data-video="start" ${busy ? 'disabled' : ''}`)}
        ${h.button('share-folder', t('render.showFolder'), 'folderOpen', '', '', 'data-video="folder"')}</div>`;
    } else {
      let qr = '';
      try { qr = qrSvg(share.url, { size: 168 }); } catch { qr = ''; }
      main = `<div class="share-live">
          <div class="share-qr" title="${h.escapeHtml(t('share.qrTip'))}">${qr}</div>
          <div class="share-info">
            <p class="small">${h.escapeHtml(t('share.lanLive', { name: share.name }))}</p>
            <code class="share-url" aria-label="${h.escapeHtml(t('share.link'))}">${h.escapeHtml(share.url)}</code>
            <div class="share-actions">${h.button('share-copy', t('share.copy'), 'copy', 'primary', '', 'data-video="copy"')}
              ${h.button('share-folder', t('render.showFolder'), 'folderOpen', '', '', 'data-video="folder"')}
              ${h.button('share-stop', t('share.stop'), 'stop', 'danger', '', 'data-video="stop"')}</div>
            <p class="muted small">${h.icon('info')}<span>${h.escapeHtml(t('share.lanNote'))}</span></p>
          </div>
        </div>`;
    }
    const send = `<h3 class="settings-section">${h.icon('uploadVideo')}<span>${h.escapeHtml(t('upload.section'))}</span></h3>
      <p class="muted small">${h.escapeHtml(t('upload.blurb'))}</p>
      <div class="share-actions">${(st.services ?? []).map((s) => h.button(`share-to-${s.id}`, s.name, s.icon, '', '', `data-video="upload" data-value="${s.id}" ${file && !busy ? '' : 'disabled'}`)).join('')}${h.button('share-accounts', t('upload.accountsShort'), 'account', '', '', 'data-video="accounts"')}</div>`;
    const pack = `<h3 class="settings-section">${h.icon('packageFile')}<span>${h.escapeHtml(t('share.packageTitle'))}</span></h3>
      <p class="muted small">${h.escapeHtml(t(desktop ? 'share.packageBlurb' : 'share.packageWebBlurb'))}</p>
      <div class="share-actions">${h.button('share-package', t(busy === 'package' ? 'share.packing' : 'share.sendPackage'), 'packageFile', '', '', `data-video="package" ${busy || !st.hasProject ? 'disabled' : ''}`)}</div>`;
    h.root.innerHTML = h.frame({
      glyph: 'share', title: t('share.title'),
      body: `<div class="share-view">${fileRow}${main}${st.error ? `<p class="share-error" role="alert">${h.icon('warning')}<span>${h.escapeHtml(st.error)}</span></p>` : ''}${send}${pack}</div>`,
      foot: `<span class="grow"></span>${h.button('close', t('common.close'), 'check', 'primary')}`,
    });
    h.fitHeight?.();
    h.ready();
  },
  click(target, event, h) {
    const what = target.dataset.video;
    if (what === 'export') { h.action('share-export'); return h.close(null); }
    if (['start', 'stop', 'copy', 'folder', 'web', 'package', 'accounts'].includes(what)) return h.action(`share-${what}`);
    if (what === 'upload') return h.action('share-upload', { service: target.dataset.value });
    return undefined;
  },
  message(message, h) {
    if (message?.type !== 'share-state') return false;
    h.state.share = { ...(h.state.share ?? h.P()), ...message };
    h.render();
    return true;
  },
};

// ───────────────────────── missing media

const missingPopup = {
  render(h) {
    const items = h.state.missing ?? h.P().items ?? [];
    const [page, pager] = h.paged('missing', items, 7);
    h.root.innerHTML = h.frame({
      glyph: 'warning', title: h.t('missing.title'),
      body: `<div class="missing-list">
        <div class="row muted">${h.icon('info')}<span>${h.escapeHtml(h.t('missing.note', { count: items.length }))}</span></div>
        ${page.map((m) => `<div class="row recent-row" title="${h.escapeHtml(m.path ?? m.name)}">
          <span class="row-label">${h.icon(m.kind === 'audio' ? 'fileAudio' : m.kind === 'image' ? 'fileImage' : 'fileVideo')}<span>${h.escapeHtml(m.name)}</span></span>
          <span class="path muted">${h.escapeHtml(m.path ?? '')}</span>
          ${h.button('missing-find', h.t('missing.find'), 'folderOpen', '', m.id, `data-video="find" data-id="${h.escapeHtml(m.id)}"`)}</div>`).join('') || `<div class="row muted">${h.escapeHtml(h.t('missing.none'))}</div>`}
      </div>`,
      foot: `${h.button('missing-folder', h.t('missing.folder'), 'folder', '', '', `data-video="folder" ${items.length ? '' : 'disabled'}`)}${pager}<span class="grow"></span>${h.button('close', items.length ? h.t('missing.later') : h.t('common.done'), 'check', 'primary')}`,
    });
    h.ready();
  },
  click(target, event, h) {
    if (target.dataset.video === 'find') return h.action('relink-media', { id: target.dataset.id });
    if (target.dataset.video === 'folder') return h.action('relink-folder');
    return undefined;
  },
  message(message, h) {
    if (message?.type !== 'missing') return false;
    h.state.missing = message.items ?? [];
    h.render();
    return true;
  },
};

// ───────────────────────── automatic video (media, style, length, music → a finished video)

const autoVideoPopup = {
  primary: 'autovideo-go',
  render(h) {
    const p = h.P();
    const items = p.media ?? [];
    const lang = h.L();
    const d = draft(h, { media: items.map((m) => m.id), style: p.style ?? 'lively', length: p.length ?? 30, music: p.music ?? 'upbeat', title: p.title ?? '' });
    const all = d.media.length === items.length;
    const kindIcon = { video: 'fileVideo', image: 'fileImage' };
    const chips = items.map((m) => {
      const on = d.media.includes(m.id);
      return `<button class="auto-media-chip ${on ? 'active' : ''}" role="checkbox" aria-checked="${on}" data-video="media" data-value="${h.escapeHtml(m.id)}" title="${h.escapeHtml(m.name)}">${h.icon(on ? 'check' : kindIcon[m.kind] ?? 'fileVideo')}<span>${h.escapeHtml(m.name)}</span></button>`;
    }).join('');
    const lengths = AUTO_LENGTHS.map((n) => [n, n ? h.t('autoVideo.seconds', { n }) : h.t('autoVideo.fitAll'), n ? 'clock' : 'tlFit']);
    const music = [['', h.t('autoVideo.noMusic')], ...MUSIC.map((m) => [m.id, `${lang === 'ko' ? m.ko : m.en} · ${m.bpm} BPM`])];
    h.root.innerHTML = h.frame({
      glyph: 'autoVideo', title: h.t('autoVideo.title'),
      body: `<div class="editor auto-video">
        <div class="row muted">${h.icon('info')}<span>${h.escapeHtml(h.t('autoVideo.blurb'))}</span></div>
        ${h.row('mediaLibrary', h.t('autoVideo.media'), `<span class="auto-media-head"><button class="button small" data-video="allMedia" title="${h.escapeHtml(h.t('autoVideo.allMedia'))}">${h.icon(all ? 'close' : 'check')}<span>${h.escapeHtml(all ? h.t('autoVideo.noneMedia') : h.t('autoVideo.allMedia'))}</span></button><span class="muted">${h.escapeHtml(h.t('autoVideo.chosen', { count: d.media.length, total: items.length }))}</span></span>`)}
        <div class="auto-media">${chips}</div>
        ${h.row('sparkles', h.t('autoVideo.style'), segments(h, 'style', AUTO_STYLES.map((s) => [s.id, h.t(`autoVideo.style.${s.id}`), s.icon]), d.style))}
        ${h.row('info', '', `<span class="muted">${h.escapeHtml(h.t(`autoVideo.styleNote.${d.style}`))}</span>`, h.t(`autoVideo.styleNote.${d.style}`))}
        ${h.row('clock', h.t('autoVideo.length'), segments(h, 'length', lengths, d.length))}
        ${h.row('music', h.t('autoVideo.music'), fieldSelect(h, 'music', music, d.music, h.t('autoVideo.music')).replace('data-icon="speech"', 'data-icon="music"'))}
        ${h.row('textTitle', h.t('autoVideo.titleText'), `<input type="text" data-video-field="title" value="${h.escapeHtml(d.title)}" placeholder="${h.escapeHtml(h.t('autoVideo.titlePlaceholder'))}" aria-label="${h.escapeHtml(h.t('autoVideo.titleText'))}" />`)}
        <div class="row muted">${h.icon('plus')}<span>${h.escapeHtml(h.t('autoVideo.newTabNote'))}</span></div>
      </div>`,
      foot: `<span class="grow"></span>${h.button('close', h.t('common.cancel'), 'close')}${h.button('autovideo-go', h.t('autoVideo.make'), 'autoVideo', 'primary', '', `data-video="go" ${d.media.length ? '' : 'disabled'}`)}`,
    });
    h.ready();
  },
  click(target, event, h) {
    const d = h.state.draft;
    const what = target.dataset.video;
    if (what === 'go' && d.media.length) return h.close({ media: [...d.media], style: d.style, length: d.length, music: d.music || null, title: d.title.trim() });
    if (what === 'media') { const id = target.dataset.value; d.media = d.media.includes(id) ? d.media.filter((x) => x !== id) : [...d.media, id]; h.render(); }
    if (what === 'allMedia') { const items = h.P().media ?? []; d.media = d.media.length === items.length ? [] : items.map((m) => m.id); h.render(); }
    if (what === 'style') { d.style = target.dataset.value; h.render(); }
    if (what === 'length') { d.length = Number(target.dataset.value); h.render(); }
    return undefined;
  },
  input(target, event, h) { if (target.dataset.videoField === 'title') h.state.draft.title = target.value; },
  change(target, event, h) {
    if (target.dataset.videoField === 'title') h.state.draft.title = target.value;
    if (target.dataset.videoField === 'music') h.state.draft.music = target.value;
  },
};

export const VIDEO_POPUPS = {
  export: exportPopup, newvideo: newVideoPopup, tts: ttsPopup, captionscript: captionScriptPopup, rendering: renderingPopup, missing: missingPopup, share: sharePopup, autovideo: autoVideoPopup,
  ...AI_POPUPS, // ai (automatic captions, translation, script, title, AI progress) and Settings › AI
  ...BACKGROUND_POPUPS, // background: the custom background editor
  ...FORM_POPUPS, // form: the questions a command asks before it starts
  ...PRINT_POPUPS, // print: the print window (printer, page setup, laid-out preview)
};

// ───────────────────────── Settings › Video

export function videoSettingsHtml(h) {
  const st = h.s();
  const t = h.t;
  const sel = (key, options) => h.select('data-select', key, options, st[key], t(`video.${key}`));
  const section = (glyph, title) => `<h3 class="settings-section">${h.icon(glyph)}<span>${h.escapeHtml(title)}</span></h3>`;
  return [
    section('clapper', t('video.newVideos')),
    h.row(ASPECTS[st.defaultAspect]?.icon ?? 'aspectWide', t('video.defaultAspect'), sel('defaultAspect', ASPECT_IDS.map((id) => [id, `${id} — ${t(`aspect.${id}`)}`]))),
    h.row('clock', t('video.defaultFps'), h.segmented('defaultFps', FRAME_RATES.map((f) => [f, `${f}`]), st.defaultFps)),
    h.row('fileImage', t('video.imageSeconds'), sel('imageSeconds', IMAGE_SECONDS.map((n) => [n, t('video.seconds', { n })]))),
    h.row('textTitle', t('video.textSeconds'), h.numberField('textSeconds', st.textSeconds, 1, 30, 1, ' s', t('video.textSeconds'))),
    h.row('trCross', t('video.transitionSeconds'), h.numberField('transitionSeconds', st.transitionSeconds, 0.2, 3, 0.1, ' s', t('video.transitionSeconds'))),
    section('playhead', t('video.editing')),
    h.toggle('snapTimeline', t('video.snapTimeline'), 'magnet'),
    h.toggle('rippleDelete', t('video.rippleDelete'), 'rippleDelete'),
    h.toggle('showWaveforms', t('video.showWaveforms'), 'waveform'),
    h.toggle('showFilmstrips', t('video.showFilmstrips'), 'filmStrip'),
    h.row('save', t('video.autoSaveMinutes'), sel('autoSaveMinutes', AUTOSAVE_MINUTES.map((n) => [n, n ? t('video.minutes', { n }) : t('video.off')]))),
    h.row('play', t('video.previewQuality'), h.segmented('previewQuality', PREVIEW_QUALITIES.map((q) => [q, t(`video.quality.${q}`)]), st.previewQuality)),
    section('exportVideo', t('video.exportDefaults')),
    h.row('fileVideo', t('video.exportFormat'), h.segmented('exportFormat', EXPORT_FORMATS.map((f) => [f.id, f.ext.toUpperCase()]), st.exportFormat)),
    h.row('aspectWide', t('video.exportResolution'), sel('exportResolution', RESOLUTIONS.map((r) => [r, `${r}p`]))),
    h.row('sparkles', t('video.exportQuality'), h.segmented('exportQuality', QUALITIES.map((q) => [q, t(`export.quality.${q}`)]), st.exportQuality)),
  ].join('');
}
