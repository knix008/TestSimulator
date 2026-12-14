// The slide show's right-click menu (the app context menu, never the webview's): navigation,
// last viewed, go to slide, custom shows, see all slides, zoom, pointer options (laser, pen,
// highlighter, eraser, ink colours, show / hide ink), screen (black / white), subtitles, help.
// Used by the inline show (launch.js) and the audience window (showPage.js); labels come
// translated from the main window (launch.js showLabels()).
import { dfPointerItems } from '../designfile/showExtras.js';   // package designfile
import { ttsMenuItems } from '../tts/narration.js';   // package tts
const PEN_COLORS = ['#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#00c7be', '#007aff', '#5856d6', '#af52de', '#ffffff', '#000000'];
const HL_COLORS = ['#ffeb3b', '#7cfc00', '#00e5ff', '#ff80ab', '#ffab40'];
const sw = (c) => `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="${c}" stroke="#8888" stroke-width="1"/></svg>`;
const ic = (body) => `<svg viewBox="0 0 24 24">${body}</svg>`;
const I = {
  next: ic('<path d="M9 5l7 7-7 7" fill="none" stroke="#3b82f6" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>'),
  prev: ic('<path d="M15 5l-7 7 7 7" fill="none" stroke="#3b82f6" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>'),
  last: ic('<path d="M10 7L5 12l5 5" fill="none" stroke="#a855f7" stroke-width="2.2" stroke-linecap="round"/><path d="M5 12h9a5 5 0 0 1 0 10" fill="none" stroke="#a855f7" stroke-width="2.2" stroke-linecap="round"/>'),
  goto: ic('<rect x="3" y="5" width="18" height="13" rx="2" fill="#dbeafe" stroke="#3b82f6" stroke-width="1.5"/><path d="M9 11h6m-2-2 2 2-2 2" fill="none" stroke="#3b82f6" stroke-width="1.8" stroke-linecap="round"/>'),
  custom: ic('<rect x="2" y="6" width="9" height="7" rx="1" fill="#22c55e"/><rect x="13" y="6" width="9" height="7" rx="1" fill="#f59e0b"/><path d="M4 17h16" stroke="#64748b" stroke-width="2" stroke-linecap="round"/>'),
  all: ic('<rect x="3" y="4" width="7" height="6" rx="1" fill="#22c55e"/><rect x="14" y="4" width="7" height="6" rx="1" fill="#3b82f6"/><rect x="3" y="14" width="7" height="6" rx="1" fill="#f59e0b"/><rect x="14" y="14" width="7" height="6" rx="1" fill="#a855f7"/>'),
  zoom: ic('<circle cx="10" cy="10" r="6" fill="#e0f2fe" stroke="#06b6d4" stroke-width="2"/><path d="M14.5 14.5L20 20" stroke="#06b6d4" stroke-width="2.6" stroke-linecap="round"/><path d="M7 10h6M10 7v6" stroke="#06b6d4" stroke-width="1.8"/>'),
  laser: ic('<circle cx="12" cy="12" r="5" fill="#ef4444"/><circle cx="12" cy="12" r="9" fill="none" stroke="#fca5a5" stroke-width="2"/>'),
  pen: ic('<path d="M15.5 3.5l5 5L9 20H4v-5z" fill="#f97316"/>'),
  hl: ic('<path d="M14 3l6 6-8 8-6-6z" fill="#facc15"/><path d="M6 11l6 6-3 3H4v-5z" fill="#a16207"/>'),
  eraser: ic('<path d="M3 15l9-9 7 7-6 6H7z" fill="#f472b6"/><path d="M3 15l4 4" stroke="#9d174d" stroke-width="1.5"/>'),
  arrow: ic('<path d="M5 3l13 7-6 1.5L9 18z" fill="#64748b"/>'),
  erase: ic('<path d="M4 7h16M7 7l1 13h8l1-13" fill="#fecaca" stroke="#ef4444" stroke-width="1.6"/>'),
  ink: ic('<path d="M3 17c4-8 7 4 10-3s5-6 8-3" fill="none" stroke="#a855f7" stroke-width="2.4" stroke-linecap="round"/>'),
  screen: ic('<rect x="2" y="4" width="20" height="14" rx="2" fill="#111" stroke="#64748b"/>'),
  white: ic('<rect x="2" y="4" width="20" height="14" rx="2" fill="#fff" stroke="#64748b"/>'),
  subs: ic('<rect x="2" y="5" width="20" height="14" rx="2" fill="#334155"/><path d="M5 14h6M13 14h6M5 10h10" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>'),
  help: ic('<circle cx="12" cy="12" r="10" fill="#3b82f6"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.8.4-1 .9-1 1.7" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="17" r="1.2" fill="#fff"/>'),
  end: ic('<path d="M6 6l12 12M18 6L6 18" stroke="#ef4444" stroke-width="2.6" stroke-linecap="round"/>'),
  pause: ic('<rect x="6" y="5" width="4" height="14" rx="1" fill="#f59e0b"/><rect x="14" y="5" width="4" height="14" rx="1" fill="#f59e0b"/>'),
};

/** Items for ContextMenu.show(). L = labels from showLabels(). */
export function showMenuItems(engine, stop, L) {
  const d = engine.doc;
  const titleOf = (s, i) => {
    const t = (s.elements || []).find((e) => e.placeholder === 'title' && e.text)?.text;
    const txt = t ? t.paragraphs.map((p) => p.runs.map((r) => r.text).join('')).join(' ').slice(0, 50) : '';
    return `${i + 1}. ${txt || L.slide || 'Slide'}${s.hidden ? ` (${L.hiddenMark || 'hidden'})` : ''}`;
  };
  const SEP = { separator: true };
  return [
    { label: L.next, icon: I.next, action: () => engine.next() },
    { label: L.prev, icon: I.prev, action: () => engine.prev() },
    { label: L.lastViewed, icon: I.last, disabled: !engine.history.length, action: () => engine.followLink({ kind: 'lastViewed' }) },
    { label: L.goto, icon: I.goto, submenu: d.slides.map((s, i) => ({ label: titleOf(s, i), checked: i === engine.index, action: () => engine.goto(i) })) },
    ...(d.customShows?.length ? [{ label: L.customShows, icon: I.custom, submenu: d.customShows.map((cs) => ({ label: cs.name, icon: I.custom, action: () => engine.playCustomShow(cs.id, true) })) }] : []),
    { label: L.navigator, icon: I.all, action: () => engine.toggleNavigator(true) },
    { label: engine.zoomK > 1 ? L.zoomOut : L.zoomIn, icon: I.zoom, action: () => (engine.zoomK > 1 ? engine.zoomBy(0) : engine.zoomBy(2)) },
    SEP,
    { label: L.pointer, icon: I.pen, submenu: [
      { label: L.laser, icon: I.laser, checked: engine.tool === 'laser', action: () => engine.setTool('laser') },
      { label: L.pen, icon: I.pen, checked: engine.tool === 'pen', action: () => engine.setTool('pen') },
      { label: L.highlighter, icon: I.hl, checked: engine.tool === 'highlighter', action: () => engine.setTool('highlighter') },
      { label: L.eraser, icon: I.eraser, checked: engine.tool === 'eraser', action: () => engine.setTool('eraser') },
      { label: L.arrow, icon: I.arrow, checked: !engine.tool, action: () => { if (engine.tool) engine.setTool(engine.tool); } },
      SEP,
      { label: L.inkColor, icon: sw(engine.opts.penColor), submenu: PEN_COLORS.map((c) => ({ label: c, icon: sw(c), checked: engine.opts.penColor === c, action: () => engine.setPenColor(c) })) },
      { label: L.highlighterColor, icon: sw(engine.opts.highlighterColor), submenu: HL_COLORS.map((c) => ({ label: c, icon: sw(c), checked: engine.opts.highlighterColor === c, action: () => engine.setHighlighterColor(c) })) },
      { label: L.clearInk, icon: I.erase, action: () => engine.clearInk() },
      { label: L.showInk, icon: I.ink, checked: engine.inkVisible, action: () => engine.toggleInk() },
      ...dfPointerItems(engine),   // package designfile: Arrow Options, laser colour
    ] },
    { label: L.screen, icon: I.screen, submenu: [
      { label: L.black, icon: I.screen, checked: engine.mode === 'black', action: () => engine.setMode(engine.mode === 'black' ? null : 'black') },
      { label: L.white, icon: I.white, checked: engine.mode === 'white', action: () => engine.setMode(engine.mode === 'white' ? null : 'white') },
    ] },
    { label: L.subtitles, icon: I.subs, checked: !!engine.subs?.on, action: () => engine.toggleSubtitles() },
    ...ttsMenuItems(engine, L),   // package tts: narration on / off, pause, live recording
    { label: L.help, icon: I.help, action: () => engine.toggleHelp(true) },
    SEP,
    { label: L.exit, icon: I.end, danger: true, action: () => (engine.requestExit ? engine.requestExit(stop) : stop()) },   // requestExit: package designfile (exit password)
  ];
}
