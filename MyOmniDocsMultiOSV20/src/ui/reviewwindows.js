// The window that chooses a proofreading sign and its note. In the browser a dialog in the page, on the
// desktop a window of its own (dialogwindow.js). → { sign, text } or null.
import { openDialog } from './dialog.js';
import { escapeHtml as e } from './dom.js';
import { t } from '../i18n.js';
import { useWindows, runInWindow } from './winbridge.js';
import { SIGNS, NEEDS_TEXT } from '../editor/proofsigns.js';

const SIZE = { width: 600, height: 340 };
export async function openProofSigns(params) {
  return useWindows() ? runInWindow('proofsigns', params, { title: t('cmd.proofSign'), ...SIZE, fixed: true }) : renderProofSigns(params);
}

export async function renderProofSigns({ sign = 'space', text = '' } = {}) {
  let picked = SIGNS[sign] ? sign : 'space';
  let note = text;
  const tile = ([id, [mark]]) => `<button type="button" class="tbl-tile ${id === picked ? 'on' : ''}" data-sign="${id}" aria-pressed="${id === picked}" title="${e(t(`signTip.${id}`))}"><span class="sign-mark">${e(mark)}</span><span>${e(t(`sign.${id}`))}</span></button>`;
  const result = await openDialog({
    id: 'proofsigns', title: t('cmd.proofSign'), icon: 'proofSign', width: SIZE.width, height: SIZE.height, className: 'objects-dialog',
    body: `<div class="sign-choice"><div class="tbl-tiles sign-tiles" role="listbox" aria-label="${e(t('cmd.proofSign'))}">${Object.entries(SIGNS).map(tile).join('')}</div>
      <p class="sign-tip"></p><label class="sign-note"><span></span><input type="text" data-sign-text value="${e(text)}" maxlength="500"></label></div>`,
    buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
    onMount: (box, close) => {
      const field = box.querySelector('[data-sign-text]');
      const draw = () => {
        for (const b of box.querySelectorAll('[data-sign]')) { const on = b.dataset.sign === picked; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
        box.querySelector('.sign-tip').textContent = t(`signTip.${picked}`);
        box.querySelector('.sign-note span').textContent = t(NEEDS_TEXT.includes(picked) ? 'sign.newText' : 'sign.note');
      };
      draw();
      field.addEventListener('input', () => { note = field.value; });
      field.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); note = field.value; close('ok'); } });
      box.addEventListener('click', (event) => {
        const b = event.target.closest('[data-sign]');
        if (!b) return;
        picked = b.dataset.sign;
        draw();
        if (NEEDS_TEXT.includes(picked)) field.focus();
      });
      box.addEventListener('dblclick', (event) => { if (event.target.closest('[data-sign]') && !NEEDS_TEXT.includes(picked)) close('ok'); });
    },
  });
  return result === 'ok' ? { sign: picked, text: note } : null;
}
