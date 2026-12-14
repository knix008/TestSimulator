// Settings › Read Aloud (TTS) (package tts): on / off, engine, voice model, language, speaker
// (with Preview), speed, volume, pitch (system voices), quality, pauses, what is read, and the
// model manager (download with progress, delete, open folder).
import { t, getLang } from '../core/i18n.js';
import { h, select, numField, check, ibtn } from '../editor/controls.js';
import { icon } from '../editor/uiIcons.js';
import { confirmBox, toast } from '../editor/dialogs.js';
import * as P from '../io/platform.js';
import { ttsSettings, setTts, hasSystemVoices } from './tts.js';
import { SPEAKERS, LANG_NAMES, fmtSize, modelBytes } from './catalog.js';
import { allModels, findModel, modelStatus, deleteModel, openFolder } from './modelStore.js';
import { ensureVoice, downloadWithProgress, previewVoice } from './ttsUi.js';

const langName = (c) => (LANG_NAMES[c] ? LANG_NAMES[c][getLang() === 'en' ? 1 : 0] : c);

export function ttsSettingsRows({ srow, frow, redraw }) {
  const s = ttsSettings();
  const set = (patch, re = false) => { setTts(patch); if (re) redraw('tts'); };
  const model = findModel(s.model) || allModels()[0];
  const rows = [];
  const onBox = check('', s.on, async (v) => { set({ on: v }); if (v) { await ensureVoice(); redraw('tts'); } });
  onBox.classList.add('tts-enable');
  rows.push(srow(t('tts.enable'), t('tts.enableHint'), onBox));
  rows.push(srow(t('tts.engine'), '', select([{ value: 'neural', label: t('tts.engineNeuralVoice') }, { value: 'system', label: t('tts.engineSystem') }], s.engine, (v) => set({ engine: v }, true))));
  if (s.engine === 'neural') {
    rows.push(srow(t('tts.model'), '', select(allModels().map((m) => ({ value: m.id, label: `${m.label} · ${fmtSize(modelBytes(m))} · ${t('tts.langCount', { n: m.langs.length })}` })), model.id, (v) => set({ model: v }, true))));
    rows.push(srow(t('tts.voice'), '', select(SPEAKERS.slice(0, model.speakers || 10).map((v) => ({ value: String(v.id), label: `${getLang() === 'en' ? v.en : v.ko} (${v.code})` })), String(s.voice), (v) => set({ voice: Number(v) })),
      ibtn('ttsPreview', t('tts.preview'), () => previewVoice(), { cls: 'tts-preview' })));
  } else {
    const sel = h('select', {});
    const fill = () => {
      const vs = (window.speechSynthesis?.getVoices() || []);
      sel.innerHTML = '';
      sel.appendChild(h('option', { value: '', text: t('speech.defaultVoice') }));
      for (const v of vs) sel.appendChild(h('option', { value: v.name, text: `${v.name} (${v.lang})` }));
      sel.value = vs.some((v) => v.name === s.sysVoice) ? s.sysVoice : '';
    };
    fill();
    if (window.speechSynthesis) window.speechSynthesis.addEventListener?.('voiceschanged', fill);
    sel.addEventListener('change', () => set({ sysVoice: sel.value }));
    sel.addEventListener('keydown', (e) => e.stopPropagation());
    rows.push(srow(t('tts.voice'), hasSystemVoices() ? '' : t('speech.noSynth'), sel, ibtn('ttsPreview', t('tts.preview'), () => previewVoice(), { cls: 'tts-preview' })));
  }
  const langs = s.engine === 'neural' ? model.langs : Object.keys(LANG_NAMES);
  rows.push(srow(t('tts.language'), t('tts.languageHint'), select([{ value: 'auto', label: t('tts.langAuto') }, ...langs.map((c) => ({ value: c, label: langName(c) }))], langs.includes(s.lang) ? s.lang : 'auto', (v) => set({ lang: v }))));
  rows.push(srow(t('tts.speed'), '', numField(s.speed, { min: 0.5, max: 2, step: 0.05, decimals: 2, unit: '×', width: 150, onChange: (v) => set({ speed: v }) })));
  rows.push(srow(t('tts.volume'), '', numField(Math.round((s.volume ?? 1) * 100), { min: 0, max: 100, step: 5, unit: '%', width: 150, onChange: (v) => set({ volume: v / 100 }) })));
  if (s.engine === 'system') rows.push(srow(t('tts.pitch'), '', numField(s.pitch, { min: 0.5, max: 2, step: 0.1, decimals: 1, width: 150, onChange: (v) => set({ pitch: v }) })));
  else rows.push(srow(t('tts.quality'), t('tts.qualityHint'), select([3, 5, 8, 10].map((n) => ({ value: String(n), label: t(`tts.q${n}`) })), String(s.quality), (v) => set({ quality: Number(v) }))));
  rows.push(srow(t('tts.gap'), '', numField(s.gap, { min: 0, max: 5, step: 0.1, decimals: 1, unit: 's', width: 150, onChange: (v) => set({ gap: v }) })));
  rows.push(srow(t('tts.source'), '', select([{ value: 'notes', label: t('tts.srcNotes') }, { value: 'notesSlide', label: t('tts.srcNotesSlide') }, { value: 'slide', label: t('tts.srcSlide') }], s.source, (v) => set({ source: v }))));
  rows.push(srow(t('tts.splitBuilds'), t('tts.splitBuildsHint'), check('', s.splitBuilds, (v) => set({ splitBuilds: v }))));
  rows.push(srow(t('tts.noNotesSeconds'), t('tts.noNotesHint'), numField(s.noNotesWait, { min: 0, max: 60, step: 1, unit: 's', width: 150, onChange: (v) => set({ noNotesWait: v }) })));
  rows.push(srow(t('tts.autoDownload'), t('tts.autoDownloadHint'), check('', s.autoDownload, (v) => set({ autoDownload: v }))));
  // ── model manager ──
  rows.push(h('div', { class: 'gallery-head', text: t('tts.models') }));
  const list = h('div', { class: 'tts-models' });
  rows.push(list);
  const baseIn = h('input', { type: 'text', value: s.baseUrl || '', style: 'flex:1;min-width:220px' });
  baseIn.addEventListener('change', () => set({ baseUrl: baseIn.value.trim() || 'https://huggingface.co' }));
  baseIn.addEventListener('keydown', (e) => e.stopPropagation());
  rows.push(srow(t('tts.source.url'), t('tts.licence'), baseIn));
  for (const m of allModels()) {
    const status = h('span', { class: 'tts-model-status dlg-hint', text: '…' });
    const btns = h('span', { class: 'tts-model-btns', style: 'display:flex;gap:6px' });
    const row = h('div', { class: 'tts-model', 'data-model': m.id, style: 'display:grid;grid-template-columns:24px 1fr auto;gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid var(--border)' },
      h('span', { html: icon('ttsModel') }),
      h('div', {}, h('div', { style: 'font-weight:600', text: `${m.label}${m.id === s.model ? ` · ${t('tts.inUse')}` : ''}` }),
        h('div', { class: 'dlg-hint', text: `${fmtSize(modelBytes(m))} · ${t('tts.langCount', { n: m.langs.length })} · ${t('tts.speakers', { n: m.speakers })} · ${m.licence || ''}` }), status),
      btns);
    list.appendChild(row);
    modelStatus(m.id).then((st) => {
      row.dataset.installed = st.installed ? '1' : '0';
      status.textContent = st.installed ? t('tts.statusInstalled') : st.partial ? t('tts.statusPartial', { size: fmtSize(st.partial) }) : t('tts.statusMissing');
      // (replaceChildren writes null as the text "null": only the buttons that apply)
      btns.replaceChildren(...[
        st.installed ? null : ibtn('ttsDownload', st.partial ? t('tts.resume') : t('tts.download'), async () => { await downloadWithProgress(m.id); redraw('tts'); }, { cls: 'tts-dl-btn' }),
        st.installed || st.partial ? ibtn('trash', t('tts.delete'), async () => {
          const ok = await confirmBox(t('tts.deleteConfirm', { name: m.label }), { kind: 'warn', buttons: [{ label: t('btn.cancel'), value: false }, { label: t('tts.delete'), primary: true, value: true, icon: 'trash' }] });
          if (!ok) return;
          await deleteModel(m.id);
          toast(t('tts.deleted', { name: m.label }));
          redraw('tts');
        }, { cls: 'tts-del-btn' }) : null,
        P.isDesktop ? ibtn('folder', t('tts.openFolder'), () => openFolder(m.id), { cls: 'tts-folder-btn' }) : null,
      ].filter(Boolean));
    });
  }
  return rows;
}
