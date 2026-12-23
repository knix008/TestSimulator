// A letter written over the page (the web version; the desktop has a window for each letter).
import { createCompose } from './compose.js';
import { ctx } from '../context.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as e } from '../ui/dom.js';

export async function composeLayer(params) {
  const layer = document.createElement('div');
  layer.className = 'compose-layer';
  layer.innerHTML = `<section class="compose-frame" role="dialog" aria-label="${L('메일 쓰기', 'Writing')}"><header class="popup-head"><h2>${icon('mailNew')}<span class="compose-title">${L('새 메일', 'New message')}</span></h2><button type="button" class="window-button" data-wide title="${L('크게/작게', 'Larger or smaller')}" aria-label="${L('크게/작게', 'Larger or smaller')}">${icon('winMaximize')}</button><button type="button" class="window-button dialog-close" data-close title="${L('닫기', 'Close')}" aria-label="${L('닫기', 'Close')}">${icon('winClose')}</button></header><div class="compose-host"></div></section>`;
  document.body.append(layer);
  try {
    const compose = await createCompose(layer.querySelector('.compose-host'), params, { close: () => layer.remove(), title: (text) => { layer.querySelector('.compose-title').innerHTML = e(text || L('새 메일', 'New message')); } });
    layer.querySelector('[data-close]').onclick = () => compose.leave();
    layer.querySelector('[data-wide]').onclick = () => layer.classList.toggle('wide');
    layer.compose = compose;
    return compose;
  } catch (error) { layer.remove(); await ctx.fail(error); return null; }
}
export const openLayers = () => [...document.querySelectorAll('.compose-layer')];
