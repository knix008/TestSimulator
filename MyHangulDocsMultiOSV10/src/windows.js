// The windows of the program, by name. On the desktop each is a window of its own (winbridge.js opens it
// and dialogwindow.js draws in it); in a browser it is a layer over the page. What a window needs of the
// program goes through `host`, so that it is the same in both.
import { T } from './i18n.js';
import { useWindows, runInWindow } from './ui/winbridge.js';

/** kind → { title, width, height, load, and how the window behaves } */
export const WINDOWS = {
  password: { title: () => T('문서 암호', 'Password'), width: 460, height: 240, load: () => import('./windows/small.js').then((m) => m.password) },
  about: { title: () => T('프로그램 정보', 'About'), width: 520, height: 520, load: () => import('./windows/small.js').then((m) => m.about) },
  shortcuts: { title: () => T('바로 가기 키', 'Keyboard shortcuts'), width: 860, height: 640, fixed: true, load: () => import('./windows/small.js').then((m) => m.shortcuts) },
  tutorialAsk: { title: () => T('튜토리얼', 'Tutorial'), width: 620, height: 330, load: () => import('./windows/small.js').then((m) => m.tutorialAsk) },
  settings: { title: () => T('설정', 'Settings'), width: 1040, height: 660, fixed: true, load: () => import('./windows/settings.js').then((m) => m.settings) },
  convert: { title: () => T('여러 파일 변환', 'Convert files'), width: 780, height: 600, fixed: true, load: () => import('./windows/convert.js').then((m) => m.convert) },
  print: { title: () => T('인쇄', 'Print'), width: 1180, height: 780, fixed: true, resizable: true, load: () => import('./windows/print.js').then((m) => m.print) },
  equation: { title: () => T('수식 편집기', 'Equation editor'), width: 940, height: 640, fixed: true, resizable: true, load: () => import('./windows/equation.js').then((m) => m.equation) },
  chart: { title: () => T('차트', 'Chart'), width: 980, height: 660, fixed: true, resizable: true, load: () => import('./windows/chart.js').then((m) => m.chart) },
  symbols: { title: () => T('문자표', 'Symbols'), width: 780, height: 600, fixed: true, load: () => import('./windows/symbols.js').then((m) => m.symbols) },
  hanja: { title: () => T('한자로 바꾸기', 'Hanja'), width: 560, height: 480, fixed: true, load: () => import('./windows/hanja.js').then((m) => m.hanja) },
  macro: { title: () => T('매크로', 'Macros'), width: 860, height: 600, fixed: true, resizable: true, load: () => import('./windows/macro.js').then((m) => m.macro) },
};

/** What the windows ask of the program when they are drawn in its own page. */
const inPage = {
  settings: () => globalThis.__app.settings,
  update: (patch) => globalThis.__app.set(patch),
  /** → { value, data } */
  engine: async (method, args = {}, bytes = null) => (await import('./engine.js')).ask(method, args, bytes),
  notify: (text, kind) => globalThis.__app.notice(text, kind),
};

export async function openWindow(kind, params = {}) {
  const w = WINDOWS[kind];
  if (useWindows()) return runInWindow(kind, params, { title: w.title(), width: w.width, height: w.height, resizable: w.resizable, fixed: w.fixed });
  return (await w.load())(params, inPage, w);
}
