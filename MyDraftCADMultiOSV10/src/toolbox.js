// The tools in the left panel: every kind of tool under its own title, six and more to a row, each a
// picture whose name is told when the pointer rests on it. A title folds its tools away.
import { L } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, button } from './ui.js';

/** `sets`: [{ key, act, icon, name, tools: [html] }]; `pick`: the button that ends every tool. */
export function toolbox(app, { sets, pick, find }) {
  const shut = app.s.shut ?? [];
  const words = app.filter.tools ?? '';
  const part = (s) => {
    const open = !shut.includes(s.key);
    const tip = open ? L('접기', 'Fold') : L('펴기', 'Unfold');
    return `<section class="toolset" data-set="${s.key}"><h3><button type="button" data-act="${s.act}" aria-expanded="${open}" title="${esc(`${s.name} — ${tip}`)}">${icon(s.icon)}<span>${esc(s.name)}</span><small>${s.tools.length}</small>${icon('down')}</button></h3>${open ? `<div class="toolgrid">${s.tools.join('')}</div>` : ''}</section>`;
  };
  return `<div id="tools"><div class="panel-bar seek">${pick}<input type="search" id="find-tool" value="${esc(words)}" placeholder="${find}" aria-label="${find}" spellcheck="false"></div><div class="scroll"><div id="found" class="toolgrid" hidden></div><div id="toolsets">${sets.map(part).join('')}</div></div></div>`;
}
/** Shows what was found in place of the tools; null brings them back. */
export function found(app, words, list) {
  app.filter.tools = words;
  const box = $('#found');
  if (!box) return;
  box.hidden = !words;
  $('#toolsets').hidden = Boolean(words);
  box.innerHTML = !words ? '' : list.join('') || `<p class="empty">${L('맞는 도구가 없습니다.', 'No tool fits.')}</p>`;
}
/** A title was pressed: its tools go or come. */
export function toggle(app, key) { const l = app.s.shut ?? []; app.keep({ shut: l.includes(key) ? l.filter((k) => k !== key) : [...l, key] }); }
/** The set with a tool is unfolded and the tool in sight. */
export function reveal(app, key, again, act) {
  if ((app.s.shut ?? []).includes(key)) { toggle(app, key); again(); }
  $(`#tools [data-set="${key}"] [data-act="${act}"]`)?.scrollIntoView({ block: 'nearest' });
}
/** Marks the button of the tool at work. */
export function mark(act) { for (const b of document.querySelectorAll('#tools .btn.tool')) b.classList.toggle('on', b.dataset.act === act); }
export const tile = (act, g, name, tip) => button(act, g, name, { cls: 'tool', text: false, tip });
