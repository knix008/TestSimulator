// Rehearse with Coach (PowerPoint Presenter Coach): runs a rehearsal slide show while a
// speech recogniser listens, shows live pace / filler feedback over the show (web / in-page
// show) and ends with a report: pace, fillers, repetitive language, reading the slides,
// inclusive language, timings per slide — plus AI tips when an AI provider is available.
import { store } from '../core/store.js';
import { t, getLang } from '../core/i18n.js';
import { escapeHtml, formatTime } from '../core/util.js';
import { plainText } from '../core/model.js';
import { icon } from '../editor/uiIcons.js';
import { h } from '../editor/controls.js';
import { openDialog, toast } from '../editor/dialogs.js';
import * as P from '../io/platform.js';
import { createRecognizer, speechSupport } from './speech.js';
import { analyzeRehearsal, paceOf, countFillers } from './coachCore.js';
import { speechLang, setProof } from './proofSettings.js';
import { langPicker, note } from './proofUi.js';
import { renderCoachHud } from './coachHud.js';

let run = null;

/** Start dialog: language and what will be measured. */
export function rehearseWithCoach() {
  if (!store.doc) return;
  const sup = speechSupport();
  let lang = speechLang('dictation');
  const body = h('div', { class: 'dlg-form' },
    h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: t('coach.lang') }), h('div', { class: 'dlg-ctl' }, langPicker(lang, (v) => { lang = v; setProof({ dictationLang: v }); }))),
    note(t('coach.intro')),
    sup.ok ? note(t(sup.engine === 'whisper' ? 'coach.engineWhisper' : 'coach.engineBrowser'), 'ok') : note(t('coach.noSpeech'), 'warn'));
  openDialog({ id: 'coach-start', title: t('cmd.rehearseCoach'), icon: 'proofCoach', size: 'm', body, buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('coach.start'), primary: true, icon: 'play', action: () => { startCoach(lang); } },
  ] });
}

export async function startCoach(lang) {
  if (run) return;
  const R = {
    lang, segments: [], interim: '', index: 0, enterAt: performance.now(), started: performance.now(), slideSeconds: {}, errors: [], unsub: null, rec: null, hud: null, timer: null, seenShow: false,
  };
  run = R;
  R.rec = createRecognizer({
    lang,
    onText: (text, final) => { if (final) { R.segments.push({ slideIndex: R.index, text: text.trim(), t: performance.now() - R.started }); R.interim = ''; } else R.interim = text; updateHud(); },
    onError: (m) => { R.errors.push(m); },
  });
  try { R.rec?.start(); } catch (e) { R.errors.push(String(e.message || e)); }
  R.unsub = await P.listenEvent('show-state', (s) => {
    if (!s || run !== R) return;
    if (s.index !== R.index) {
      const now = performance.now();
      R.slideSeconds[R.index] = (R.slideSeconds[R.index] || 0) + (now - R.enterAt) / 1000;
      R.index = s.index; R.enterAt = now;
    }
  });
  const { startShow, showActive } = await import('../show/launch.js');
  await startShow({ from: 0, rehearse: true });
  R.timer = setInterval(() => {
    if (run !== R) return;
    const on = showActive();
    if (on) { R.seenShow = true; updateHud(); return; }
    if (R.seenShow || performance.now() - R.started > 4000) finishCoach();
  }, 400);
}

function liveStats(R) {
  const text = R.segments.map((s) => s.text).join(' ');
  const words = text.split(/\s+/).filter(Boolean).length;
  const min = (performance.now() - R.started) / 60000;
  const wpm = min > 0.1 ? Math.round(words / min) : 0;
  return { wpm, pace: wpm ? paceOf(wpm) : null, fillers: countFillers(text, R.lang).reduce((a, f) => a + f.count, 0), words };
}

/** Live feedback over the in-page show (the desktop audience window is a separate window). */
function updateHud() {
  const R = run;
  if (!R) return;
  const s = liveStats(R);
  const payload = { pace: s.pace, paceText: s.wpm ? `${s.wpm} ${t('coach.wpm')} · ${t(`coach.pace.${s.pace}`)}` : t('coach.listening'), fillersText: s.fillers ? t('coach.fillersN', { n: s.fillers }) : '', interim: R.interim.slice(-60), icon: icon('proofCoach') };
  // in-page show (web) …
  const host = document.getElementById('inline-show');
  if (host) { renderCoachHud(host, payload); R.hud = host.querySelector('.coach-hud'); }
  // … and the desktop audience window (show.html listens for 'coach-hud')
  if (P.isDesktop) P.emitEvent('coach-hud', payload);
}

export function finishCoach() {
  const R = run;
  if (!R) return;
  run = null;
  clearInterval(R.timer);
  try { R.rec?.stop(); } catch { /* */ }
  try { R.unsub?.(); } catch { /* */ }
  R.hud?.remove();
  if (P.isDesktop) P.emitEvent('coach-hud', { hide: true });
  R.slideSeconds[R.index] = (R.slideSeconds[R.index] || 0) + (performance.now() - R.enterAt) / 1000;
  if (R.interim) R.segments.push({ slideIndex: R.index, text: R.interim });
  const slideTexts = store.doc.slides.map((s) => s.elements.filter((e) => e.text).map((e) => plainText(e.text)).join('\n'));
  const rep = analyzeRehearsal({ segments: R.segments, slideSeconds: R.slideSeconds, slideTexts, durationSec: (performance.now() - R.started) / 1000, lang: R.lang });
  rep.errors = R.errors;
  showReport(rep);
  return rep;
}

export const coachRunning = () => !!run;

/** The rehearsal report dialog. */
export function showReport(rep) {
  const tile = (ic, label, value, cls = '') => h('div', { class: `coach-tile ${cls}`, html: `<span class="ct-ico">${icon(ic)}</span><span class="ct-val">${escapeHtml(String(value))}</span><span class="ct-label">${escapeHtml(label)}</span>` });
  const tiles = h('div', { class: 'coach-tiles' },
    tile('clock', t('coach.time'), formatTime(rep.durationSec)),
    tile('proofCoach', t('coach.pace'), rep.wpm ? `${rep.wpm} ${t('coach.wpm')}` : '—', rep.pace || ''),
    tile('text', t('coach.words'), rep.totalWords),
    tile('proofFiller', t('coach.fillers'), rep.fillerTotal, rep.fillerTotal > 5 ? 'warn' : ''),
    tile('replaceAll', t('coach.repeats'), rep.repeats.length, rep.repeats.length ? 'warn' : ''),
    tile('slides', t('coach.reading'), rep.readingSlides.length, rep.readingSlides.length ? 'warn' : ''));
  const sec = (title, ic, content) => h('div', { class: 'coach-sec' }, h('h4', { html: `${icon(ic)}${escapeHtml(title)}` }), content);
  const parts = [tiles];
  if (rep.errors?.length && !rep.totalWords) parts.push(note(`${t('coach.noWords')}\n${rep.errors[0]}`, 'warn'));
  else if (!rep.totalWords) parts.push(note(t('coach.noWords'), 'warn'));
  if (rep.pace) parts.push(note(t(`coach.paceTip.${rep.pace}`, { wpm: rep.wpm }), rep.pace === 'good' ? 'ok' : 'warn'));
  if (rep.fillers.length) parts.push(sec(t('coach.fillers'), 'proofFiller', h('div', { class: 'proof-chips', html: rep.fillers.map((f) => `<span class="proof-chip anti">${escapeHtml(f.word)} ×${f.count}</span>`).join('') })));
  if (rep.repeats.length) parts.push(sec(t('coach.repeats'), 'replaceAll', h('div', { class: 'proof-chips', html: rep.repeats.map((f) => `<span class="proof-chip">${escapeHtml(f.phrase)} ×${f.count}</span>`).join('') })));
  if (rep.readingSlides.length) parts.push(sec(t('coach.reading'), 'slides', h('div', { class: 'dlg-hint', text: t('coach.readingTip', { list: rep.readingSlides.map((i) => i + 1).join(', ') }) })));
  if (rep.inclusive.length) parts.push(sec(t('coach.inclusive'), 'proofInclusive', h('div', { html: rep.inclusive.map((x) => `<div class="coach-incl"><b>${escapeHtml(x.found)}</b> → ${escapeHtml(x.suggest)}</div>`).join('') })));
  const table = h('table', { class: 'proof-table' }, h('thead', { html: `<tr><th>#</th><th>${escapeHtml(t('coach.time'))}</th><th>${escapeHtml(t('coach.words'))}</th><th>${escapeHtml(t('coach.wpm'))}</th><th>${escapeHtml(t('coach.fillers'))}</th><th>${escapeHtml(t('coach.reading'))}</th></tr>` }),
    h('tbody', { html: rep.perSlide.map((p) => `<tr><td>${p.index + 1}</td><td>${formatTime(Math.round(p.seconds))}</td><td>${p.words}</td><td class="${p.pace || ''}">${p.wpm || '—'}</td><td>${p.fillers}</td><td>${p.reading ? '⚠' : ''}</td></tr>`).join('') }));
  parts.push(sec(t('coach.perSlide'), 'clock', h('div', { style: 'max-height:180px;overflow:auto' }, table)));
  if (rep.transcript) parts.push(h('details', { class: 'coach-transcript' }, h('summary', { text: t('coach.transcript') }), h('div', { class: 'proof-answer', text: rep.transcript })));
  const aiBox = h('div', {});
  parts.push(aiBox);
  const ctx = openDialog({ id: 'coach-report', title: t('coach.report'), icon: 'proofCoach', size: 'l', body: h('div', { class: 'coach-report' }, ...parts), buttons: [
    { label: t('coach.aiTips'), icon: 'ai', left: true, action: async (c, btn) => { btn.disabled = true; await aiTips(rep, aiBox); btn.disabled = false; return false; } },
    { label: t('btn.copyText'), icon: 'copy', left: true, action: () => { navigator.clipboard?.writeText(reportText(rep)); toast(t('msg.copied')); return false; } },
    { label: t('btn.close'), primary: true, value: null },
  ] });
  return ctx;
}

function reportText(rep) {
  return [`${t('coach.time')}: ${formatTime(rep.durationSec)}`, `${t('coach.pace')}: ${rep.wpm} ${t('coach.wpm')}`, `${t('coach.words')}: ${rep.totalWords}`,
    `${t('coach.fillers')}: ${rep.fillers.map((f) => `${f.word}×${f.count}`).join(', ')}`, `${t('coach.repeats')}: ${rep.repeats.map((f) => `${f.phrase}×${f.count}`).join(', ')}`,
    `${t('coach.reading')}: ${rep.readingSlides.map((i) => i + 1).join(', ')}`, `${t('coach.inclusive')}: ${rep.inclusive.map((x) => `${x.found} → ${x.suggest}`).join('; ')}`,
    '', rep.transcript].join('\n');
}

async function aiTips(rep, box) {
  const { chat } = await import('../ai/ai.js');
  const { aiErrorText } = await import('./proofAi.js');
  box.replaceChildren(h('div', { class: 'proof-busy', html: `<span class="proof-spin"></span><span>${escapeHtml(t('ai.generating'))}</span>` }));
  try {
    const out = await chat([{ role: 'user', content: `You are a presentation coach. Give 5 short, concrete, encouraging tips in ${getLang() === 'ko' ? 'Korean' : 'English'} for this rehearsal. Bullet list only.
Pace: ${rep.wpm} words per minute (good is 100-165). Fillers: ${rep.fillers.map((f) => `${f.word}×${f.count}`).join(', ') || 'none'}. Repeated: ${rep.repeats.map((f) => f.phrase).join(', ') || 'none'}. Slides read aloud word for word: ${rep.readingSlides.map((i) => i + 1).join(', ') || 'none'}. Duration ${rep.durationSec}s.
Transcript (start): ${rep.transcript.slice(0, 2500)}` }]);
    box.replaceChildren(h('div', { class: 'coach-sec' }, h('h4', { html: `${icon('ai')}${escapeHtml(t('coach.aiTips'))}` }), h('div', { class: 'proof-answer', text: out.trim() })));
  } catch (e) { box.replaceChildren(note(aiErrorText(e), 'error')); }
}
