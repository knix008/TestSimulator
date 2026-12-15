// Keyboard shortcuts: the keys the main window answers (app.js) and the list Settings › Shortcuts and
// Help show. One table, so the two never disagree.
//   [key, shift, command]  — with Ctrl (⌘ on macOS)
export const CTRL_SHORTCUTS = [
  ['n', false, 'new'], ['o', false, 'open'], ['s', false, 'save'], ['s', true, 'saveAs'], ['e', false, 'exportVideo'], ['i', false, 'importMedia'], ['r', false, 'recent'],
  ['z', false, 'undo'], ['y', false, 'redo'], ['z', true, 'redo'], ['x', false, 'cut'], ['c', false, 'copy'], ['v', false, 'paste'], ['d', false, 'duplicate'], ['a', false, 'selectAll'],
  ['b', false, 'split'], ['t', false, 'addText'], ['=', false, 'tlZoomIn'], ['+', false, 'tlZoomIn'], ['-', false, 'tlZoomOut'], ['0', false, 'tlFit'],
  [',', false, 'settings'], ['l', true, 'language'], ['b', true, 'shuffleBackground'], ['h', true, 'startPage'], ['!', true, 'leftPanel'], ['1', true, 'leftPanel'],
  ['@', true, 'rightPanel'], ['2', true, 'rightPanel'], ['j', false, 'bottomPanel'], ['q', false, 'exit'], ['delete', false, 'rippleDelete'],
  ['t', true, 'newTab'], ['w', false, 'closeProject'], ['tab', false, 'nextTab'], ['tab', true, 'prevTab'],
];
/**  [key, shift, command] — without Ctrl, when no text field has the focus. */
export const PLAIN_SHORTCUTS = [
  [' ', false, 'playPause'], ['k', false, 'playPause'], ['s', false, 'split'], ['delete', false, 'delete'], ['backspace', false, 'delete'], ['delete', true, 'rippleDelete'],
  ['home', false, 'skipStart'], ['end', false, 'skipEnd'], ['arrowleft', false, 'frameBack'], ['arrowright', false, 'frameForward'], ['arrowleft', true, 'secondBack'], ['arrowright', true, 'secondForward'],
  ['m', false, 'markerAdd'], ['n', false, 'snapTimeline'], ['b', false, 'blade'], ['f', false, 'fullscreenPreview'], ['l', false, 'loopPlay'], ['escape', false, 'clearSelection'],
  ['f1', false, 'about'], ['f11', false, 'tutorial'], ['f2', false, 'renameClip'],
];

/** The list shown to the user: [keys, label key]. */
export const SHORTCUT_LIST = [
  ['Space / K', 'action.playPause'], ['Home / End', 'action.skipStart'], ['← / →', 'action.frameStep'], ['Shift+← / →', 'action.secondStep'], ['L', 'action.loopPlay'], ['F', 'action.fullscreenPreview'],
  ['S / Ctrl+B', 'action.split'], ['Delete', 'action.delete'], ['Shift+Delete', 'action.rippleDelete'], ['M', 'action.markerAdd'], ['N', 'action.snapTimeline'], ['B', 'blade.title'], ['F2', 'action.renameClip'],
  ['Ctrl+N', 'action.new'], ['Ctrl+O', 'action.open'], ['Ctrl+S', 'action.save'], ['Ctrl+Shift+S', 'action.saveAs'], ['Ctrl+E', 'action.exportVideo'], ['Ctrl+I', 'action.importMedia'],
  ['Ctrl+R', 'action.recent'], ['Ctrl+Z', 'action.undo'], ['Ctrl+Y / Ctrl+Shift+Z', 'action.redo'], ['Ctrl+X', 'action.cut'], ['Ctrl+C', 'action.copy'], ['Ctrl+V', 'action.paste'],
  ['Ctrl+Alt+C / Ctrl+Alt+V', 'style.keys'], ['Ctrl+D', 'action.duplicate'], ['Ctrl+A', 'action.selectAll'], ['Esc', 'action.clearSelection'], ['Ctrl+T', 'action.addText'], ['Ctrl+= / Ctrl+-', 'action.tlZoomIn'], ['Ctrl+0', 'action.tlFit'],
  ['shortcut.wheel', 'shortcut.tlZoom'], ['shortcut.shiftWheel', 'shortcut.tlScroll'], ['shortcut.altDrag', 'shortcut.noSnap'], ['shortcut.shiftDrag', 'shortcut.keepRatio'],
  ['Ctrl+Shift+1 / 2', 'action.leftPanel'], ['Ctrl+J', 'action.bottomPanel'], ['Ctrl+Shift+L', 'action.language'], ['Ctrl+Shift+B', 'action.shuffleBackground'],
  ['Ctrl+Shift+H', 'action.startPage'], ['Ctrl+Shift+T', 'action.newTab'], ['Ctrl+Tab / Ctrl+Shift+Tab', 'action.nextTab'], ['Ctrl+W', 'action.closeProject'], ['Ctrl+,', 'action.settings'], ['F11', 'action.tutorial'], ['F1', 'action.about'],
];
