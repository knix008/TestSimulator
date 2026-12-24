// Small pieces every screen draws: the severity mark, the counts, a score, a bar.
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as e } from '../ui/dom.js';
import { count, SEVERITIES, severityName, scoreTone, scoreWords, STATUS_ICONS, statusName } from '../format.js';

export const severityMark = (s, short = false) => `<span class="sev sev-${s}" title="${e(severityName(s))}"><i></i>${short ? '' : `<span>${e(severityName(s))}</span>`}</span>`;
/** The numbers of a scan, one coloured box for each severity that has any. */
export const countsHtml = (counts = {}, { all = false } = {}) => SEVERITIES.filter((s) => (all || counts[s] > 0) && (all || s !== 'info')).map((s) => `<span class="sev-count sev-${s} ${counts[s] ? '' : 'zero'}" title="${e(severityName(s))}">${count(counts[s])}</span>`).join('');
/** The same in fixed columns, so that they stand below each other in a list. */
export const countsGrid = (counts) => { const boxes = countsHtml(counts); return boxes && `<span class="counts">${boxes}</span>`; };
export const scoreHtml = (n) => (n === null || n === undefined ? '' : `<span class="score score-${scoreTone(n)}" title="${e(L(`점수 ${n} / 100 — ${scoreWords(n)}`, `Score ${n} / 100 — ${scoreWords(n)}`))}">${n}</span>`);
/** A ring that is full at 100. */
export function ringHtml(n) {
  const r = 52; const all = 2 * Math.PI * r;
  return `<div class="ring score-${scoreTone(n)}" role="img" aria-label="${e(L(`점수 ${n}`, `Score ${n}`))}"><svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="${r}"/><circle class="part" cx="60" cy="60" r="${r}" stroke-dasharray="${(all * n) / 100} ${all}" transform="rotate(-90 60 60)"/></svg><b>${n}</b><span>${e(scoreWords(n))}</span></div>`;
}
export const statusMark = (s) => `<span class="status-mark status-${s}">${icon(STATUS_ICONS[s] ?? 'dot')}<span>${e(statusName(s))}</span></span>`;

export const STATES = ['fail', 'pass', 'none', 'manual'];
export const STATE_ICONS = { fail: 'error', pass: 'check', none: 'minus', manual: 'hand' };
export const stateWords = (s) => ({ fail: L('취약', 'Fail'), pass: L('발견 없음', 'Nothing found'), none: L('점검 안 함', 'Not checked'), manual: L('사람이 확인', 'For people') })[s] ?? s;
/** How a standard stands: failed, passed and the rest as one bar. */
export function sumsBar(sums) {
  const total = STATES.reduce((n, s) => n + (sums[s] ?? 0), 0) || 1;
  const words = STATES.filter((s) => sums[s]).map((s) => `${stateWords(s)} ${sums[s]}`).join(' · ');
  return `<span class="sums" role="img" aria-label="${e(words)}" title="${e(words)}">${STATES.filter((s) => sums[s]).map((s) => `<i class="state-${s}" style="flex:${sums[s] / total}"></i>`).join('')}</span>`;
}
/** A line with a picture where a list has nothing. */
export const none = (glyph, title, detail = '', action = '') => `<div class="empty-state">${icon(glyph, 'icon')}<b>${e(title)}</b>${detail ? `<span>${e(detail)}</span>` : ''}${action ? `<div class="empty-actions">${action}</div>` : ''}</div>`;
export const command = (id, glyph, label, cls = '') => `<button type="button" class="small-button ${cls}" data-command="${id}">${icon(glyph)}<span>${e(label)}</span></button>`;
