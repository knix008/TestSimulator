// The toolbar: icon buttons in groups, split buttons with drop-downs, theme / language /
// settings / about at the right end (MyImageViewer layout). Nothing is ever clipped: the
// window's minimum width is measured from this bar (ui.js).
import { t, getLang } from '../core/i18n.js';
import { icon, flag } from './uiIcons.js';
import { COMMANDS, run, keyLabel } from './commands.js';
import { store } from '../core/store.js';
import * as menus from './menus.js';
import * as ops from './ops.js';
import { ui } from './ui.js';

// What is used all the time is one click away; its relatives sit in the ▾ of the same button, so the
// bar stays one line (the window's minimum width is this bar's width). The clipboard and Find are on
// the format bar (formatBar.js) with Link and Comment; the pen and the lines are also in the left panel's Draw Shapes tools.
const items = (...ids) => () => ids.map((id) => (id ? menuItem(id) : { separator: true }));
const GROUPS = [
  ['new', 'open', { split: 'save', menu: items('save', 'saveAs', 'saveAsFormat', null, 'exportDoc') }, 'print', 'exportDoc'],   // exportDoc: package exportdoc (File › Export…)
  ['undo', 'redo', 'formatPainter'],   // formatPainter: package text
  // New Slide ▾: the layouts for a new slide, then Layout › to change the current one (the bar stays within 1500 px)
  [{ split: 'newSlide', menu: () => [...menus.layoutItems((l, m) => ops.addSlide(l, { master: m })), { separator: true }, { label: t('cmd.layout'), icon: icon('layout'), submenu: () => menus.layoutItems((l, m) => ops.setLayout(l, undefined, m)) }] }],
  ['textBox', { id: 'shapeMenu', icon: 'shape', label: 'cmd.shape', menu: menus.shapeMenu }, { split: 'image', menu: items('image', 'icon', 'imageLibrary', 'screenshot') }, 'table', { id: 'chartMenu', icon: 'chart', label: 'cmd.chart', menu: menus.chartMenu },
    { id: 'smartMenu', icon: 'diagram', label: 'cmd.diagram', menu: menus.smartMenu }, { split: 'video', menu: items('video', 'audio', 'screenRecording') }, { split: 'line', menu: items('line', 'arrow', 'doubleArrow', 'elbow', 'curved', null, 'pen') }, 'drawTab'],   // drawTab: package draw
  [{ split: 'front', menu: items('front', 'forward', 'backward', 'back') }, { id: 'alignMenu', icon: 'alignC', label: 'cmd.align', menu: items('alignL', 'alignC', 'alignR', 'alignT', 'alignM', 'alignB', null, 'distH', 'distV') },
    { split: 'group', menu: items('group', 'ungroup', 'regroup') }, { split: 'rotateR', menu: items('rotateR', 'rotateL', 'rotateBy', null, 'flipH', 'flipV') }],
  ['rulers', 'grid', 'guides', 'snap'],   // on / off (shown pressed while on): placing things exactly
  ['designPane'],   // the Design tab: themes, colours, fonts, backgrounds as cards
  [{ split: 'addAnim', menu: items('addAnim', 'animPane', null, 'transition', 'moreTransitions') }],   // animations and slide transitions in one place (the Task Pane tabs)
  [{ split: 'playStart', play: true, menu: items('playStart', 'playCurrent', 'presenterView', 'rehearse', 'setupShow') }],
  [{ id: 'aiMenu', icon: 'ai', label: 'menu.ai', menu: () => menus.menubarDefs().find((m) => m.id === 'ai').items() }, 'commandSearch'],   // Find a command: a pop-up under the button (user rule 2026-12-05: not on the title bar)
];

function menuItem(id) {
  const c = COMMANDS[id];
  return { label: t(c.label), icon: icon(c.icon), shortcut: keyLabel(c.key), disabled: c.when ? !c.when() : false, action: () => run(id) };
}

function tip(btn, label, key) {
  btn.title = key ? `${label} (${keyLabel(key)})` : label;
}

function dropdown(btn, items) {
  const r = btn.getBoundingClientRect();
  btn.classList.add('is-open');
  // the menu opens on mousedown; the click that follows the release must not reach the
  // document (ContextMenu closes on any document click) — otherwise the menu only shows
  // while the button is held down
  btn.addEventListener('click', (e) => e.stopPropagation(), { once: true });
  ContextMenu.show(r.left, r.bottom + 2, typeof items === 'function' ? items() : items, { onHide: () => btn.classList.remove('is-open') });
}

export function buildToolbar() {
  const bar = document.getElementById('toolbar');
  bar.innerHTML = '';
  GROUPS.forEach((g, gi) => {
    if (gi) bar.appendChild(Object.assign(document.createElement('div'), { className: 'toolbar-sep' }));
    const wrap = document.createElement('div');
    wrap.className = 'tb-group';
    for (const spec of g) {
      if (typeof spec === 'string') wrap.appendChild(cmdButton(spec));
      else if (spec.split) {
        const main = cmdButton(spec.split);
        main.classList.add('split-main');
        if (spec.play) { main.classList.add('play'); main.innerHTML = `${icon('play')}<span class="tb-label" data-l10n="menu.show">${t('menu.show')}</span>`; }
        const arrow = document.createElement('button');
        arrow.type = 'button';
        arrow.className = `toolbar-btn split-arrow doc-only${spec.play ? ' play' : ''}`;
        arrow.innerHTML = icon('caret');
        arrow.title = t(COMMANDS[spec.split].label);
        arrow.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); dropdown(arrow, spec.menu); });
        wrap.append(main, arrow);
      } else {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'toolbar-btn doc-only';
        b.id = `tb-${spec.id}`;
        b.innerHTML = icon(spec.icon);
        tip(b, t(spec.label));
        b.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); dropdown(b, spec.menu); });
        wrap.appendChild(b);
      }
    }
    bar.appendChild(wrap);
  });
  bar.appendChild(Object.assign(document.createElement('div'), { className: 'toolbar-spacer' }));
  // right end: theme (next | list), language, settings, about
  const right = document.createElement('div');
  right.className = 'tb-group ow-toolbar-end';
  const theme = document.createElement('button');
  theme.type = 'button'; theme.className = 'toolbar-btn'; theme.id = 'tb-theme';
  theme.innerHTML = icon('theme');
  tip(theme, t('cmd.nextTheme'));
  theme.addEventListener('click', () => ui.nextUiTheme());
  const caret = document.createElement('button');
  caret.type = 'button'; caret.className = 'toolbar-btn caret-btn'; caret.id = 'tb-theme-list';
  caret.innerHTML = icon('caret');
  tip(caret, t('cmd.uiTheme'));
  // the theme picker panel (MyUMLMaker style): stays open while themes are tried
  caret.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); import('./themePicker.js').then((m) => m.openThemePicker(caret)); });
  const lang = document.createElement('button');
  lang.type = 'button'; lang.className = 'toolbar-btn'; lang.id = 'tb-lang';
  const other = getLang() === 'ko' ? 'en' : 'ko';
  lang.innerHTML = flag(other);
  tip(lang, other === 'en' ? 'English' : '한국어');
  lang.addEventListener('click', () => ui.setLanguage(other));
  right.append(theme, caret, lang, cmdButton('settings'), cmdButton('about'));
  bar.appendChild(right);
  updateToolbar();
}

function cmdButton(id) {
  const c = COMMANDS[id];
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'toolbar-btn';
  if (c.when) b.classList.add('doc-only');
  b.id = `tb-${id}`;
  b.dataset.cmd = id;
  b.innerHTML = icon(c.icon);
  tip(b, t(c.label), c.key);
  b.addEventListener('mousedown', (e) => e.preventDefault());   // keep text selection while editing
  b.addEventListener('click', () => run(id));
  return b;
}

/** Enable / disable / check the buttons from the command state. */
export function updateToolbar() {
  for (const b of document.querySelectorAll('#toolbar [data-cmd]')) {
    const c = COMMANDS[b.dataset.cmd];
    const ok = !c.when || c.when();
    b.classList.toggle('is-disabled', !ok);
    b.setAttribute('aria-disabled', ok ? 'false' : 'true');
    if (c.checked) b.classList.toggle('active', !!c.checked());
  }
  void store;
}
