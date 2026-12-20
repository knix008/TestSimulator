// The icons of the extras (macros, co-editing, the AI assistant, cloud drives, sharing): the same
// 24×24 stroke style as icons.js. Every command icon here is used by one command only.
const doc = '<path d="M5 3h9l5 5v13H5z"/><path d="M14 3v5h5"/>';
const spark = (x, y, r = 2.5) => `<path d="M${x} ${y - r}v${2 * r}M${x - r} ${y}h${2 * r}"/>`;
const bubble = '<path d="M4 5h16v11H10l-4 4v-4H4z"/>';
const cloud = '<path d="M7 18a4 4 0 0 1-.6-7.95A5.5 5.5 0 0 1 17 8.5a4.5 4.5 0 0 1 .5 9.5z"/>';
const person = (x, y, s = 1) => `<circle cx="${x}" cy="${y}" r="${2.6 * s}"/><path d="M${x - 5 * s} ${y + 9 * s}a${5 * s} ${5 * s} 0 0 1 ${10 * s} 0"/>`;
const script = '<path d="M6 3h10a2 2 0 0 1 2 2v12"/><path d="M6 3a2 2 0 0 0-2 2v1h4"/><path d="M8 5v14a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-2h-8v2a2 2 0 0 1-2 2"/>';

export const EXTRA_ICONS = {
  // ── the Tools menu
  toolsMenu: '<path d="M14.5 6.5a4 4 0 0 0-5.3 5.3L3.5 17.5a1.5 1.5 0 0 0 3 3l5.7-5.7a4 4 0 0 0 5.3-5.3l-2.5 2.5-2.5-.5-.5-2.5z"/>',

  // ── macros
  macroRecord: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3.5" fill="currentColor"/>',
  macroRun: `${script}<path d="M11 8l4 2.5-4 2.5z"/>`,
  macroEditor: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 8h18M8 12l-2 2 2 2M16 12l2 2-2 2M13 11l-2 6"/>',
  macroEnable: '<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/><path d="M9 12l2 2 4-4"/>',
  macroTrust: '<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/><path d="M12 8v5M12 16v.5"/>',
  macroShield: '<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/><path d="M8.5 15.5l7-7"/>',
  macroAssign: '<rect x="2.5" y="7" width="19" height="10" rx="2"/><path d="M6 10.5h1M9.5 10.5h1M13 10.5h1M16.5 10.5h1M7 14h10"/>',
  macroReference: '<path d="M4 5a2 2 0 0 1 2-2h12v15H6a2 2 0 0 0-2 2z"/><path d="M4 20a2 2 0 0 0 2 1h12v-3"/><path d="M10 7l-2 2.5 2 2.5M14 7l2 2.5-2 2.5"/>',
  macroDocument: `${doc}<path d="M10 12l-2 2 2 2M14 12l2 2-2 2"/>`,
  macroVba: `${doc}<path d="M8.5 12l1.5 5 1.5-5M13.5 12v5h1.5a1.25 1.25 0 0 0 0-2.5H13.5M13.5 14.5h1.2a1.2 1.2 0 0 0 0-2.5h-1.2"/>`,
  // a module, a class, a form and a procedure of a VBA project
  vbaModule: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M10 12h6M10 16h4"/>',
  vbaClass: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>',
  vbaForm: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 8.5h18M7 12h5"/><rect x="12" y="14" width="6" height="3" rx="1"/>',
  vbaFormAdd: '<path d="M21 11V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h6"/><path d="M3 8.5h18M7 12h4M17 14v7M13.5 17.5h7"/>',
  // the toolbox of the form designer
  vbaPointer: '<path d="M6 3l12 9-5.5 1 3 6-2.5 1.2-3-6L6 18z"/>',
  vbaLabel: '<path d="M6 18L12 5l6 13M8.3 13h7.4"/>',
  vbaTextBox: '<rect x="3" y="7" width="18" height="10" rx="1.5"/><path d="M7 10v4M6 10h2M6 14h2M11 12h6"/>',
  vbaComboBox: '<rect x="3" y="7" width="18" height="10" rx="1.5"/><path d="M15 7v10M16.5 11l1.5 2 1.5-2M6 12h6"/>',
  vbaListBox: '<rect x="4" y="3" width="16" height="18" rx="1.5"/><path d="M7 7h10M7 11h10M7 15h10"/><circle cx="17" cy="18" r=".8"/>',
  vbaCheckBox: '<rect x="3" y="7.5" width="9" height="9" rx="1.5"/><path d="M5 12l2 2 3.5-4M15 12h6"/>',
  vbaOptionButton: '<circle cx="8" cy="12" r="5"/><circle cx="8" cy="12" r="1.8"/><path d="M16 12h5"/>',
  vbaToggleButton: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M3 9h18M8 13.5h8"/>',
  vbaFrame: '<path d="M8 6H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-3M10 4.5h4M10 7.5h4"/>',
  vbaCommandButton: '<rect x="3" y="7" width="18" height="10" rx="3"/><path d="M8 12h8"/>',
  vbaTabStrip: '<path d="M3 9V5h6v4M9 5h6v4M3 9h18v3H3z"/>',
  vbaMultiPage: '<path d="M3 8V4h7v4M10 5.5h6V8M3 8h18v12H3z"/><path d="M7 12h10M7 16h6"/>',
  vbaScrollBar: '<rect x="8" y="2.5" width="8" height="19" rx="1.5"/><path d="M10.5 6.5L12 5l1.5 1.5M10.5 17.5L12 19l1.5-1.5M10 10h4v4h-4z"/>',
  vbaSpinButton: '<rect x="6" y="3" width="12" height="18" rx="1.5"/><path d="M6 12h12M10 9l2-2.5L14 9M10 15l2 2.5 2-2.5"/>',
  vbaImage: '<rect x="3" y="4" width="18" height="16" rx="1.5"/><circle cx="8.5" cy="9" r="1.8"/><path d="M4 18l5-5 3.5 3 3-3.5L20 17"/>',
  vbaProcedure: '<path d="M5 12h12M13 8l4 4-4 4"/><circle cx="4" cy="12" r="1.2"/>',
  vbaModuleAdd: '<path d="M20 11V5a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h5"/><path d="M8 8h8M8 12h5M17 14v7M13.5 17.5h7"/>',
  vbaClassAdd: '<path d="M20 11.5v-4L12 3 4 7.5v9l7 4"/><path d="M4 7.5l8 4.5 8-4.5M12 12v3M17 14.5v7M13.5 18h7"/>',
  vbaModuleDelete: '<path d="M20 11V5a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h5"/><path d="M8 8h8M8 12h5M14.5 15l5 5M19.5 15l-5 5"/>',
  macroNew: `${script}<path d="M14 8v6M11 11h6"/>`,
  macroDelete: `${script}<path d="M11.5 8.5l5 5M16.5 8.5l-5 5"/>`,
  macroSave: '<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v5h7V3M8 14l-1.5 1.5L8 17M16 14l1.5 1.5L16 17M13 13l-2 5"/>',
  macroStep: '<path d="M4 6h8M4 10h5M4 14h8M4 18h5"/><path d="M15 8v8a2 2 0 0 0 2 2h3M18 15.5L20.5 18 18 20.5"/>',
  macroContinue: '<path d="M6 5l10 7-10 7z"/><path d="M19 5v14"/>',
  macroStop: '<rect x="5.5" y="5.5" width="13" height="13" rx="1.5"/>',
  macroButton: '<rect x="3" y="6" width="18" height="12" rx="3"/><path d="M10 9.5l5 2.5-5 2.5z"/>',

  // ── co-editing and versions
  collabStart: `${person(9, 7.5, 0.9)}<path d="M17 9v6M14 12h6"/>`,
  collabJoin: `${person(8, 7.5, 0.9)}<path d="M13 12h8M18 9l3 3-3 3"/>`,
  collabLeave: `${person(8, 7.5, 0.9)}<path d="M21 12h-7M17 9l-3 3 3 3"/>`,
  collabPeople: `${person(8.5, 8, 0.85)}<circle cx="16.5" cy="8.5" r="2.2"/><path d="M15 13.6a4.2 4.2 0 0 1 6 3.9"/>`,
  collabNetwork: '<rect x="9" y="3" width="6" height="5" rx="1"/><rect x="3" y="16" width="6" height="5" rx="1"/><rect x="15" y="16" width="6" height="5" rx="1"/><path d="M12 8v4M6 16v-4h12v4"/>',
  collabChat: `${bubble}<path d="M8 9h8M8 12h5"/>`,
  versionSave: '<path d="M12 3v4M12 17v4"/><circle cx="12" cy="12" r="5"/><path d="M14.5 4.5l3 3-3 3"/>',
  versionList: '<circle cx="6" cy="6" r="2"/><circle cx="6" cy="18" r="2"/><circle cx="6" cy="12" r="2"/><path d="M6 8v2M6 14v2M11 6h9M11 12h9M11 18h9"/>',
  versionRestore: '<path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5"/><path d="M4 4v4.5h4.5M12 8v4l3 2"/>',

  // ── the AI assistant
  aiPanel: `<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/><path d="M9 8.5l1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1z"/>`,
  aiConnect: `<path d="M9 3v4M15 3v4"/><rect x="6" y="7" width="12" height="6" rx="2"/><path d="M12 13v3a3 3 0 0 1-3 3H6"/>${spark(18.5, 18.5)}`,
  aiWrite: `<path d="M4 20l1-4L15 6l3 3L8 19z"/>${spark(18.5, 15.5)}<path d="M13 8l3 3"/>`,
  aiRewrite: `<path d="M4 9a7 7 0 0 1 12.5-3.5L19 8"/><path d="M19 4v4h-4"/><path d="M20 15a7 7 0 0 1-12.5 3.5L5 16"/><path d="M5 20v-4h4"/>${spark(12, 12, 2)}`,
  aiShorten: `<path d="M4 7h16M4 12h10M4 17h6"/><path d="M17 14l2 2 2-2M19 10v6"/>`,
  aiExpand: `<path d="M4 6h8M4 10h12M4 14h16M4 18h16"/><path d="M17 4l2-2 2 2M19 2v6"/>`,
  aiTone: '<path d="M3 12h2l2-5 3 10 3-12 3 9 2-2h3"/>',
  aiGrammar: '<path d="M4 16l4-11 4 11M5.5 12h5"/><path d="M13 15l3 3 5-7"/>',
  aiSummarize: '<path d="M4 5h16M4 9h16M4 13h16"/><path d="M8 17h8M10 20.5h4"/>',
  aiTranslate: '<path d="M3 5h9M7.5 3v2M5 5c.5 3 2.5 6 6 7.5M10 5c-.5 3-2.5 6-6 7.5"/><path d="M12 21l4.5-10 4.5 10M13.5 17.5h6"/>',
  aiTable: `<rect x="3" y="6" width="14" height="14" rx="1"/><path d="M3 11h14M3 15.5h14M8 6v14M12.5 6v14"/>${spark(19.5, 4.5, 2)}`,
  aiDocument: `${doc}<path d="M12 11l1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1z"/>`,
  aiFormulaExplain: '<path d="M10 4H9a2 2 0 0 0-2 2v12a2 2 0 0 1-2 2H4M5 10h6"/><circle cx="17" cy="11" r="4.5"/><path d="M16 9.5a1.2 1.2 0 1 1 1.6 1.2c-.4.2-.6.5-.6 1M17 13.6v.2"/>',
  aiFormula: `<path d="M12 4h-1.5A2.5 2.5 0 0 0 8 6.5V18a2.5 2.5 0 0 1-2.5 2.5H4M5 10h7"/>${spark(18, 7, 3)}<path d="M15 15l4 5M19 15l-4 5"/>`,
  aiAnalyze: '<path d="M3 3v18h18"/><path d="M7 15l3-4 3 2 4-6"/><circle cx="17.5" cy="16.5" r="2.5"/><path d="M19.3 18.3L21 20"/>',
  aiFill: '<rect x="4" y="3" width="8" height="5"/><rect x="4" y="8" width="8" height="5" stroke-dasharray="2 1.5"/><rect x="4" y="13" width="8" height="5" stroke-dasharray="2 1.5"/><path d="M16 5v13M13.5 15.5L16 18l2.5-2.5"/><path d="M19.5 5l.7 1.6 1.6.7-1.6.7-.7 1.6-.7-1.6-1.6-.7 1.6-.7z"/>',
  aiSlides: '<rect x="3" y="5" width="15" height="10" rx="1.5"/><path d="M7 19h7M10.5 15v4"/><path d="M19.5 2l.8 1.9 1.9.8-1.9.8-.8 1.9-.8-1.9-1.9-.8 1.9-.8z"/>',
  aiOutline: '<path d="M4 5h4M4 11h4M4 17h4M10 5h3M12 11h4M12 17h4M10 5v12h2"/><rect x="16" y="3" width="6" height="4" rx="1"/>',
  aiSlideText: '<rect x="3" y="4" width="18" height="13" rx="1.5"/><path d="M7 8h7M7 11h10M7 14h5"/><path d="M9 20.5h6"/>',
  aiNotes: '<rect x="3" y="3" width="18" height="9" rx="1.5"/><path d="M5 15h14M5 18h10M5 21h7"/>',
  aiPdfSummary: '<path d="M5 3h9l5 5v13H5z"/><path d="M8 11h8M8 14h8M9.5 17.5h5"/>',
  aiAsk: `${bubble}<path d="M10 8.5a2 2 0 1 1 2.6 1.9c-.4.2-.6.5-.6 1M12 13.3v.2"/>`,
  aiPdfTranslate: '<path d="M4 3h8l4 4v4"/><path d="M4 3v18h7"/><path d="M13 21l3.5-8 3.5 8M14.2 18.5h4.6"/>',
  aiInsert: '<path d="M12 3v11M8 10l4 4 4-4"/><path d="M4 17v3h16v-3"/>',
  aiTest: '<path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3"/><path d="M7.5 15h9"/>',

  // ── cloud drives
  cloudDrive: cloud,
  cloudOpen: `${cloud}<path d="M12 17v-6M9.5 13.5L12 11l2.5 2.5"/>`,
  cloudSave: `${cloud}<path d="M12 10v6M9.5 13.5L12 16l2.5-2.5"/>`,
  cloudSettings: `${cloud}<circle cx="12" cy="13" r="2"/><path d="M12 9.8v1.2M12 15v1.2M8.8 13H10M14 13h1.2"/>`,
  cloudLocal: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 13a3 3 0 0 0 5.2 2M15 13a3 3 0 0 0-5.2-2M14.5 16v-1.2h-1.2M9.5 10v1.2h1.2"/>',
  cloudAdd: `${cloud}<path d="M12 10.5v5M9.5 13h5"/>`,
  cloudRemove: `${cloud}<path d="M9.5 13h5"/>`,
  cloudService: `${cloud}<path d="M9 13h6M13 11l2 2-2 2"/>`,
  cloudStorage: '<path d="M4 6h16l-2 14H6z"/><ellipse cx="12" cy="6" rx="8" ry="2.5"/><path d="M9 12h6"/>',
  cloudSignIn: '<path d="M13 4h6v16h-6"/><path d="M4 12h10M10 8l4 4-4 4"/>',
  cloudSignOut: '<path d="M11 4H5v16h6"/><path d="M10 12h10M16 8l4 4-4 4"/>',
  permitStart: '<rect x="3" y="4" width="18" height="15" rx="2"/><path d="M3 8h18M7 11.5l2.5 2L7 15.5M12 15.5h4"/>',
  permitMove: '<path d="M3 6h6l2 2h10v11H3z"/><path d="M8 13.5h8M13 10.5l3 3-3 3"/>',
  permitKeys: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h1M10 10h1M14 10h1M18 10h.5M6 14h1M9.5 14h6M18 14h.5"/>',
  cloudTest: `${cloud}<path d="M9.5 13l2 2 3.5-3.5"/>`,
  cloudUp: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 16v-5M9.5 13.5L12 11l2.5 2.5"/>',
  cloudFolderNew: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 10.5v5M9.5 13h5"/>',
  cloudConflict: `${cloud}<path d="M12 10v3.5M12 15.6v.2"/>`,

  // ── dictation and the files downloaded on demand
  dictation: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/>',
  dictationStop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/>',
  dictationMic: '<rect x="4" y="9" width="5" height="6" rx="1"/><path d="M9 9l5-4v14l-5-4"/><path d="M17 8l4 8M21 8l-4 8"/>',
  dictationLanguage: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M4 6h2M4 10h2M18 6h2M18 10h2M8 18c2.5 2 5.5 2 8 0"/>',
  dictationFile: '<path d="M5 3h9l5 5v13H5z"/><path d="M14 3v5h5"/><path d="M8.5 14v2M11 12v6M13.5 13v4M16 14.5v1"/>',
  dictationSettings: '<rect x="4" y="3" width="5" height="9" rx="2.5"/><path d="M2 10a4.5 4.5 0 0 0 9 0M6.5 14.5V18"/><circle cx="17" cy="16" r="2.5"/><path d="M17 11.5v2M17 18.5v2M12.5 16h2M19.5 16h2"/>',
  packSpeechBase: '<path d="M6 10v4M10 7v10M14 9v6M18 11v2"/>',
  packSpeechSmall: '<path d="M4 10v4M8 6v12M12 8v8M16 4v16M20 9v6"/>',
  packSpeechLarge: '<path d="M3 11v2M6 8v8M9 4v16M12 9v6M15 5v14M18 7v10M21 10v4"/>',
  packDownload: '<path d="M12 3v11M8 10l4 4 4-4"/><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  packVerify: '<path d="M4 4h10M4 9h7M4 14h5"/><path d="M11 16l3.5 3.5L21 12"/>',

  // ── checked signatures
  pdfCheckAgain: '<path d="M5 12a7 7 0 0 1 12-4.9L19 9M19 4v5h-5M19 12a7 7 0 0 1-12 4.9L5 15M5 20v-5h5"/><path d="M9.5 12l2 2 3.5-3.5"/>',
  pdfKeepValidation: '<path d="M5 3h9l5 5v5"/><path d="M5 3v18h6"/><path d="M14 3v5h5"/><circle cx="17" cy="16.5" r="2.5"/><path d="M15.5 18.5V22l1.5-1 1.5 1v-3.5"/>',

  // ── sharing
  shareLink: '<path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/>',
  shareEmail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
  sharePdf: '<path d="M5 3h9l5 5v6"/><path d="M5 3v18h8"/><path d="M8 12h1.5a1.5 1.5 0 0 1 0 3H8v-3zM8 15v2"/><path d="M16 21v-5M14 18l2-2 2 2"/>',
};
