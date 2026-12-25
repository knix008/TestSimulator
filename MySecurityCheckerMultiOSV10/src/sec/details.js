// One finding in full: what it means, what to do, the evidence, the standards it touches; and what the
// AI says about it. Drawn in the right panel and in a window of its own (dialogs/findings.js).
import { api } from '../core.js';
import { ctx, attempt, aiInUse } from '../context.js';
import { L, getLanguage } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as e } from '../ui/dom.js';
import { iconButton, textButton } from '../ui/formkit.js';
import { clipboardWrite, openExternal } from '../platform/native.js';
import { STATUSES, STATUS_ICONS, confidenceName, fullTime, standardsOf, statusName } from '../format.js';
import { severityMark, scoreHtml } from './parts.js';
import { richHtml } from './richtext.js';
import * as act from './actions.js';

let names = {}; let namesIn = '';
/** Names of the standards in the language in use, fetched once. */
export async function standardNames() {
  if (namesIn !== getLanguage()) { const language = getLanguage(); names = Object.fromEntries((await api('standards', { language })).map((s) => [s.id, s.name])); namesIn = language; }
  return names;
}
export const idLink = (id) => (/^CVE-/.test(id) ? `https://nvd.nist.gov/vuln/detail/${id}` : /^GHSA-/.test(id) ? `https://github.com/advisories/${id}` : `https://osv.dev/vulnerability/${encodeURIComponent(id)}`);
const cweLink = (cwe) => `https://cwe.mitre.org/data/definitions/${/\d+/.exec(cwe)?.[0]}.html`;
const link = (url, words) => `<button type="button" class="link-button" data-url="${e(url)}" title="${e(url)}">${e(words)}</button>`;
const part = (glyph, name, body, more = '') => (body ? `<section class="d-part"><h4>${icon(glyph)}<span class="grow">${e(name)}</span>${more}</h4>${body}</section>` : '');
const lines = (text) => `<p>${e(text).replace(/\n/g, '<br>')}</p>`;

export function detailsHtml(f) {
  const safe = (f.refs ?? []).filter((u) => /^https?:\/\//.test(u)).slice(0, 12);
  return `<article class="details" data-finding-id="${f.id}"><header>${severityMark(f.severity)}${f.score ? `<span class="badge" title="CVSS">CVSS ${f.score.toFixed(1)}</span>` : ''}<span class="badge" title="${L('얼마나 확실한지', 'How certain')}">${e(confidenceName(f.confidence))}</span>${f.kev ? `<span class="badge kev">${icon('flag')}${L('실제 악용 중', 'Exploited in the wild')}</span>` : ''}${f.epss ? `<span class="badge" title="${L('30일 안에 악용될 확률 (EPSS)', 'Chance of exploitation within 30 days (EPSS)')}">EPSS ${(f.epss * 100).toFixed(1)}%</span>` : ''}${f.source === 'ai' ? `<span class="badge">${icon('ai')}${L('AI가 찾음 — 확인 필요', 'Found by AI — verify')}</span>` : ''}</header>
    <h3>${e(f.title)}</h3><div class="d-place">${icon('place')}<code>${e(f.location)}</code>${act.hasCode(f) ? iconButton('open-code', 'source', L('코드 열기', 'Open the code')) : ''}${iconButton('copy-place', 'copy', L('위치 복사', 'Copy the location'))}</div>
    <div class="d-status" role="radiogroup" aria-label="${L('상태', 'Status')}">${STATUSES.map((s) => `<button type="button" class="status-${s} ${f.status === s ? 'on' : ''}" data-status="${s}" role="radio" aria-checked="${f.status === s}" title="${e(statusName(s))}">${icon(STATUS_ICONS[s])}<span>${e(statusName(s))}</span></button>`).join('')}</div>
    ${f.note ? `<p class="answer-note">${e(f.note)}</p>` : ''}${textButton('note', 'notes', f.note ? L('메모 고치기…', 'Edit the note…') : L('메모 쓰기…', 'Write a note…'))}
    ${part('info', L('무슨 문제인가', 'What it means'), richHtml(f.detail))}
    ${part('check', L('어떻게 고치나', 'What to do'), richHtml(f.fix))}
    ${part('search', L('근거', 'Evidence'), f.evidence ? `<pre tabindex="0">${e(f.evidence)}</pre>` : '', iconButton('copy-evidence', 'copy', L('근거 복사', 'Copy the evidence')))}
    ${part('source', L('코드에서 쓰는 곳', 'Where the code uses it'), f.params?.use ? (f.params.use === '-' ? lines(L('이 라이브러리를 불러 쓰는 코드를 찾지 못했습니다. 다른 라이브러리를 거쳐 쓰일 수 있으므로 업데이트는 하되, 급한 정도는 낮게 볼 수 있습니다.', 'No code that loads this library was found. It may still be used through another library: update it, but it is less urgent.')) : `<p><code>${e(f.params.use)}</code></p>`) : '')}
    ${part('question', L('버전만으로 판단했습니다', 'Judged by the version alone'), f.params?.backport ? lines(L(`이 서비스는 ${f.params.backport}에서 설치한 것이고, 서비스가 알려 준 버전만 보고 찾았습니다. 배포판은 버전 번호를 바꾸지 않고 고치기도 하므로, 설치된 패키지가 최신인지 확인하세요.`, `The service comes from ${f.params.backport}, and only the version it announces was compared. Distributions often repair a fault without changing that number: check that the installed package is up to date.`)) : '')}
    ${part('hyperlink', L('번호와 참고 자료', 'Identifiers and references'), [f.cwe ? link(cweLink(f.cwe), f.cwe) : '', ...(f.ids ?? []).map((id) => link(idLink(id), id)), ...safe.map((u) => link(u, u.replace(/^https?:\/\//, '').slice(0, 60)))].filter(Boolean).join(''))}
    ${part('standard', L('관련 규정·표준', 'Standards'), standardsOf(f).length ? `<div class="codes">${standardsOf(f).map(([id, codes]) => `<b>${e(names[id] ?? id)}</b><span>${e(codes.join(', '))}</span>`).join('')}</div>` : '')}
    <p class="muted d-rule">${e(f.rule)}</p></article>`;
}
/** Several chosen: how many, and one status for all. */
export const severalHtml = (list) => `<article class="details"><h3>${L(`${list.length}개를 골랐습니다`, `${list.length} findings chosen`)}</h3><p class="muted">${L('상태를 누르면 모두에 적용됩니다.', 'A status applies to all of them.')}</p><div class="d-status">${STATUSES.map((s) => `<button type="button" class="status-${s}" data-status="${s}" title="${e(statusName(s))}">${icon(STATUS_ICONS[s])}<span>${e(statusName(s))}</span></button>`).join('')}</div>${textButton('note', 'notes', L('메모 쓰기…', 'Write a note…'))}</article>`;
/** A scan with nothing chosen in it. */
export const scanHtml = (s) => `<article class="details"><h3>${e(s.name)}</h3>${s.state === 'running' ? '' : `<p>${scoreHtml(s.score)}</p>`}<p class="muted">${e(fullTime(s.started))}</p><p class="muted">${L('발견 항목을 고르면 의미와 고치는 방법이 나옵니다.', 'Choose a finding to see what it means and how to fix it.')}</p></article>`;

/** Clicks in what detailsHtml or severalHtml drew. list(): the findings meant. */
export function wireDetails(box, list) {
  box.addEventListener('click', attempt(async (event) => {
    const url = event.target.closest('[data-url]')?.dataset.url;
    if (url) { await openExternal(url); return; }
    const l = list();
    if (!l.length) return;
    const status = event.target.closest('[data-status]')?.dataset.status;
    if (status) { await act.judge(l, status); return; }
    const a = event.target.closest('[data-act]')?.dataset.act;
    if (a === 'note') await act.editNote(l);
    if (a === 'open-code') await act.openCode({ finding: l[0].id });
    if (a === 'copy-place') { await clipboardWrite(l[0].location); ctx.notify('success', L('복사했습니다', 'Copied'), null, 2); }
    if (a === 'copy-evidence') { await clipboardWrite(l[0].evidence); ctx.notify('success', L('복사했습니다', 'Copied'), null, 2); }
  }));
}

// ───────────────────────── the AI

const talks = new Map(); // "f:1" or "s:1" → [{ role, text }]
const busy = new Map(); // the same key → what is being asked
const notes = new Map(); // fingerprint + language → the engine's notes
const keyOf = (f) => (f ? `f:${f.id}` : ctx.data ? `s:${ctx.data.scan.id}` : '');
const noteKey = (f) => `${getLanguage()}:${f.fingerprint}`;
let redraw = () => {};

const VERDICTS = () => ({ real: ['warning', L('진짜 문제로 보입니다', 'Looks like a real problem'), 'confirmed'], false: ['shieldBad', L('오탐으로 보입니다', 'Looks like a false alarm'), 'false'], unsure: ['question', L('판단하기 어렵습니다', 'Cannot tell'), ''] });
function weighHtml(n) {
  let v = { verdict: 'unsure', reason: '' };
  try { v = JSON.parse(n.text); } catch { /* an answer in another form: nothing to show */ }
  const [glyph, words, status] = VERDICTS()[v.verdict] ?? VERDICTS().unsure;
  return `<div class="verdict verdict-${e(v.verdict)}">${icon(glyph)}<b>${e(words)}</b></div>${lines(v.reason)}${status ? `<button type="button" class="small-button" data-status="${status}">${icon(STATUS_ICONS[status])}<span>${L(`"${statusName(status)}"(으)로 표시`, `Mark “${statusName(status)}”`)}</span></button>` : ''}`;
}
export function aiHtml(f) {
  const p = aiInUse();
  if (!p) return `<div class="ai-off">${icon('aiOff')}<b>${L('AI 없이 쓰고 있습니다', 'Working without AI')}</b><p class="muted">${L('모든 검사는 AI 없이 됩니다. AI를 연결하면 발견 항목의 설명, 오탐 판단, 요약, 코드 검토를 더 할 수 있습니다.', 'Every check works without it. With a connection, AI can also explain findings, weigh false alarms, write summaries and review code.')}</p>${textButton('ai-pick', 'ai', ctx.state.ai.list.length ? L('모델 고르기…', 'Choose a model…') : L('AI 연결 추가…', 'Add an AI connection…'))}</div>`;
  if (!ctx.data) return `<p class="panel-quiet">${L('검사 결과를 열면 그 내용에 대해 물어볼 수 있습니다.', 'Open a result to ask about it.')}</p>`;
  const key = keyOf(f);
  const wait = busy.get(key);
  const n = f ? notes.get(noteKey(f)) ?? {} : {};
  const by = (x) => `<small class="muted">${e(x.model)} · ${e(fullTime(x.at))}</small>`;
  const talk = talks.get(key) ?? [];
  const waiting = `<p class="ai-wait">${icon('sync', 'icon spin')}<span>${L('AI의 답을 기다리는 중…', 'Waiting for the AI…')}</span></p>`;
  return `<div class="ai-about">${icon(f ? 'warning' : 'scan')}<b class="ellipsis">${e(f ? f.title : act.scanTitle(ctx.data.scan))}</b></div>
    <div class="ai-buttons">${f ? textButton('explain', 'bulb', n.explain ? L('다시 설명 듣기', 'Explain again') : L('설명과 고치는 방법', 'Explain and fix')) + textButton('weigh', 'question', L('오탐인지 묻기', 'Is it real?')) : textButton('summary', 'list', ctx.data.scan.summary ? L('요약 다시 쓰기', 'Summarize again') : L('이 결과 요약', 'Summarize this result'))}</div>
    ${n.weigh ? `<section class="d-part"><h4>${icon('question')}<span class="grow">${L('오탐 판단', 'Real or not')}</span>${by(n.weigh)}</h4>${weighHtml(n.weigh)}</section>` : ''}
    ${n.explain ? `<section class="d-part"><h4>${icon('bulb')}<span class="grow">${L('설명', 'Explanation')}</span>${by(n.explain)}</h4>${richHtml(n.explain.text)}</section>` : ''}
    ${!f && ctx.data.scan.summary ? `<section class="d-part"><h4>${icon('list')}<span class="grow">${L('요약', 'Summary')}</span></h4>${richHtml(ctx.data.scan.summary)}</section>` : ''}
    ${talk.map((m) => `<div class="talk talk-${m.role}">${m.role === 'user' ? `<p>${e(m.text)}</p>` : richHtml(m.text)}</div>`).join('')}${wait ? waiting : ''}
    <p class="muted ai-care">${L('AI의 답은 틀릴 수 있습니다. 고치기 전에 확인하세요.', 'AI can be wrong. Verify before you act on it.')}</p>`;
}
/** What the engine has kept of earlier answers. */
export async function loadNotes(f) {
  if (!f || notes.has(noteKey(f))) return;
  const key = noteKey(f);
  notes.set(key, (await api('aiNotes', { id: f.id, language: getLanguage() })) ?? {});
}
async function working(key, work) {
  if (busy.has(key)) return;
  busy.set(key, true); redraw();
  try { await work(); } finally { busy.delete(key); redraw(); }
}
export const ask = (what, f) => working(keyOf(f), async () => { const key = noteKey(f); notes.set(key, await api(what === 'weigh' ? 'aiWeigh' : 'aiExplain', { id: f.id })); });
export const summary = () => working(keyOf(null), () => act.summarize(ctx.data.scan));
export function talkTo(f, text) {
  const key = keyOf(f);
  if (busy.has(key)) return Promise.resolve(false);
  const talk = [...(talks.get(key) ?? []), { role: 'user', text }];
  const before = talks.get(key) ?? [];
  talks.set(key, talk);
  return working(key, async () => {
    try { talks.set(key, [...talk, { role: 'assistant', text: await api('aiChat', { finding: f?.id, scan: ctx.data?.scan.id, talk }) }]); } catch (error) { talks.set(key, before); throw error; }
  });
}
/** Who draws when an answer arrives; returns the one before. */
export const onAiChange = (fn) => { const before = redraw; redraw = fn; return before; };
