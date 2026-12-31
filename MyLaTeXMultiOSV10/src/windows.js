// The windows of the program, by name. On the desktop each is a window of its own (winbridge.js opens it
// and dialogwindow.js draws in it); in a browser it is a layer over the page. What a window needs of the
// program goes through `host`, so that it is the same in both.
import { T } from './i18n.js';
import { useWindows, runInWindow } from './ui/winbridge.js';
import { resizableNext } from './ui/dialog.js';

/** kind → { title, width, height, load, and how the window behaves } */
export const WINDOWS = {
  about: { title: () => T('프로그램 정보', 'About'), width: 540, height: 520, load: () => import('./windows/small.js').then((m) => m.about) },
  shortcuts: { title: () => T('바로 가기 키', 'Keyboard shortcuts'), width: 900, height: 660, fixed: true, resizable: true, load: () => import('./windows/small.js').then((m) => m.shortcuts) },
  tutorialAsk: { title: () => T('튜토리얼', 'Tutorial'), width: 620, height: 330, load: () => import('./windows/small.js').then((m) => m.tutorialAsk) },
  settings: { title: () => T('설정', 'Settings'), width: 1120, height: 720, fixed: true, resizable: true, load: () => import('./windows/settings.js').then((m) => m.settings) },
  print: { title: () => T('인쇄', 'Print'), width: 1180, height: 780, fixed: true, resizable: true, load: () => import('./windows/print.js').then((m) => m.print) },
  symbols: { title: () => T('문자표', 'Symbols'), width: 780, height: 600, fixed: true, resizable: true, load: () => import('./windows/symbols.js').then((m) => m.symbols) },
  newproject: { title: () => T('새 문서', 'New document'), width: 1040, height: 680, fixed: true, resizable: true, load: () => import('./windows/tex.js').then((m) => m.newproject) },
  table: { title: () => T('표', 'Table'), width: 980, height: 680, fixed: true, resizable: true, load: () => import('./windows/tex.js').then((m) => m.table) },
  formula: { title: () => T('수식 편집기', 'Formula editor'), width: 1100, height: 740, fixed: true, resizable: true, modeless: true, load: () => import('./windows/formula.js').then((m) => m.formula) },
  fonts: { title: () => T('글꼴', 'Fonts'), width: 960, height: 660, fixed: true, resizable: true, load: () => import('./windows/fonts.js').then((m) => m.fonts) },
  source: { title: () => T('문헌', 'Source'), width: 900, height: 560, fixed: true, resizable: true, load: () => import('./windows/tex.js').then((m) => m.source) },
  versions: { title: () => T('이전 버전', 'Earlier version'), width: 960, height: 680, fixed: true, resizable: true, load: () => import('./windows/tex.js').then((m) => m.versions) },
};

/** What the windows ask of the program when they are drawn in its own page. */
const inPage = {
  settings: () => globalThis.__app.settings,
  update: (patch) => globalThis.__app.set(patch),
  /** → { value, data } */
  engine: async (method, args = {}, bytes = null) => (await import('./engine.js')).ask(method, args, bytes),
  /** The formula editor puts its formula into the document. */
  formula: (answer) => globalThis.__app.putFormula(answer),
  notify: (text, kind) => globalThis.__app.notice(text, kind),
};

export async function openWindow(kind, params = {}, { onOpen } = {}) {
  const w = WINDOWS[kind];
  if (useWindows()) return runInWindow(kind, params, { title: w.title(), width: w.width, height: w.height, resizable: w.resizable, fixed: w.fixed, modeless: w.modeless, onOpen });
  const draw = await w.load(); resizableNext(w.resizable); return draw(params, inPage, w);
}
