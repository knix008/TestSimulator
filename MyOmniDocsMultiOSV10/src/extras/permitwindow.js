// The permission window: what a macro wants to do to the computer, or the messages that would be sent.
// On the desktop the program itself opens it (src-tauri/src/permit.rs) and takes the answer from this
// window alone. Refuse is the answer of Enter, Esc and of closing the window.
import { openDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

const GLYPHS = { start: 'permitStart', delete: 'trash', deleteForGood: 'trash', move: 'permitMove', rename: 'permitMove', copyFolder: 'copy', attributes: 'docProps', look: 'eye', keys: 'permitKeys', mail: 'shareEmail', mailProgram: 'shareEmail' };
const DANGER = new Set(['delete', 'deleteForGood']);
/** What the macro asked to look at, where the program names it by a word. */
const SAID = { drives: 'permit.drives', folder: 'permit.systemFolder' };

/** { what, macro, document, lines: [[name, value]], files, more, run } → 'once' | 'run' | 'refuse'. */
export async function renderPermit({ what = '', macro = '', document: from = '', lines = [], files = [], more = 0, run = false } = {}) {
  const mail = what === 'mail' || what === 'mailProgram';
  const value = (name, text) => (name === 'variable' && SAID[String(text).split(' ')[0]] ? `${t(SAID[String(text).split(' ')[0]])} ${String(text).split(' ').slice(1).join(' ')}`.trim() : text);
  const by = macro ? t('permit.by', { macro, document: from }) : from;
  const answer = await openDialog({
    id: 'permit', title: t('permit.title'), icon: 'macroTrust', width: 560, className: 'permit-dialog',
    body: `<div class="permit-head">${icon(GLYPHS[what] ?? 'question', `icon big ${DANGER.has(what) ? 'danger-text' : ''}`)}<div><p><b>${escapeHtml(t(`permit.${what}`))}</b></p><p class="muted">${escapeHtml(by)}</p></div></div>
      ${lines.length ? `<dl class="permit-lines">${lines.map(([name, text]) => `<dt>${escapeHtml(t(`permit.line.${name}`))}</dt><dd>${escapeHtml(value(name, text) || '-')}</dd>`).join('')}</dl>` : ''}
      ${files.length ? `<ul class="permit-files" tabindex="0" aria-label="${escapeHtml(t('permit.files'))}">${files.map((f) => `<li>${escapeHtml(f)}</li>`).join('')}${more ? `<li class="muted">${escapeHtml(t('permit.more', { n: more }))}</li>` : ''}</ul>` : ''}
      <p class="muted permit-note">${escapeHtml(t(mail ? 'permit.mailNote' : 'permit.note'))}</p>`,
    buttons: [
      ...(run ? [{ id: 'run', label: t('permit.allowRun'), icon: 'macroRun', tip: t('permit.allowRunTip') }] : []),
      { id: 'once', label: t(mail ? 'permit.send' : 'permit.allowOnce'), icon: mail ? 'shareEmail' : 'check' },
      { id: 'refuse', label: t('permit.refuse'), icon: 'close', primary: true },
    ],
    onMount: (box) => requestAnimationFrame(() => box.querySelector('[data-dialog-button="refuse"]')?.focus()),
  });
  return answer === 'once' || (run && answer === 'run') ? answer : 'refuse';
}
