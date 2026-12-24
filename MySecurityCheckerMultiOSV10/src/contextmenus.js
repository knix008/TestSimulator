// The menus of the right mouse button for every place that has none of its own: the start page and its
// cards, the rails, the target tree, the empty parts of the screens, the panels and the bars. Findings,
// requirements, assets, rules and data sets bring their own menus (src/sec/*).
import { ctx, attempt, targetOf, scanOf } from './context.js';
import { L } from './i18n.js';
import { showMenu } from './ui/menu.js';
import { leftMenu } from './sec/left.js';
import { panelMenu } from './sidepanels.js';
import * as act from './sec/actions.js';

/** Places where the browser's text menu is wanted, or whose own menu opens. */
const OWN = 'input, textarea, [contenteditable="true"], .dialog, .menu-layer, .snackbar';

/** app: { items(ids) → menu items of commands, module(), showStart(), settings(), start(element) } */
export function installContextMenus(app) {
  const { items } = app;
  const panels = () => items(['leftPanel', 'bottomPanel', 'rightPanel', 'statusBar']);
  function startMenu(target) {
    const el = target.closest('[data-start]');
    const id = el?.dataset.start;
    const value = el?.dataset.value;
    const row = target.closest('[data-target-row]');
    const s = app.settings();
    const press = (name) => () => app.start({ dataset: { start: name } });
    const card = target.closest('[data-card]')?.dataset.card;
    const scan = id === 'open-scan' && scanOf(Number(value));
    if (scan) return act.scanItems(scan);
    if (row) return act.targetItems(targetOf(Number(row.dataset.targetRow)));
    const choice = id === 'animation' || id === 'transition' ? [{ label: L('이것으로 쓰기', 'Use this one'), icon: 'check', checked: s[id] === value, run: () => app.start(el) }, 'sep'] : [];
    const own = {
      project: items(['newProject', 'openProject', 'recentProjects', null, 'saveProject', 'saveProjectAs', 'versions', null, 'projectSettings']),
      state: items(['scanAll', 'results', 'compliance']),
      targets: [...act.newTargetItems(), 'sep', ...items(['scanHost', 'scanAll'])],
      background: [{ label: L('다른 배경으로', 'Another background'), icon: 'dice', run: press('shuffle') }, { label: s.backgroundKind === 'animated' ? L('배경 멈추기', 'Stop the background') : L('배경 움직이기', 'Move the background'), icon: s.backgroundKind === 'animated' ? 'pause' : 'play', run: press('still') }],
      transition: [{ label: L('미리 보기', 'Preview'), icon: 'play', run: press('transition-preview') }],
    }[card] ?? items(['newTarget', 'scanHost', null, 'dashboard', 'results', 'compliance']);
    const show = [['startShowState', L('보안 상태', 'Security state'), 'gauge'], ['startShowBackground', L('움직이는 배경', 'Moving background'), 'sparkles'], ['startShowTransition', L('화면 전환', 'Screen change'), 'layers']];
    const hide = show.find(([key]) => key === { state: 'startShowState', background: 'startShowBackground', transition: 'startShowTransition' }[card]);
    return [...choice, ...own, 'sep',
      ...(hide ? [{ label: L('이 카드 숨기기', 'Hide this card'), icon: 'eye', run: () => ctx.updateSettings({ [hide[0]]: false }) }] : []),
      { label: L('보일 카드', 'Cards to show'), icon: 'launcher', items: show.map(([key, name, glyph]) => ({ label: name, icon: glyph, checked: s[key] !== false, run: () => ctx.updateSettings({ [key]: s[key] === false }) })) },
      { label: L('카드 자동 정렬', 'Arrange the cards'), icon: 'autoArrange', run: press('arrange') },
      { label: L('시작 화면 설정…', 'Start page settings…'), icon: 'gear', run: press('start-settings') }];
  }
  /** The screens, away from the rows with a menu of their own. */
  function middleMenu(target) {
    const id = target.closest('[data-scan]')?.dataset.scan;
    if (id) return act.scanItems(scanOf(Number(id)));
    const t = target.closest('[data-target]')?.dataset.target;
    if (t) return act.targetItems(targetOf(Number(t)));
    const s = app.settings();
    const list = app.module() === 'results' ? [...items(['selectAll']), { label: L('촘촘하게', 'Compact rows'), icon: 'density', checked: s.density === 'compact', run: () => ctx.updateSettings({ density: s.density === 'compact' ? 'normal' : 'compact' }) }, 'sep'] : [];
    return [...items(['scan', 'newTarget', null]), ...list, ...items(['report', 'print', 'compare', 'aiSummary'])];
  }
  document.addEventListener('contextmenu', attempt(async (event) => {
    const { target } = event;
    if (!(target instanceof Element) || !target.closest('#app') || target.closest(OWN)) return;
    event.preventDefault();
    const at = { left: event.clientX, top: event.clientY };
    let list;
    if (target.closest('#start-page')) list = startMenu(target);
    else if (app.showStart()) list = items(['newTarget', 'scanHost', null, 'settings', 'about']);
    else if (target.closest('#left-pane')) list = target.closest('.project-line') ? items(['projectSettings', null, 'saveProject', 'saveProjectAs', 'versions', 'revertProject']) : [...leftMenu(target), 'sep', ...items(['leftPanel'])];
    else if (target.closest('#side-pane, #bottom-pane')) list = panelMenu(target, items);
    else if (target.closest('#rail')) list = [...items(['dashboard', 'results', 'compliance', 'assets', 'rules', 'data']), 'sep', ...panels()];
    else if (target.closest('.module')) list = middleMenu(target);
    else list = [...panels(), 'sep', ...items(['aiSettings', 'settings'])];
    if (list?.length) showMenu(list, at);
  }));
}
