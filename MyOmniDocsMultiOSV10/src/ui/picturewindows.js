// The gallery of picture styles: an outline, corners, a shadow, a glow or a reflection in one go. In the
// browser a dialog in the page, on the desktop a window of its own (dialogwindow.js). → its id or null.
import { openDialog } from './dialog.js';
import { escapeHtml as e } from './dom.js';
import { t } from '../i18n.js';
import { useWindows, runInWindow } from './winbridge.js';
import { lookStyle } from '../editor/picturelook.js';

/** What a style sets (a picture without one). */
export const STYLE_FIELDS = { border: '', form: '', radius: 0, shadow: '', shadowDist: 0, glow: '', glowSize: 0, reflection: 0 };
export const PICTURE_STYLES = {
  plain: {},
  line: { border: '0.75pt solid #5f6b7a' },
  frame: { border: '5pt solid #20252c' },
  print: { border: '7pt solid #ffffff', shadow: '#9aa3ae', shadowDist: 2 },
  double: { border: '4pt double #7a5230' },
  dashed: { border: '1.5pt dashed #2f6fb7' },
  soft: { form: 'round', radius: 8 },
  softShadow: { form: 'round', radius: 8, shadow: '#8b95a1', shadowDist: 4 },
  lifted: { shadow: '#7d8792', shadowDist: 6 },
  card: { border: '0.75pt solid #d5dae0', form: 'round', radius: 6, shadow: '#b3bac2', shadowDist: 2 },
  oval: { form: 'oval' },
  medal: { border: '4pt solid #c79a3b', form: 'oval' },
  glow: { form: 'round', radius: 6, glow: '#4a90d9', glowSize: 7 },
  warm: { glow: '#f0a63a', glowSize: 8 },
  mirror: { reflection: 35 },
  mirrorSoft: { form: 'round', radius: 8, reflection: 35 },
};

const SIZE = { width: 620, height: 580 };
export async function openPictureStyles(params) {
  const result = useWindows() ? await runInWindow('picturestyles', params, { title: t('cmd.pictureStyles'), ...SIZE, fixed: true }) : await renderPictureStyles(params);
  return typeof result === 'string' && PICTURE_STYLES[result] ? result : null;
}

// A small landscape, drawn here.
const SCENE = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="88" height="58" viewBox="0 0 88 58"><path fill="#9ccbe8" d="M0 0h88v58H0z"/><circle cx="68" cy="14" r="7" fill="#ffe08a"/><path fill="#5c8f6b" d="M0 40l22-20 18 16 14-11 34 27v6H0z"/><path fill="#3f6f52" d="M0 48l30-8 58 12v6H0z"/></svg>')}`;

export async function renderPictureStyles({ style = '' } = {}) {
  let picked = PICTURE_STYLES[style] ? style : 'plain';
  const tile = ([id, x]) => {
    const css = Object.entries(lookStyle(x, [66, 43.5], { wrap: 'front', align: '', dist: 0 })).map(([k, v]) => `${k}:${v}`).join(';');
    const name = e(t(`pictureStyle.${id}`));
    return `<button type="button" class="tbl-tile ${id === picked ? 'on' : ''}" data-style-id="${id}" aria-pressed="${id === picked}" title="${name}"><span class="pic-sample"><img alt="" src="${SCENE}" style="${e(css)}"></span><span>${name}</span></button>`;
  };
  const result = await openDialog({
    id: 'picturestyles', title: t('cmd.pictureStyles'), icon: 'pictureStyles', width: SIZE.width, height: SIZE.height, className: 'objects-dialog',
    body: `<div class="tbl-tiles pic-tiles" role="listbox" aria-label="${e(t('cmd.pictureStyles'))}">${Object.entries(PICTURE_STYLES).map(tile).join('')}</div>`,
    buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
    onMount: (box, close) => {
      box.addEventListener('click', (event) => {
        const button = event.target.closest('[data-style-id]');
        if (!button) return;
        picked = button.dataset.styleId;
        for (const b of box.querySelectorAll('[data-style-id]')) { b.classList.toggle('on', b === button); b.setAttribute('aria-pressed', String(b === button)); }
      });
      box.addEventListener('dblclick', (event) => { if (event.target.closest('[data-style-id]')) close('ok'); });
    },
  });
  return result === 'ok' ? picked : null;
}
