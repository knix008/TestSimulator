// Pictures that keep the items of the tools area apart (see icons-items.js): 24×24, stroke, currentColor.
import { registerIcons } from './icons.js';
import { label } from './icons-items.js';

const FOLDER = '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>';
const FILE = '<path d="M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v5h5"/>';
const CLOUD = '<path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 8.5a4 4 0 0 1-.5 9.5z"/>';
const TRAY = '<path d="M4 13v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6"/><path d="M4 13h4l1 2h6l1-2h4"/>';
const PANE = '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>';

export const TOOLS_ITEM_ICONS = {
  // ── find and replace, find in files
  findWhat: '<rect x="2.5" y="7" width="12" height="10" rx="2"/><path d="M5.5 12h4"/><circle cx="17.5" cy="10.5" r="3.5"/><path d="M20 13l2 2"/>',
  findWith: '<rect x="2.5" y="7" width="12" height="10" rx="2"/><path d="M5.5 12h4"/><path d="M22 12h-5.5M19 9.5L16.5 12l2.5 2.5"/>',
  findWrap: '<path d="M7 4v12"/><path d="M4 13l3 3 3-3"/><path d="M7 20h9a4 4 0 0 0 4-4V8a4 4 0 0 0-4-4h-3"/><path d="M15 2l-2 2 2 2"/>',
  findInSelection: '<rect x="3" y="4" width="14" height="11" rx="1" stroke-dasharray="2.5 2"/><circle cx="15.5" cy="15.5" r="3.5"/><path d="M18 18l3 3"/>',
  findUeSyntax: `<path d="M6 4H3.5v16H6M18 4h2.5v16H18"/>${label('UE', 7, 14.6)}`,
  findCount: `<circle cx="10" cy="10" r="7"/><path d="M15 15l5.5 5.5"/>${label('3', 8, 12.8, 10)}`,
  findMarkAll: '<rect x="3" y="4" width="8" height="5" rx="1"/><rect x="13" y="15" width="8" height="5" rx="1"/><path d="M13 6.5h8M3 17.5h8M3 12h18"/>',
  fifScope: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/><path d="M12 1.5V5M12 19v3.5M1.5 12H5M19 12h3.5"/>',
  // ── go to
  gotoMode: `<rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="M12 5v14"/>${label('L', 6.8, 14.4, 7.2)}${label('0x', 5.8, 14.2, 16.8)}`,
  gotoLine: `<path d="M12 6h9M12 12h9M12 18h9"/><path d="M2 12h6M5.5 9.5L8 12l-2.5 2.5"/>${label('n', 6, 8, 5)}`,
  gotoLineCol: `<rect x="2.5" y="6" width="19" height="12" rx="2"/>${label('12:5', 6.4, 14.3)}`,
  gotoOffset: '<rect x="3" y="9" width="18" height="10" rx="1"/><path d="M7.5 9v10M12 9v10M16.5 9v10"/><path d="M14.25 2.5v4.5M12.5 5.5l1.75 1.75L16 5.5"/>',
  // ── project symbols, projects
  symbolsKind: '<circle cx="7" cy="7" r="3.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1"/><path d="M7 13.5l4 7H3z"/><path d="M14 14h6M14 17h6M14 20h4"/>',
  projRoots: '<path d="M3 10a2 2 0 0 1 2-2h3l2 2h7a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M7 8V6.5A1.5 1.5 0 0 1 8.5 5H11l2 2h6.5A1.5 1.5 0 0 1 21 8.5V16"/>',
  // ── compare, folder compare
  cmpLeft: `${PANE}<path d="M6 9h3M6 12h3M6 15h3"/>`,
  cmpRight: `${PANE}<path d="M15 9h3M15 12h3M15 15h3"/>`,
  cmpIgnoreCase: '<path d="M2.5 16l3.5-9 3.5 9M3.8 13h4.4"/><path d="M11 10.5h2.5M11 13.5h2.5"/><path d="M18 16a2.3 2.3 0 1 1 0-4.6 2.3 2.3 0 0 1 0 4.6zM20.3 10v6"/>',
  cmpIgnoreSpace: '<circle cx="7" cy="11" r="1" fill="currentColor" stroke="none"/><circle cx="12" cy="11" r="1" fill="currentColor" stroke="none"/><circle cx="17" cy="11" r="1" fill="currentColor" stroke="none"/><path d="M4 15v3h16v-3"/><path d="M4 4l16 16"/>',
  cmpFoldSame: '<path d="M4 5h16M4 19h16"/><rect x="4" y="9" width="16" height="6" rx="1.5"/><path d="M8 12h.01M12 12h.01M16 12h.01" stroke-width="2.4"/>',
  fcFolderA: `${FOLDER}${label('A', 7, 16.4)}`,
  fcFolderB: `${FOLDER}${label('B', 7, 16.4)}`,
  // ── sort
  sortHow: '<path d="M6 4v12M3 13l3 3 3-3"/><path d="M12 6h8M12 10h6"/><circle cx="17" cy="17" r="2.5"/><path d="M17 12.5v2M17 19.5v2M12.5 17h2M19.5 17h2"/>',
  sortNumeric: `<path d="M6 4v16M3 17l3 3 3-3"/>${label('1', 7, 10, 16)}${label('9', 7, 19.5, 16)}`,
  sortNatural: `<path d="M5 4v16M2 7l3-3 3 3"/>${label('a2', 6.2, 10, 15.5)}${label('a10', 6.2, 19.5, 15.5)}`,
  sortLength: '<path d="M5 4v16M2 7l3-3 3 3"/><path d="M11 5h4M11 10h7M11 15h10"/><path d="M11 20h10M11 18v2M21 18v2"/>',
  sortUnique: '<path d="M4 7h12M4 12h12"/><path d="M4 17h12" stroke-dasharray="2 2"/><path d="M18 15l4 4M22 15l-4 4"/>',
  sortIgnoreLeading: '<circle cx="4" cy="7" r="1" fill="currentColor" stroke="none"/><circle cx="7.5" cy="7" r="1" fill="currentColor" stroke="none"/><circle cx="4" cy="12" r="1" fill="currentColor" stroke="none"/><path d="M11 7h10M8 12h13M3 17h18"/><path d="M2.5 4.5l7 5"/>',
  sortDescending: `<path d="M7 4v16M4 17l3 3 3-3"/>${label('Z', 7, 10, 16.5)}${label('A', 7, 19.5, 16.5)}`,
  sortColumn: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/><path d="M12 8v8M10 14l2 2 2-2"/>',
  // ── columns
  columnOp: '<rect x="3" y="4" width="11" height="16" rx="2"/><path d="M8.5 4v16"/><path d="M16.5 10.5l2.5 3 2.5-3"/>',
  columnAt: '<path d="M3 19h18M3 19v-3M7 19v-2M11 19v-3M15 19v-2M19 19v-3"/><path d="M12 3v10M9 10l3 3 3-3"/>',
  columnText: `<rect x="7" y="3" width="10" height="18" rx="1.5"/>${label('T', 8, 15)}`,
  columnSeparator: '<path d="M3 7h6M15 7h6M3 12h6M15 12h6M3 17h6M15 17h6"/><path d="M10.5 10h3M10.5 14h3"/>',
  columnWidth: '<path d="M4 4v16M20 4v16"/><path d="M7 12h10M10 9l-3 3 3 3M14 9l3 3-3 3"/>',
  columnStart: `<path d="M3 4v16"/>${label('1', 9, 15.5, 8.5)}<path d="M14 12h7M18 9l3 3-3 3"/>`,
  columnStep: `<path d="M3 20h5v-5h5v-5h5V5h3"/>${label('+1', 6, 9, 7.5)}`,
  columnInsert: '<path d="M5 4v16M19 4v16"/><path d="M12 8v8M8 12h8"/><path d="M9 4h6M9 20h6"/>',
  columnDelete: '<path d="M5 4v16M19 4v16"/><path d="M9 9l6 6M15 9l-6 6"/><path d="M9 4h6M9 20h6"/>',
  columnNumber: `<path d="M8 4v16M16 4v16"/>${label('1', 5, 8.5, 12)}${label('2', 5, 14, 12)}${label('3', 5, 19.5, 12)}`,
  // ── encoding
  encMode: '<rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="M12 5v14"/><path d="M5 12h4M7.5 10l1.5 2-1.5 2"/><path d="M15 12a2 2 0 1 0 2-2"/>',
  encConvert: `${label('A', 7, 10.5, 6.5)}${label('B', 7, 20.5, 17.5)}<path d="M11 6.5h4a3 3 0 0 1 3 3V12"/><path d="M15.5 10l2.5 2.5 2.5-2.5"/>`,
  encEol: `<path d="M19 3v5a3 3 0 0 1-3 3H7"/><path d="M10 8l-3 3 3 3"/>${label('CRLF', 5.6, 21)}`,
  // ── statistics
  statsScope: `${FILE}<rect x="8" y="11" width="8" height="6" stroke-dasharray="2 1.5"/>`,
  statsLines: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4.5 4v16M3 4h3M3 20h3"/>',
  statsBlankLines: '<path d="M9 6h11M9 18h11"/><path d="M9 12h11" stroke-dasharray="1.5 2.5"/><path d="M4.5 4v16M3 4h3M3 20h3"/>',
  statsWords: `<rect x="2.5" y="8" width="8.5" height="8" rx="1.5"/><rect x="13" y="8" width="8.5" height="8" rx="1.5"/>${label('ab', 5.6, 13.9, 6.75)}${label('cd', 5.6, 13.9, 17.25)}`,
  statsChars: `<rect x="5" y="4" width="14" height="16" rx="2"/>${label('A', 10, 16)}`,
  statsCharsNoSpaces: `${label('ab', 8, 11.5)}<path d="M6 15v3h12v-3"/><path d="M4 20L20 13"/>`,
  statsParagraphs: '<path d="M17 4v16M13 4v16"/><path d="M17 4h-7a4 4 0 0 0 0 8h3"/>',
  statsCjk: `<rect x="3" y="3" width="18" height="18" rx="3"/>${label('漢', 11, 16.2)}`,
  statsLongest: '<path d="M3 6h8M3 10h11M3 14h6"/><path d="M3 19h18M3 17v4M21 17v4"/>',
  statsBytes: `<rect x="2.5" y="6" width="19" height="12" rx="2"/>${label('UTF-8', 5.8, 14.2)}`,
  statsEols: '<path d="M20 3v6a3 3 0 0 1-3 3H9"/><path d="M12 9l-3 3 3 3"/><path d="M4.5 15l-.7 6M7.5 15l-.7 6M2.5 17h6M2.2 19.5h6"/>',
  // ── checksums, character map
  hashText: '<path d="M4 6h16M4 10h12M4 14h8"/><path d="M16 14l-1 7M20 14l-1 7M14 16.5h7M13.5 19h7"/>',
  charmapBlock: `<path d="M7 4H4v16h3M17 4h3v16h-3"/>${label('U+', 6.5, 14.5)}`,
  charmapInsert: `${label('Ω', 9, 15.5, 9)}<path d="M18 8v8M14 12h8"/>`,
  // ── macros, scripts
  macroStop: '<rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="12" cy="12" r="3.2"/>',
  macroCount: `<path d="M4 12a8 8 0 1 1 2.4 5.7"/><path d="M3 14l3.4 3.7L10 15"/>${label('×3', 6.6, 14.6, 13)}`,
  scriptNew: '<path d="M8 3h10a2 2 0 0 1 2 2v7"/><path d="M6 7h10v5"/><path d="M6 7v12a2 2 0 0 0 2 2h5"/><path d="M9 11h4"/><path d="M18 15v6M15 18h6"/>',
  scriptPick: '<path d="M8 3h10a2 2 0 0 1 2 2v8"/><path d="M6 7h10v6"/><path d="M6 7v10a2 2 0 0 0 2 2h4"/><path d="M15 17l3 3 3-3"/>',
  scriptRun: '<path d="M8 3h10a2 2 0 0 1 2 2v6"/><path d="M6 7h10v4"/><path d="M6 7v12a2 2 0 0 0 2 2h3"/><path d="M14 14l7 4-7 4z"/>',
  // ── user tools
  utoolRun: '<rect x="2.5" y="4" width="19" height="16" rx="2"/><path d="M10 9l6 3-6 3z"/>',
  utoolProgram: `<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 8h18"/>${label('EXE', 5.6, 16.4)}`,
  utoolArgs: '<path d="M7 5c-2 0-2 2-2 4s-1 3-2 3c1 0 2 1 2 3s0 4 2 4M17 5c2 0 2 2 2 4s1 3 2 3c-1 0-2 1-2 3s0 4-2 4"/><path d="M9.5 12h.01M12 12h.01M14.5 12h.01" stroke-width="2.4"/>',
  utoolCwd: `${FOLDER}<path d="M8 11l2.5 2-2.5 2M12 15h4"/>`,
  utoolOutput: '<rect x="2.5" y="3" width="12" height="11" rx="2"/><path d="M5.5 7l2.5 2-2.5 2"/><path d="M8 18h13M18 15l3 3-3 3"/>',
  utoolOutPanel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 14h18"/><path d="M6 17h5"/>',
  utoolOutNew: `${FILE}<path d="M8.5 12l2.5 2-2.5 2M12.5 17h3"/>`,
  utoolOutReplace: '<rect x="3" y="8" width="18" height="8" rx="1.5" stroke-dasharray="2.5 2"/><path d="M8 12h8M13 9.5l2.5 2.5-2.5 2.5"/><path d="M5 4h14M5 20h14"/>',
  utoolOutInsert: '<path d="M12 4v16M9 4h6M9 20h6"/><path d="M16.5 12h5M19 9.5v5"/><path d="M3 12h5"/>',
  utoolInput: '<rect x="8.5" y="4" width="13" height="16" rx="2"/><path d="M2 12h10M9 9l3 3-3 3"/>',
  utoolInNone: '<rect x="8.5" y="4" width="13" height="16" rx="2"/><path d="M2 12h4"/><circle cx="15" cy="12" r="3"/><path d="M12.9 14.1l4.2-4.2"/>',
  utoolInSelection: '<rect x="2.5" y="7" width="9" height="10" rx="1" stroke-dasharray="2 1.5"/><path d="M13 12h8M18 9l3 3-3 3"/>',
  utoolInDocument: '<path d="M4 3h6l4 4v14H4z"/><path d="M10 3v4h4"/><path d="M14 14h7M18 11l3 3-3 3"/>',
  utoolShell: `<rect x="2.5" y="4" width="19" height="16" rx="2"/>${label('$_', 8, 15.5)}`,
  utoolSaveFirst: '<path d="M3 4h9l3 3v9H3z"/><path d="M6 4v4h5V4"/><path d="M16 15l6 3.5-6 3.5z"/>',
  utoolReload: `${FILE}<path d="M15.5 14.5a3.5 3.5 0 1 1-1-2.5"/><path d="M15 10.5v2h-2"/>`,
  // ── smart rename, snippets
  renameOld: `<rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="6.5" cy="12" r="1.5"/>${label('abc', 6.4, 14.3, 14)}`,
  renameNew: '<rect x="2.5" y="6" width="13" height="12" rx="2"/><path d="M6 12h5"/><path d="M14 20l.6-2.6L20 12l2 2-5.4 5.4z"/>',
  renamePreview: '<path d="M3 5h10M3 9h6M3 13h4"/><circle cx="15" cy="14" r="4.5"/><path d="M18.3 17.3l3.2 3.2"/><path d="M13 14h4"/>',
  snipInsert: '<path d="M10 7.5l-5 5a2 2 0 0 0 2.8 2.8l6-6a3.4 3.4 0 0 0-4.8-4.8l-6 6"/><path d="M18 13v8M14 17h8"/>',
  snipTrigger: `<rect x="2.5" y="6" width="11" height="10" rx="2"/>${label('ab', 6.4, 13.4, 8)}<path d="M15 11h6M18.5 8.5L21 11l-2.5 2.5"/><path d="M5 20h14"/>`,
  snipFromSelection: '<rect x="2.5" y="4" width="12" height="9" rx="1" stroke-dasharray="2 1.5"/><path d="M8.5 13v6h9"/><path d="M15 16.5l2.5 2.5-2.5 2.5"/>',
  // ── remote accounts and files
  remoteUser: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M17 9h5M17 12h5M17 15h3"/>',
  remotePassword: '<rect x="2.5" y="8" width="19" height="8" rx="2"/><path d="M6.5 12h.01M10 12h.01M13.5 12h.01M17 12h.01" stroke-width="2.6"/>',
  remotePassphrase: '<circle cx="7" cy="9" r="3.5"/><path d="M9.5 11.5L15 17M13 15l1.5-1.5M15 17l1.5-1.5"/><path d="M14 21h.01M17.5 21h.01M21 21h.01" stroke-width="2.6"/>',
  remoteSavePassword: '<rect x="3" y="11" width="10" height="9" rx="1.5"/><path d="M5.5 11V8a2.5 2.5 0 0 1 5 0v3"/><path d="M15 4h4l2 2v6h-6z"/><path d="M16.5 4v2.5h3"/>',
  remoteKeyFile: '<path d="M5 3h8l5 5v4"/><path d="M5 3v18h5"/><path d="M13 3v5h5"/><circle cx="14" cy="17" r="2.5"/><path d="M16.5 17H22M20 17v2.5"/>',
  remoteStartFolder: `${FOLDER}<path d="M10 16v-5l4 1.5-4 1.5"/>`,
  remoteInsecure: '<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/><path d="M9.5 9.5l5 5M14.5 9.5l-5 5"/>',
  remoteRename: '<path d="M7 17a4 4 0 0 1-.5-8A5.5 5.5 0 0 1 17 8a3.6 3.6 0 0 1 3.5 3"/><path d="M12 21l.6-2.6L18 13l2 2-5.4 5.4z"/>',
  remoteConsole: `${CLOUD}<path d="M9 11.5l2.5 2-2.5 2M13 15.5h3"/>`,
  remoteProtoFiles: `${CLOUD}<path d="M10 11v5M8.5 14.5L10 16l1.5-1.5M14 16v-5M12.5 12.5L14 11l1.5 1.5"/>`,
  remoteProtoShell: `${CLOUD}${label('&gt;_', 6.5, 16)}`,
  // ── git
  gitStage: `<path d="M12 3v9M8.5 8.5L12 12l3.5-3.5"/>${TRAY}`,
  gitUnstage: `<path d="M12 12V3M8.5 6.5L12 3l3.5 3.5"/>${TRAY}`,
  gitPush: '<circle cx="12" cy="19" r="2"/><path d="M12 17V5M8 9l4-4 4 4"/><path d="M5 3h14"/>',
  gitDiff: `${FILE}<path d="M9 11h6M12 8v6M9 17h6"/>`,
  gitCompareRev: '<circle cx="6" cy="12" r="3"/><path d="M6 3v6M6 15v6"/><rect x="12" y="5" width="9" height="14" rx="1.5"/><path d="M16.5 5v14"/>',
  gitCommitAll: `<circle cx="12" cy="9" r="3.5"/><path d="M3 9h5.5M15.5 9H21"/>${label('-a', 7, 20.5)}`,
  // ── user languages
  ulangUse: `${FILE}<path d="M8.5 14l2.5 2.5 4.5-5"/>`,
  ulangSample: `${FILE}<path d="M12 10.5l1.2 2.4 2.6.4-1.9 1.8.5 2.6-2.4-1.3-2.4 1.3.5-2.6-1.9-1.8 2.6-.4z"/>`,
};

registerIcons(TOOLS_ITEM_ICONS);
