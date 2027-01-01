// The windows of the LaTeX editor, by name. On the desktop each is a window of its own (ui/winbridge.js opens it and
// dialogwindow.js draws in it); in a browser it is a layer over the page. What a window needs of the program goes
// through `host`, so that it is the same in both.
import { T } from './i18n.js';
import { useWindows, runInWindow } from '../ui/winbridge.js';

/** kind → { title, width, height, load, modeless } */
export const WINDOWS = {
  settings: { title: () => T('LaTeX 설정', 'LaTeX settings'), width: 1000, height: 680, load: () => import('./windows/settings.js').then((m) => m.settings) },
  newproject: { title: () => T('새 LaTeX 문서', 'New LaTeX document'), width: 1040, height: 680, load: () => import('./windows/tex.js').then((m) => m.newproject) },
  table: { title: () => T('표', 'Table'), width: 980, height: 680, load: () => import('./windows/tex.js').then((m) => m.table) },
  formula: { title: () => T('수식 편집기', 'Formula editor'), width: 1100, height: 740, modeless: true, load: () => import('./windows/formula.js').then((m) => m.formula) },
  fonts: { title: () => T('글꼴', 'Fonts'), width: 960, height: 660, load: () => import('./windows/fonts.js').then((m) => m.fonts) },
  source: { title: () => T('문헌', 'Source'), width: 900, height: 560, load: () => import('./windows/tex.js').then((m) => m.source) },
  versions: { title: () => T('이전 버전', 'Earlier version'), width: 960, height: 680, load: () => import('./windows/tex.js').then((m) => m.versions) },
  preview: { title: () => T('미리보기', 'Preview'), width: 820, height: 940, modeless: true, load: () => import('./previewwindow.js').then((m) => m.previewWindow) },
};

let inPage = null;
/** What the windows ask of the program when they are drawn in its own page (desk.js). */
export const useHost = (host) => { inPage = host; };

export async function openWindow(kind, params = {}, { onOpen } = {}) {
  const w = WINDOWS[kind];
  if (useWindows()) return runInWindow('latex', { kind, params }, { title: w.title(), width: w.width, height: w.height, resizable: true, fixed: true, modeless: Boolean(w.modeless), onOpen });
  return renderLatexWindow({ kind, params }, inPage);
}
/** Draws a window where it is: in the page, or in the window that was opened for it. */
export async function renderLatexWindow({ kind, params }, host) { const w = WINDOWS[kind]; return (await w.load())(params, host, w); }
