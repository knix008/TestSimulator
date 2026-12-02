// Package online — Insert › Add-ins › Live Poll (PowerPoint's Forms / Poll Everywhere add-in):
// the insert dialog (multiple choice, quiz, word cloud, rating, open text), the poll's Task Pane
// section (question, choices + correct answers, chart, results mode, collect / reveal / reset /
// CSV / voting page) and the CSV export of the results.
import { store } from '../core/store.js';
import { t, getLang } from '../core/i18n.js';
import { makeElement, findElement } from '../core/model.js';
import { openDialog, toast } from '../editor/dialogs.js';
import { h, section, row, check, select, ibtn, numField } from '../editor/controls.js';
import { icon } from '../editor/uiIcons.js';
import * as ops from '../editor/ops.js';
import * as P from '../io/platform.js';
import { POLL_KINDS, POLL_CHARTS, normalizeAddin, tallyPoll, pollCsv } from './onlineModel.js';
import { getVoteUrl } from './addinRender.js';
import * as host from './pollHost.js';

const stop = (e) => e.stopPropagation();
const KIND_ICON = { choice: 'onlPoll', quiz: 'check', wordcloud: 'onlLorem', rating: 'icons', text: 'comment' };
const LETTERS = 'ABCDEFGHIJKL';
const frow = (label, ...ctl) => h('div', { class: 'dlg-row' }, h('label', { class: 'dlg-label', text: label }), h('div', { class: 'dlg-ctl' }, ...ctl));

/** Inserts a poll element in the middle of the slide (one undo step). */
export function insertPoll(poll = {}) {
  const S = store.doc.size;
  const w = Math.round(Math.min(S.w * 0.84, 1000)), hh = Math.round(Math.min(S.h * 0.72, w * 0.56));
  const el = normalizeAddin(makeElement('addin', { addin: 'poll', name: t('onl.poll.name'), x: Math.round((S.w - w) / 2), y: Math.round((S.h - hh) / 2 + S.h * 0.05), w, h: hh, poll: { ...poll } }));
  ops.insertElement(el, { label: t('cmd.insertPoll') });
  return el;
}

/** Insert › Add-ins › Live Poll… */
export function pollDialog() {
  if (!store.doc) return null;
  const st = { kind: 'choice', question: '', choices: `${t('onl.poll.sampleA')}\n${t('onl.poll.sampleB')}\n${t('onl.poll.sampleC')}`, correct: 0, multiple: false, chart: 'bar', scale: 5, resultsMode: 'live', showQr: true };
  const kinds = h('div', { class: 'onl-kinds', style: 'display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px' });
  const q = h('input', { type: 'text', 'data-testid': 'poll-q', placeholder: t('onl.poll.questionPh'), onkeydown: stop, oninput: (e) => { st.question = e.target.value; } });
  const ch = h('textarea', { class: 'dlg-text', 'data-testid': 'poll-choices', style: 'min-height:96px', onkeydown: stop, oninput: (e) => { st.choices = e.target.value; refreshCorrect(); } });
  ch.value = st.choices;
  const correctSel = h('select', { 'data-testid': 'poll-correct', onchange: (e) => { st.correct = Number(e.target.value); } });
  const opts = h('div');
  function refreshCorrect() {
    const list = st.choices.split('\n').map((x) => x.trim()).filter(Boolean);
    correctSel.replaceChildren(...list.map((c, i) => h('option', { value: String(i), text: `${LETTERS[i] || i + 1}. ${c}` })));
    correctSel.value = String(Math.min(st.correct, Math.max(0, list.length - 1)));
  }
  function render() {
    kinds.replaceChildren(...POLL_KINDS.map((k) => {
      const b = h('button', { type: 'button', class: `onl-kind${st.kind === k ? ' on' : ''}`, 'data-kind': k, title: t(`onl.poll.kindTip.${k}`), style: `display:flex;flex-direction:column;align-items:center;gap:4px;padding:8px 4px;border-radius:6px;border:1px solid ${st.kind === k ? 'var(--accent,#2563eb)' : 'var(--border,#cbd5e1)'};background:${st.kind === k ? 'var(--accent-soft,#2563eb22)' : 'transparent'};color:inherit;cursor:pointer`, html: `<span style="width:26px;height:26px;display:inline-flex">${icon(KIND_ICON[k])}</span><span style="font-size:12px;text-align:center">${t(`onl.poll.kind.${k}`)}</span>` });
      b.addEventListener('click', () => { st.kind = k; render(); });
      return b;
    }));
    const multi = st.kind === 'choice' || st.kind === 'quiz';
    opts.replaceChildren(
      multi ? h('div', { class: 'dlg-row top' }, h('label', { class: 'dlg-label', text: t('onl.poll.choices') }), h('div', { class: 'dlg-ctl' }, ch)) : null,
      st.kind === 'quiz' ? frow(t('onl.poll.correct'), correctSel) : null,
      multi ? frow(t('onl.poll.chart'), select(POLL_CHARTS.map((c) => ({ value: c, label: t(`onl.poll.chart.${c}`) })), st.chart, (v) => { st.chart = v; })) : null,
      multi ? frow('', check(t('onl.poll.multiple'), st.multiple, (v) => { st.multiple = v; })) : null,
      st.kind === 'rating' ? frow(t('onl.poll.scale'), select([3, 4, 5, 7, 10].map((n) => ({ value: String(n), label: `1 – ${n}` })), String(st.scale), (v) => { st.scale = Number(v); })) : null,
      frow(t('onl.poll.results'), select([{ value: 'live', label: t('onl.poll.res.live') }, { value: 'reveal', label: t('onl.poll.res.reveal') }], st.resultsMode, (v) => { st.resultsMode = v; })),
      frow('', check(t('onl.poll.showQr'), st.showQr, (v) => { st.showQr = v; })),
    );
    refreshCorrect();
  }
  render();
  const body = h('div', { class: 'dlg-form' },
    frow(t('onl.poll.type'), kinds),
    frow(t('onl.poll.question'), q),
    opts,
    h('div', { class: 'dlg-hint', text: P.isDesktop ? t('onl.poll.introDesktop') : t('onl.poll.introWeb') }));
  const ctx = openDialog({ id: 'pollinsert', title: t('cmd.insertPoll'), icon: 'onlPoll', size: 'm', body, buttons: [
    { label: t('btn.cancel'), value: null },
    { label: t('btn.insert'), primary: true, icon: 'onlPoll', id: 'poll-insert', action: () => {
      const choices = st.choices.split('\n').map((x) => x.trim()).filter(Boolean);
      if ((st.kind === 'choice' || st.kind === 'quiz') && choices.length < 2) { toast(t('onl.poll.needTwo'), { kind: 'warn' }); return false; }
      return insertPoll({ kind: st.kind, question: st.question.trim() || t(`onl.poll.defaultQ.${st.kind}`), choices: st.kind === 'choice' || st.kind === 'quiz' ? choices : ['', ''],
        correct: st.kind === 'quiz' ? [st.correct] : [], multiple: st.multiple, chart: st.chart, scale: st.scale, resultsMode: st.kind === 'quiz' && st.resultsMode === 'live' ? 'live' : st.resultsMode, showQr: st.showQr });
    } },
  ] });
  setTimeout(() => q.focus(), 50);
  return ctx.result;
}

// ── Task Pane ──
const upd = (id, label, fn, key) => { ops.updateEl(id, label, (x) => { fn(x.poll); normalizeAddin(x); }, key); host.pollEdited(id); };
export function pollSections(e) {
  const p = e.poll;
  const tl = tallyPoll(p);
  const choice = p.kind === 'choice' || p.kind === 'quiz';
  const qIn = h('input', { type: 'text', value: p.question, 'data-testid': 'poll-pane-q', onkeydown: stop, onchange: (ev) => upd(e.id, t('onl.poll.question'), (x) => { x.question = ev.target.value; }) });
  const rows = [
    row(t('onl.poll.type'), select(POLL_KINDS.map((k) => ({ value: k, label: t(`onl.poll.kind.${k}`) })), p.kind, (v) => upd(e.id, t('onl.poll.type'), (x) => { x.kind = v; if (v === 'quiz' && !x.correct.length) x.correct = [0]; }))),
    row(t('onl.poll.question'), qIn),
  ];
  if (choice) {
    p.choices.forEach((c, i) => {
      const inp = h('input', { type: 'text', value: c, 'data-testid': `poll-choice-${i}`, onkeydown: stop, onchange: (ev) => upd(e.id, t('onl.poll.choices'), (x) => { x.choices[i] = ev.target.value; }) });
      const ctl = [inp];
      if (p.kind === 'quiz') {
        const on = p.correct.includes(i);
        const b = ibtn(on ? 'check' : 'onlRemoveChoice', '', () => upd(e.id, t('onl.poll.correct'), (x) => { x.correct = x.correct.includes(i) ? x.correct.filter((k) => k !== i) : (x.multiple ? [...x.correct, i] : [i]); }), { title: t(on ? 'onl.poll.isCorrect' : 'onl.poll.markCorrect') });
        b.dataset.testid = `poll-correct-${i}`;
        if (on) b.classList.add('on');
        ctl.push(b);
      }
      if (p.choices.length > 2) ctl.push(ibtn('trash', '', () => upd(e.id, t('onl.poll.removeChoice'), (x) => { x.choices.splice(i, 1); x.correct = x.correct.filter((k) => k !== i).map((k) => (k > i ? k - 1 : k)); x.responses = []; }), { title: t('onl.poll.removeChoice') }));
      rows.push(row(`${LETTERS[i]}  ${tl.counts[i] ?? 0}`, ...ctl));
    });
    if (p.choices.length < 12) rows.push(row('', ibtn('onlAddChoice', t('onl.poll.addChoice'), () => upd(e.id, t('onl.poll.addChoice'), (x) => { x.choices.push(''); }))));
    rows.push(row(t('onl.poll.chart'), select(POLL_CHARTS.map((c) => ({ value: c, label: t(`onl.poll.chart.${c}`) })), p.chart, (v) => upd(e.id, t('onl.poll.chart'), (x) => { x.chart = v; }))));
    rows.push(row('', check(t('onl.poll.multiple'), p.multiple, (v) => upd(e.id, t('onl.poll.multiple'), (x) => { x.multiple = v; x.responses = []; }))));
  }
  if (p.kind === 'rating') rows.push(row(t('onl.poll.scale'), numField(p.scale, { min: 3, max: 10, onChange: (v) => upd(e.id, t('onl.poll.scale'), (x) => { x.scale = v; x.responses = []; }) })));
  if (p.kind === 'wordcloud') rows.push(row(t('onl.poll.maxWords'), numField(p.maxWords, { min: 1, max: 10, onChange: (v) => upd(e.id, t('onl.poll.maxWords'), (x) => { x.maxWords = v; }) })));
  rows.push(
    row(t('onl.poll.results'), select([{ value: 'live', label: t('onl.poll.res.live') }, { value: 'reveal', label: t('onl.poll.res.reveal') }], p.resultsMode, (v) => upd(e.id, t('onl.poll.results'), (x) => { x.resultsMode = v; }))),
    row('', check(t('onl.poll.revealed'), p.revealed, (v) => host.setRevealed(e.id, v))),
    row('', check(t('onl.poll.open'), p.open, (v) => upd(e.id, t('onl.poll.open'), (x) => { x.open = v; }))),
    row('', check(t('onl.poll.showQr'), p.showQr, (v) => upd(e.id, t('onl.poll.showQr'), (x) => { x.showQr = v; }))),
    row('', check(t('onl.poll.showCount'), p.showCount, (v) => upd(e.id, t('onl.poll.showCount'), (x) => { x.showCount = v; }))),
    row(t('onl.poll.answers'), h('span', { 'data-testid': 'poll-count', text: t('onl.poll.votes', { n: tl.voters }), title: t('onl.poll.votes', { n: tl.voters }) })),
  );
  const collecting = host.collectingId() === e.id;
  const actions = h('div', { class: 'ibtn-row' },
    ibtn(collecting ? 'onlStopCollect' : 'onlCollect', t(collecting ? 'onl.poll.stop' : 'onl.poll.collect'), () => toggleCollect(e.id), { title: t(collecting ? 'onl.poll.stop' : 'onl.poll.collectTip') }),
    ibtn('onlReveal', t('onl.poll.reveal'), () => host.setRevealed(e.id, !findPollNow(e.id)?.poll.revealed)),
    ibtn('onlVotePage', t('onl.poll.votePage'), () => openVotePage(), { title: t('onl.poll.votePageTip') }),
    ibtn('onlCsv', t('onl.poll.csv'), () => exportCsv([e.id])),
    ibtn('onlResetVotes', t('onl.poll.reset'), () => host.resetResults(e.id), { cls: 'danger' }));
  return [section(t('onl.poll.section'), 'onlPoll', ...rows), section(t('onl.poll.audience'), 'onlCollect', actions)];
}
const findPollNow = (id) => host.findPoll(store.doc, id);

export async function toggleCollect(id) {
  try {
    if (host.collectingId() === id) { await host.stopCollecting(); toast(t('onl.poll.stopped')); }
    else { await host.startCollecting(id); toast(t('onl.poll.collecting', { url: host.serverInfo()?.url || getVoteUrl().url }), { kind: 'ok' }); }
  } catch (err) { toast(String(err?.message || err), { kind: 'error' }); }
  import('../editor/inspector.js').then((m) => m.refreshInspector?.()).catch(() => {});
}
/** Web build: the voting page in another window (BroadcastChannel); desktop: the phone address in the browser. */
export async function openVotePage() {
  if (P.isDesktop) {
    try { const url = await host.ensureServer(); P.openExternal(url); } catch (err) { toast(String(err?.message || err), { kind: 'error' }); }
    return;
  }
  host.ensureServer();
  toast(t('onl.poll.webOnly'), { kind: 'warn' });
  window.open('vote.html?bc=1', 'msm-vote', 'width=420,height=760');
}

/** Results → CSV file (one poll, or every poll in the deck). */
export async function exportCsv(ids = null) {
  const list = host.deckPolls(store.doc).filter((x) => !ids || ids.includes(x.el.id));
  if (!list.length) { toast(t('onl.poll.none'), { kind: 'warn' }); return null; }
  const L = (k) => t(`onl.csv.${k}`);
  const csv = pollCsv(list, { slide: L('slide'), question: L('question'), type: L('type'), voter: L('voter'), answer: L('answer'), correct: L('correct'), time: L('time'), choice: L('choice'), count: L('count'), percent: L('percent'), average: L('average') });
  const name = `${(store.doc.title || t('untitled')).replace(/[\\/:*?"<>|]+/g, '_')} - ${t('onl.csv.file')}.csv`;
  const target = await P.pickSavePath(name, [{ name: 'CSV', extensions: ['csv'] }]);
  if (!target) return null;
  await P.writeFile(target, new TextEncoder().encode(csv), 'text/csv');
  toast(t('onl.poll.csvSaved'), { kind: 'ok' });
  window.__lastPollCsv = csv;   // tests
  return csv;
}
void findElement; void getLang;
