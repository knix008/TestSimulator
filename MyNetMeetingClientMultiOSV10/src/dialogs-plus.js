// More popups: the part of the screen that is shared, the survey after a meeting (its editor, its
// form, its results), questions about the meeting so far, the boards kept on the server, the sign
// language interpreters, and two-step sign-in.
import { getLanguage, t } from './i18n.js';
import { icon } from './icons.js';
import { escapeHtml } from './ui/dom.js';
import { openPopup, confirmPopup } from './ui/popups.js';
import { qrSvg } from './ui/qr.js';
import { choicePopup, field, footButtons, promptPopup, select, sw } from './dialogs.js';
import { renderMarkdown } from './markdown.js';
import { saveText } from './meet/recorder.js';
import { tidyRegion } from './meet/share.js';

const h = escapeHtml;
const when = (ms) => new Date(ms).toLocaleString(getLanguage(), { dateStyle: 'medium', timeStyle: 'short' });
const reason = (e) => { const code = String(e?.message ?? e); return t(`error.${code}`, null, '') || code; };
const hint = (key, args = null, glyph = 'info') => `<p class="popup-hint">${icon(glyph)}<span>${h(t(key, args))}</span></p>`;
const empty = (glyph, key) => `<div class="row empty">${icon(glyph)}<span>${h(t(key))}</span></div>`;
const askDelete = (title, message) => confirmPopup({ title, message, ok: t('action.delete'), cancel: t('action.cancel'), danger: true, glyph: 'trash' });

// ───────────────────────── the shared part of the screen

/** The part after a drag from `start` to `now` (0…1): moved, drawn anew, or pulled at an edge or corner. */
export function dragRegion(was, edge, start, now) {
  let { x, y, w, h: tall } = was;
  const dx = now.x - start.x;
  const dy = now.y - start.y;
  if (edge === 'move') { x = Math.min(1 - w, Math.max(0, x + dx)); y = Math.min(1 - tall, Math.max(0, y + dy)); } else if (edge === 'new') { x = Math.min(start.x, now.x); y = Math.min(start.y, now.y); w = Math.abs(dx); tall = Math.abs(dy); } else {
    if (edge.includes('e')) w = Math.max(0.05, Math.min(1 - x, w + dx));
    if (edge.includes('s')) tall = Math.max(0.05, Math.min(1 - y, tall + dy));
    if (edge.includes('w')) { const right = x + w; x = Math.min(right - 0.05, Math.max(0, x + dx)); w = right - x; }
    if (edge.includes('n')) { const low = y + tall; y = Math.min(low - 0.05, Math.max(0, y + dy)); tall = low - y; }
  }
  return tidyRegion({ x, y, w, h: tall }) ?? { x: 0, y: 0, w: 1, h: 1 };
}

/** Picks the part by dragging on a live picture of the source; resolves with { region } (null: all of it). */
export async function regionPopup(app) {
  const share = app.session.share;
  if (!share) return null;
  const video = await share.preview();
  const ratio = (video.videoWidth || 16) / (video.videoHeight || 9);
  let region = share.region ?? { x: 0.2, y: 0.2, w: 0.6, h: 0.6 };
  let own = null;
  let raf = 0;
  const popup = openPopup({
    kind: 'share-region',
    title: t('share.regionTitle'),
    glyph: 'region',
    width: 820,
    body: `${hint('share.regionHint')}
      <div class="region-view" data-region-view style="aspect-ratio: ${ratio}; width: min(100%, calc((100vh - 250px) * ${ratio}));"><canvas></canvas><div class="region-box" data-region-box tabindex="0" role="group" aria-label="${h(t('share.region'))}">${['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map((k) => `<i data-region-edge="${k}"></i>`).join('')}<span data-region-size></span></div></div>`,
    foot: `<button class="button" data-region-all>${icon('screenShare')}<span>${h(t('share.regionAll'))}</span></button>${footButtons('action.cancel', 'share.regionUse', 'region')}`,
    onMount(el, p) {
      el.querySelector('[data-region-all]').addEventListener('click', () => p.close({ region: null }));
      el.querySelector('[data-ok]').addEventListener('click', () => p.close({ region }));
      const view = el.querySelector('[data-region-view]');
      const canvas = view.querySelector('canvas');
      const box = el.querySelector('[data-region-box]');
      if (video !== share.video) own = video;
      const place = () => {
        Object.assign(box.style, { left: `${region.x * 100}%`, top: `${region.y * 100}%`, width: `${region.w * 100}%`, height: `${region.h * 100}%` });
        el.querySelector('[data-region-size]').textContent = `${Math.round(region.w * video.videoWidth)} × ${Math.round(region.h * video.videoHeight)}`;
      };
      const draw = () => {
        if (!el.isConnected) return;
        const w = Math.round(view.clientWidth);
        const tall = Math.round(view.clientHeight);
        if (w && (canvas.width !== w || canvas.height !== tall)) { canvas.width = w; canvas.height = tall; }
        if (video.videoWidth && w) canvas.getContext('2d').drawImage(video, 0, 0, w, tall);
        raf = requestAnimationFrame(draw);
      };
      draw();
      place();
      view.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        box.focus();
        const r = view.getBoundingClientRect();
        const at = (e) => ({ x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) });
        const start = at(event);
        const was = { ...region };
        const edge = event.target.closest('[data-region-edge]')?.dataset.regionEdge ?? (event.target.closest('[data-region-box]') ? 'move' : 'new');
        const move = (e) => { region = dragRegion(was, edge, start, at(e)); place(); };
        const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); };
        addEventListener('pointermove', move);
        addEventListener('pointerup', up);
      });
      // The arrow keys move the part; with Shift they size it.
      box.addEventListener('keydown', (event) => {
        const d = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01] }[event.key];
        if (!d) return;
        event.preventDefault();
        region = dragRegion(region, event.shiftKey ? 'se' : 'move', { x: 0, y: 0 }, { x: d[0], y: d[1] });
        place();
      });
    },
    onClose() { cancelAnimationFrame(raf); if (own) own.srcObject = null; },
  });
  return popup.result;
}

// ───────────────────────── the survey after the meeting

const KINDS = ['choice', 'multi', 'rating', 'text'];
const KIND_ICONS = { choice: 'list', multi: 'check', rating: 'star', text: 'edit' };
const MAX_QUESTIONS = 20;
const hasOptions = (q) => q.kind === 'choice' || q.kind === 'multi';

/** The host's survey: shown to everyone but the hosts when they leave. Resolves with the form ({questions: []}: none). */
export function surveyEditPopup(app) {
  const now = app.session.m?.settings?.survey ?? null;
  let title = now?.title ?? '';
  let list = (now?.questions ?? []).map((q) => ({ ...q, options: [...(q.options ?? [])] }));
  if (!list.length) list = [{ kind: 'rating', text: t('survey.sample1'), options: [], required: true }, { kind: 'text', text: t('survey.sample2'), options: [], required: false }];
  const one = (q, i) => `<div class="survey-q" data-q="${i}">
      <div class="survey-q-head"><b>${i + 1}</b>${select('data-q-kind', q.kind, KINDS, (k) => t(`survey.kind.${k}`), (k) => KIND_ICONS[k], t('survey.kind'))}
        <label class="check-row"><input type="checkbox" data-q-required ${q.required ? 'checked' : ''} /><span>${h(t('survey.required'))}</span></label><span class="grow"></span>
        <button class="icon-button" data-q-up title="${h(t('survey.up'))}" aria-label="${h(t('survey.up'))}" ${i ? '' : 'disabled'}>${icon('chevronUp')}</button>
        <button class="icon-button danger" data-q-remove title="${h(t('action.delete'))}" aria-label="${h(t('action.delete'))}">${icon('trash')}</button></div>
      <input type="text" data-q-text maxlength="300" value="${h(q.text)}" placeholder="${h(t('survey.question'))}" aria-label="${h(t('survey.question'))}" />
      ${hasOptions(q) ? `<textarea data-q-options rows="3" placeholder="${h(t('survey.options'))}" aria-label="${h(t('survey.options'))}">${h(q.options.join('\n'))}</textarea>` : ''}</div>`;
  const popup = openPopup({
    kind: 'survey-edit',
    title: t('survey.editTitle'),
    glyph: 'survey',
    width: 640,
    height: 640,
    body: `${hint('survey.editHint')}
      ${field('survey', 'survey.title', `<input type="text" data-survey-title maxlength="100" value="${h(title)}" placeholder="${h(t('survey.titleHint'))}" aria-label="${h(t('survey.title'))}" />`)}
      <div data-survey-list></div>
      <button class="button small" data-q-add>${icon('plus')}<span>${h(t('survey.add'))}</span></button>
      <p class="popup-error" data-error hidden></p>`,
    foot: `${now?.questions?.length ? `<button class="button danger" data-survey-none>${icon('trash')}<span>${h(t('survey.none'))}</span></button>` : ''}${footButtons('action.cancel', 'action.apply', 'check')}`,
    onMount(el, p) {
      const box = el.querySelector('[data-survey-list]');
      const read = () => {
        title = el.querySelector('[data-survey-title]').value.trim();
        list = list.map((q, i) => {
          const row = box.querySelector(`[data-q="${i}"]`);
          return { ...q, kind: row.querySelector('[data-q-kind]').value, text: row.querySelector('[data-q-text]').value.trim(), required: row.querySelector('[data-q-required]').checked, options: row.querySelector('[data-q-options]')?.value.split('\n').map((x) => x.trim()).filter(Boolean) ?? q.options };
        });
      };
      const draw = () => { box.innerHTML = list.map(one).join(''); el.querySelector('[data-q-add]').disabled = list.length >= MAX_QUESTIONS; };
      draw();
      el.addEventListener('change', (event) => { if (event.target.matches('[data-q-kind]')) { read(); draw(); } });
      el.addEventListener('click', (event) => {
        const i = Number(event.target.closest('[data-q]')?.dataset.q ?? -1);
        if (event.target.closest('[data-q-add]')) { read(); list.push({ kind: 'choice', text: '', options: [], required: false }); draw(); box.lastElementChild.querySelector('[data-q-text]').focus(); }
        if (event.target.closest('[data-q-remove]')) { read(); list.splice(i, 1); draw(); }
        if (event.target.closest('[data-q-up]')) { read(); list.splice(i - 1, 0, list.splice(i, 1)[0]); draw(); }
        if (event.target.closest('[data-survey-none]')) p.close({ title: '', questions: [] });
        if (!event.target.closest('[data-ok]')) return;
        read();
        const bad = list.find((q) => !q.text || (hasOptions(q) && q.options.length < 2));
        const error = el.querySelector('[data-error]');
        if (!list.length || bad) { error.textContent = t(!list.length ? 'survey.needOne' : bad.text ? 'survey.needOptions' : 'survey.needText'); error.hidden = false; return; }
        p.close({ title, questions: list });
      });
    },
  });
  return popup.result;
}

/** The form a person gets after the meeting. */
export function surveyPopup(app, survey) {
  const questions = survey.form?.questions ?? [];
  const one = (q) => {
    const options = q.options ?? [];
    const body = q.kind === 'rating' ? `<div class="survey-stars" role="radiogroup" aria-label="${h(q.text)}">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-star="${n}" role="radio" aria-checked="false" title="${n}" aria-label="${n}">${icon('star')}</button>`).join('')}</div>`
      : q.kind === 'text' ? `<textarea data-answer rows="3" maxlength="2000" aria-label="${h(q.text)}"></textarea>`
        : `<div class="survey-options">${options.map((o, i) => `<label class="check-row"><input type="${q.kind === 'multi' ? 'checkbox' : 'radio'}" name="survey-${q.id}" value="${i}" /><span>${h(o)}</span></label>`).join('')}</div>`;
    return `<div class="survey-item" data-item="${q.id}" data-kind="${q.kind}"><p><b>${h(q.text)}</b>${q.required ? ` <span class="danger-text" title="${h(t('survey.required'))}">*</span>` : ''}</p>${body}</div>`;
  };
  return openPopup({
    kind: 'survey',
    title: survey.form?.title || t('survey.formTitle'),
    glyph: 'survey',
    width: 560,
    body: `${hint('survey.formHint', { title: survey.title ?? '' })}${questions.map(one).join('')}
      ${field('viewer', 'survey.anonymous', sw('data-survey-anonymous', false, 'survey.anonymous'), 'survey.anonymousTip')}
      <p class="popup-error" data-error hidden></p>`,
    foot: footButtons('survey.skip', 'survey.send', 'send'),
    onMount(el, p) {
      const stars = new Map();
      const read = (item) => {
        if (item.dataset.kind === 'rating') return stars.get(item.dataset.item);
        if (item.dataset.kind === 'text') return item.querySelector('textarea').value.trim() || undefined;
        const picked = [...item.querySelectorAll('input:checked')].map((x) => Number(x.value));
        return picked.length ? picked : undefined;
      };
      el.addEventListener('click', async (event) => {
        const star = event.target.closest('[data-star]');
        if (star) {
          const n = Number(star.dataset.star);
          stars.set(star.closest('[data-item]').dataset.item, n);
          for (const b of star.parentElement.children) { b.classList.toggle('on', Number(b.dataset.star) <= n); b.setAttribute('aria-checked', String(Number(b.dataset.star) === n)); }
          return;
        }
        const ok = event.target.closest('[data-ok]');
        if (!ok) return;
        const values = {};
        for (const item of el.querySelectorAll('[data-item]')) { const v = read(item); if (v !== undefined) values[item.dataset.item] = v; }
        const error = el.querySelector('[data-error]');
        const missing = questions.find((q) => q.required && !(q.id in values));
        if (missing) { error.textContent = t('survey.missing', { text: missing.text }); error.hidden = false; return; }
        ok.disabled = true;
        try {
          await app.session.surveyAnswer(survey.ticket, values, el.querySelector('[data-survey-anonymous]').checked);
          app.notify('success', t('survey.thanks'));
          p.close(true);
        } catch (e) { error.textContent = reason(e); error.hidden = false; } finally { ok.disabled = false; }
      });
    },
  }).result;
}

/** One question's answers, counted: [label, how many] rows, and the mean of a rating. */
export function countAnswers(q, answers) {
  const values = answers.map((a) => a.values?.[q.id]).filter((v) => v !== undefined && v !== null);
  if (q.kind === 'text') return { values, rows: [], mean: 0 };
  const rows = q.kind === 'rating' ? [5, 4, 3, 2, 1].map((n) => [`${n}★`, values.filter((v) => v === n).length]) : (q.options ?? []).map((o, i) => [o, values.filter((v) => v.includes(i)).length]);
  return { values, rows, mean: q.kind === 'rating' && values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0 };
}

/** The answers of a meeting's surveys, counted; with the file of each. */
export function surveyResultsPopup(app, { code, server = '', hostKey = '' }) {
  let runs = null;
  const question = (q, answers) => {
    const { values, rows, mean } = countAnswers(q, answers);
    if (q.kind === 'text') return `<ul class="survey-texts">${values.map((v) => `<li>${h(v)}</li>`).join('') || '<li class="muted">—</li>'}</ul>`;
    return `${mean ? ` <small class="muted">${h(t('survey.mean', { n: mean.toFixed(1) }))}</small>` : ''}${rows.map(([label, n]) => { const pct = values.length ? Math.round((n / values.length) * 100) : 0; return `<div class="survey-bar"><span>${h(label)}</span><span class="poll-bar"><i style="width:${pct}%"></i></span><span class="poll-pct">${pct}% (${n})</span></div>`; }).join('')}`;
  };
  const body = () => {
    if (!runs) return empty('hourglass', 'survey.loading');
    if (!runs.length) return empty('survey', 'survey.noResults');
    return runs.map((r, i) => `<section class="page-card" data-run="${h(r.id)}"><h3>${icon('survey')}<span>${h(r.form?.title || r.title || r.code)}</span><small class="muted">${h(when(r.at))}</small><span class="grow"></span>
        <button class="button small" data-run-save="${i}">${icon('csvFile')}<span>${h(t('survey.save'))}</span></button>
        <button class="icon-button danger" data-run-delete="${i}" title="${h(t('action.delete'))}" aria-label="${h(t('action.delete'))}">${icon('trash')}</button></h3>
        <p class="muted">${h(t('survey.count', { n: r.answers?.length ?? 0 }))}</p>
        ${(r.form?.questions ?? []).map((q) => `<div class="survey-result"><b>${h(q.text)}</b>${question(q, r.answers ?? [])}</div>`).join('')}</section>`).join('');
  };
  openPopup({
    kind: 'survey-results',
    title: t('survey.resultsTitle'),
    glyph: 'survey',
    width: 680,
    height: 600,
    body: `<div data-survey-runs>${body()}</div>`,
    foot: `<button class="button" data-survey-again>${icon('refresh')}<span>${h(t('survey.again'))}</span></button><span class="grow"></span><button class="button primary" data-action="close">${icon('check')}<span>${h(t('action.close'))}</span></button>`,
    onMount(el) {
      const box = el.querySelector('[data-survey-runs]');
      const ask = async (remove = '') => {
        try { runs = (await app.session.surveyResults({ address: server || app.session.conn.address, code, hostKey, remove })).runs ?? []; box.innerHTML = body(); } catch (e) { box.innerHTML = `<p class="popup-error">${h(reason(e))}</p>`; }
      };
      ask();
      el.addEventListener('click', async (event) => {
        if (event.target.closest('[data-survey-again]')) ask();
        const saved = event.target.closest('[data-run-save]');
        if (saved) { const r = runs[Number(saved.dataset.runSave)]; const path = await saveText(`﻿${r.csv}`, `survey-${r.code}.csv`); if (path) app.notify('success', t('notice.saved', { path })); }
        const gone = event.target.closest('[data-run-delete]');
        if (gone && await askDelete(t('survey.deleteTitle'), t('survey.deleteAsk'))) ask(runs[Number(gone.dataset.runDelete)].id);
      });
    },
  });
}

// ───────────────────────── questions about the meeting so far

export function askPopup(app) {
  const s = app.session;
  const samples = ['ai.sample1', 'ai.sample2', 'ai.sample3'];
  const body = () => s.answers.map((a) => `<div class="ask-item"><div class="ask-q">${icon('user')}<span>${h(a.question)}</span></div>
      <div class="ask-a">${a.done ? `<div class="markdown">${renderMarkdown(a.text)}</div><small class="muted">${h(t(a.engine === 'ai' ? 'ai.byAi' : 'ai.builtin'))}${a.error ? ` · ${h(t('summary.aiFailed'))}` : ''}</small>` : `<span class="muted">${h(t('ai.working'))}</span>`}</div></div>`).join('')
    || `<div class="ask-start"><p class="muted">${h(t('ai.start'))}</p>${samples.map((k) => `<button class="button small" data-ask-sample="${h(t(k))}">${icon('sparkles')}<span>${h(t(k))}</span></button>`).join('')}</div>`;
  openPopup({
    kind: 'ask',
    title: t('ai.title'),
    glyph: 'sparkles',
    width: 620,
    height: 560,
    className: 'ask-popup',
    body: `<div class="ask-list" data-ask-list>${body()}</div><div class="ask-compose"><textarea data-ask-text rows="2" maxlength="500" placeholder="${h(t('ai.placeholder'))}" aria-label="${h(t('ai.placeholder'))}" autofocus></textarea><button class="button primary" data-ask-send>${icon('send')}<span>${h(t('ai.send'))}</span></button></div>`,
    onMount(el, p) {
      const list = el.querySelector('[data-ask-list]');
      const input = el.querySelector('[data-ask-text]');
      const draw = () => { list.innerHTML = body(); list.scrollTop = list.scrollHeight; };
      const send = (text) => { if (!text.trim() || !s.inMeeting) return; s.askMeeting(text.trim(), getLanguage()); input.value = ''; draw(); input.focus(); };
      p.result.then(app.onSession('answer', draw));
      p.result.then(app.onSession('phase', () => { if (!s.inMeeting) p.close(null); }));
      draw();
      el.addEventListener('click', (event) => {
        const sample = event.target.closest('[data-ask-sample]');
        if (sample) send(sample.dataset.askSample);
        if (event.target.closest('[data-ask-send]')) send(input.value);
      });
      input.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); send(input.value); } });
    },
  });
}

// ───────────────────────── the boards kept on the server

export function boardsPopup(app, { canDraw = null } = {}) {
  const s = app.session;
  const tool = (name, b, glyph, key, cls = '') => `<button class="icon-button ${cls}" data-board-act="${name}" data-board="${b.id}" title="${h(t(key))}" aria-label="${h(t(key))}">${icon(glyph)}</button>`;
  const row = (b) => `<div class="server-row" data-board-row="${b.id}"><span class="meeting-when">${icon('whiteboard')}<b>${h(b.name)}</b><small class="muted">${h(t('boards.info', { pages: b.pages, items: b.items, at: when(b.at) }))}${b.mine ? (b.shared ? ` · ${h(t('boards.shared'))}` : '') : ` · ${h(b.by)}`}</small></span>
      <button class="button small primary" data-board-act="open" data-board="${b.id}" ${!canDraw || canDraw() ? '' : 'disabled'}>${icon('folderOpen')}<span>${h(t('boards.open'))}</span></button>
      ${b.mine ? `${tool('over', b, 'save', 'boards.over')}${tool('share', b, 'sharing', b.shared ? 'boards.unshare' : 'boards.share', b.shared ? 'active' : '')}${tool('rename', b, 'rename', 'action.rename')}${tool('delete', b, 'trash', 'action.delete', 'danger')}` : ''}</div>`;
  openPopup({
    kind: 'boards',
    title: t('boards.title'),
    glyph: 'whiteboard',
    width: 660,
    height: 520,
    body: `${hint('boards.hint')}
      <div class="home-code"><span class="search-box">${icon('save')}<input type="text" data-board-name maxlength="80" placeholder="${h(t('boards.name'))}" aria-label="${h(t('boards.name'))}" value="${h(s.title || '')}" /></span><button class="button primary" data-board-act="new">${icon('save')}<span>${h(t('boards.save'))}</span></button></div>
      <p class="popup-error" data-error hidden></p><div data-boards>${empty('hourglass', 'boards.loading')}</div>`,
    foot: `<span class="grow"></span><button class="button" data-action="close">${icon('close')}<span>${h(t('action.close'))}</span></button>`,
    onMount(el, p) {
      const error = el.querySelector('[data-error]');
      const draw = () => { el.querySelector('[data-boards]').innerHTML = s.boards.map(row).join('') || empty('whiteboard', 'boards.none'); };
      const list = async () => { await s.boardsList(); draw(); };
      const work = {
        new: async () => { await s.boardSave(el.querySelector('[data-board-name]').value.trim() || t('wb.title')); app.notify('success', t('boards.saved')); await list(); },
        over: async (b) => { await s.boardSave(b.name, { id: b.id, shared: b.shared }); app.notify('success', t('boards.saved')); await list(); },
        share: async (b) => { await s.boardShare(b.id, !b.shared); await list(); },
        rename: async (b) => { const name = await promptPopup({ title: t('action.rename'), label: t('boards.name'), value: b.name, max: 80 }); if (name) { await s.boardRename(b.id, name); await list(); } },
        delete: async (b) => { if (await askDelete(t('boards.deleteTitle'), t('boards.deleteAsk', { name: b.name }))) { await s.boardDelete(b.id); await list(); } },
        open: async (b) => {
          // Something is drawn already: beside it (as new pages), or in its place.
          const mode = s.wbOps.length ? await choicePopup({ kind: 'board-mode', title: t('boards.open'), message: t('boards.modeAsk'), glyph: 'whiteboard', choices: [{ id: 'replace', label: t('boards.replace'), glyph: 'replace', danger: true }, { id: 'add', label: t('boards.add'), glyph: 'pageAdd', primary: true }] }) : 'replace';
          if (mode) { await s.boardOpen(b.id, mode); p.close(b.id); }
        },
      };
      const run = async (what, b) => { error.hidden = true; try { await what(b); } catch (e) { error.textContent = reason(e); error.hidden = false; } };
      run(list);
      el.addEventListener('click', (event) => {
        const button = event.target.closest('[data-board-act]');
        if (button && !button.disabled) run(work[button.dataset.boardAct], s.boards.find((b) => String(b.id) === button.dataset.board));
      });
    },
  });
}

// ───────────────────────── sign language interpreters (the hosts choose them)

/** Resolves with the ids (up to four), or null. */
export function signPopup(app) {
  const s = app.session;
  const now = new Set(s.m?.sign ?? []);
  const people = [...s.people.values()].filter((p) => !p.waiting && p.role !== 'viewer' && p.device !== 'phone');
  return openPopup({
    kind: 'sign-language',
    title: t('sign.title'),
    glyph: 'signLanguage',
    width: 480,
    body: `${hint('sign.hint')}<div class="survey-options">${people.map((p) => `<label class="check-row"><input type="checkbox" value="${p.id}" ${now.has(p.id) ? 'checked' : ''} /><span>${h(p.name)}</span></label>`).join('')}</div><p class="popup-error" data-error hidden></p>`,
    foot: footButtons('action.cancel', 'action.apply', 'check'),
    onMount(el, p) {
      el.querySelector('[data-ok]').addEventListener('click', () => {
        const ids = [...el.querySelectorAll('input:checked')].map((x) => Number(x.value));
        if (ids.length > 4) { const e = el.querySelector('[data-error]'); e.textContent = t('sign.max'); e.hidden = false; return; }
        p.close(ids);
      });
    },
  }).result;
}

// ───────────────────────── two-step sign-in

const codeField = () => field('password', 'twoStep.code', `<input type="text" data-code inputmode="numeric" autocomplete="one-time-code" maxlength="24" spellcheck="false" autofocus aria-label="${h(t('twoStep.code'))}" />`);

/** The one code field of a form: sends it on Enter or the button; the reason of a refusal shows here. */
function codeSubmit(el, p, send) {
  const input = el.querySelector('[data-code]');
  const error = el.querySelector('[data-error]');
  const ok = el.querySelector('[data-ok]');
  const submit = async () => {
    error.hidden = true;
    if (!input.value.trim()) { error.textContent = t('twoStep.needCode'); error.hidden = false; return; }
    ok.disabled = true;
    try { p.close(await send(input.value.trim())); } catch (e) { error.textContent = reason(e); error.hidden = false; input.select(); } finally { ok.disabled = false; }
  };
  ok.addEventListener('click', submit);
  input.addEventListener('keydown', (event) => { if (event.key === 'Enter') submit(); });
}

/** Asks for one code; resolves with what `send` gave, or null. `ok`: the key of the button's word. */
export function codePopup({ title, text, ok, glyph = 'shieldLock', send }) {
  return openPopup({
    kind: 'two-step-code',
    title,
    glyph,
    width: 460,
    body: `<p class="popup-hint">${icon('info')}<span>${h(text)}</span></p>${codeField()}<p class="popup-error" data-error hidden></p>`,
    foot: footButtons('action.cancel', ok, glyph),
    onMount: (el, p) => codeSubmit(el, p, send),
  }).result;
}

/** The codes to keep for when the phone is gone: each works once. */
function recoveryPopup(app, codes) {
  const text = codes.join('\n');
  return openPopup({
    kind: 'two-step-recovery',
    title: t('twoStep.recoveryTitle'),
    glyph: 'key',
    width: 480,
    body: `${hint('twoStep.recoveryHint', null, 'warning')}<div class="recovery-codes" data-recovery>${codes.map((c) => `<code>${h(c)}</code>`).join('')}</div>`,
    foot: `<button class="button" data-recovery-save>${icon('save')}<span>${h(t('action.save'))}</span></button><button class="button" data-recovery-copy>${icon('copy')}<span>${h(t('action.copy'))}</span></button><span class="grow"></span><button class="button primary" data-action="close">${icon('check')}<span>${h(t('twoStep.kept'))}</span></button>`,
    onMount(el) {
      el.querySelector('[data-recovery-copy]').addEventListener('click', () => app.copyText(text));
      el.querySelector('[data-recovery-save]').addEventListener('click', () => saveText(`${text}\n`, 'recovery-codes.txt').then((path) => { if (path) app.notify('success', t('notice.saved', { path })); }));
    },
  }).result;
}

/** Turns it on (scan, then a code), or shows what can be done once it is on. */
export async function twoStepPopup(app) {
  const s = app.session;
  if (s.account?.twoFactor) return twoStepManage(app);
  let start;
  try { start = await s.totpStart(); } catch (e) { app.notify('error', reason(e)); return null; }
  const codes = await openPopup({
    kind: 'two-step',
    title: t('twoStep.title'),
    glyph: 'shieldLock',
    width: 540,
    body: `${hint('twoStep.hint')}
      <div class="two-step"><div class="qr-box">${qrSvg(start.uri, { level: 'M', size: 190, label: t('twoStep.qr') })}</div><div><ol class="two-step-how"><li>${h(t('twoStep.step1'))}</li><li>${h(t('twoStep.step2'))}</li><li>${h(t('twoStep.step3'))}</li></ol>
        <p class="muted small">${h(t('twoStep.byHand'))}</p><code class="two-step-key" data-secret>${h((start.secret ?? '').replace(/(.{4})/g, '$1 ').trim())}</code></div></div>
      ${codeField()}<p class="popup-error" data-error hidden></p>`,
    foot: footButtons('action.cancel', 'twoStep.turnOn', 'shieldLock'),
    onMount: (el, p) => codeSubmit(el, p, async (code) => (await s.totpOn(code)).recovery ?? []),
  }).result;
  if (!codes) return null;
  app.notify('success', t('twoStep.isOn'));
  return recoveryPopup(app, codes);
}

async function twoStepManage(app) {
  const s = app.session;
  const required = s.accounts.twoFactor === 'required';
  const what = await choicePopup({
    kind: 'two-step',
    title: t('twoStep.title'),
    glyph: 'shieldLock',
    message: t(required ? 'twoStep.onRequired' : 'twoStep.onNow', { n: s.account?.recoveryLeft ?? 0 }),
    choices: [{ id: '', label: t('action.close'), glyph: 'close' }, ...(required ? [] : [{ id: 'off', label: t('twoStep.turnOff'), glyph: 'unlink', danger: true }]), { id: 'codes', label: t('twoStep.newCodes'), glyph: 'key', primary: true }],
  });
  if (what === 'codes') {
    const codes = await codePopup({ title: t('twoStep.newCodes'), text: t('twoStep.newCodesHint'), ok: 'twoStep.newCodes', glyph: 'key', send: async (code) => (await s.totpCodes(code)).recovery ?? [] });
    if (codes) await recoveryPopup(app, codes);
  }
  if (what === 'off') {
    const done = await codePopup({ title: t('twoStep.turnOff'), text: t('twoStep.offHint'), ok: 'twoStep.turnOff', glyph: 'unlink', send: async (code) => { await s.totpOff(code); return true; } });
    if (done) app.notify('info', t('twoStep.isOff'));
  }
  return null;
}
