// Icons of the later features (24×24 grid, drawn by icon() in icons.js with a 1.8 stroke in currentColor).
const FILL = 'fill="currentColor" stroke="none"';

export const MORE_GLYPHS = {
  // editor
  boomerang: '<path d="M4 8h11a4.500 4.500 0 0 1 0 9H9"/><path d="M7.500 4.500L4 8l3.500 3.500M12 13.500L8.500 17l3.500 3.500"/>',
  repeatClip: '<rect x="2.500" y="8" width="6" height="8" rx="1"/><rect x="9.500" y="8" width="6" height="8" rx="1" stroke-dasharray="2 1.600"/><rect x="16.500" y="8" width="5" height="8" rx="1" stroke-dasharray="2 1.600"/><path d="M5.500 4.500h13M16.500 2.500l2 2-2 2"/>',
  splitScreen: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16M12 12h9"/><path d="M6 10.500v3l2.500-1.500z"/>',
  cropBars: '<rect x="3" y="4" width="18" height="16" rx="1.500"/><path d="M3 8h18M3 16h18"/><path d="M12 10v4M10.500 11.300L12 10l1.500 1.300M10.500 12.700L12 14l1.500-1.300"/>',
  removeLogo: '<rect x="3" y="4" width="18" height="14" rx="2"/><rect x="13" y="7" width="5" height="4" rx="0.800" stroke-dasharray="1.500 1.300"/><path d="M11.500 5.500l8 7M6 21.500h12"/>',
  autoColour: '<circle cx="8" cy="9" r="4.500"/><circle cx="14.500" cy="9" r="4.500"/><circle cx="11.200" cy="14.500" r="4.500"/><path d="M20 15v5M17.500 17.500h5"/>',
  aiEnhance: '<rect x="2.500" y="6" width="13" height="12" rx="2"/><path d="M15.500 10.500l5-2.500v8l-5-2.500"/><path d="M9 8.500l1 2.500 2.500 1-2.500 1-1 2.500-1-2.500-2.500-1 2.500-1z"/>',
  aiNoise: '<path d="M2.500 12h2l1.500-4 2.500 9 2-7 1.500 2"/><path d="M17 5l1.200 3 3 1.200-3 1.200L17 13.400l-1.200-3-3-1.200 3-1.200z"/><path d="M14 17.500h7.500"/>',
  levelSound: '<path d="M3 12h18" stroke-dasharray="2 2"/><path d="M6 8v8M10 6v12M14 8v8M18 6v12"/>',
  duckMusic: '<path d="M2.500 7h4c2.500 0 2 8 5.500 8s3-8 5.500-8h4"/><path d="M12 4.500v5M10 7.500l2 2 2-2"/><path d="M5 20h14"/>',
  backBlur: '<circle cx="12" cy="9" r="3"/><path d="M6.500 20c0-3.500 2.500-5.500 5.500-5.500s5.500 2 5.500 5.500"/><path d="M3 5h3M2.500 9.500h3M3 14h2M18 5h3M18.500 9.500h3M19 14h2"/>',
  backReplace: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="10" cy="11" r="2.200"/><path d="M6 20c0-3 1.700-4.700 4-4.700s4 1.700 4 4.700"/><path d="M14.500 9.500l2.500-2.500 4 4"/>',
  transcript: '<path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4"/><path d="M9 11h7M9 14h7M9 17h4"/>',
  readyBlocks: '<rect x="3" y="4" width="8" height="7" rx="1.300"/><rect x="13" y="4" width="8" height="7" rx="1.300"/><rect x="3" y="13" width="8" height="7" rx="1.300"/><path d="M17 13.500v6M14 16.500h6"/>',
  soundTools: '<path d="M4 10v4h3l4 3.500v-11L7 10z"/><path d="M15 6v12M18.500 6v12"/><circle cx="15" cy="10" r="1.500"/><circle cx="18.500" cy="14.500" r="1.500"/>',
  // converter
  aiUpscale: '<rect x="3" y="12" width="9" height="9" rx="1.500"/><path d="M12 3h9v9M21 3l-8 8"/><path d="M6 3.500l0.900 2.200 2.100 0.800-2.100 0.900L6 9.500l-0.900-2.100L3 6.500l2.100-0.800z"/>',
  softSubtitles: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M6 15h5M13 15h5"/><path d="M9 11.500h2M15 8.500v3M13.500 10h3"/>',
  subtitleSearch: '<path d="M3 5h18v6"/><path d="M3 5v13h8"/><path d="M6 14h4M6 10.500h7"/><circle cx="16.500" cy="16" r="3.500"/><path d="M19 18.500l2.500 2.500"/>',
  fromLink: '<path d="M10 7l2-2a4 4 0 0 1 6 6l-2 2M14 11l-5 5M9 9l-3 3a4 4 0 0 0 3 7"/><path d="M17 16v5M14.500 18.500L17 21l2.500-2.500"/>',
  // recorder
  gameMode: `<path d="M7 7h10a5 5 0 0 1 5 5.500c-0.300 3-1.500 5.500-3.500 5.500-1.800 0-2.200-2.500-4-2.500h-5c-1.800 0-2.200 2.500-4 2.500C3.500 18 2.300 15.500 2 12.500A5 5 0 0 1 7 7z"/><path d="M8 10v4M6 12h4"/><circle cx="16" cy="10.800" r="1" ${FILL}/><circle cx="18" cy="13" r="1" ${FILL}/>`,
  liveStream: `<circle cx="12" cy="12" r="2.200" ${FILL}/><path d="M8 8a5.600 5.600 0 0 0 0 8M16 8a5.600 5.600 0 0 1 0 8M5 5a9.800 9.800 0 0 0 0 14M19 5a9.800 9.800 0 0 1 0 14"/>`,
  repeatWeekly: '<rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 9.500h18M8 3v4M16 3v4"/><path d="M8.500 15a3.500 3.500 0 0 1 6-2.300l1 1M15.500 11.800v2h-2"/>',
  // asset packs
  packBox: '<path d="M12 3l8.500 4.500v9L12 21l-8.500-4.500v-9z"/><path d="M3.500 7.500L12 12l8.500-4.500M12 12v9"/><path d="M7.800 5.200l8.500 4.500v3.300"/>',
  packMake: '<path d="M11 20.500l-7.500-4v-9L12 3l8.500 4.500v4"/><path d="M3.500 7.500L12 12l8.500-4.500M12 12v4"/><path d="M18 14.500v6M15 17.500h6"/>',
  charts: '<path d="M4 4v16h16"/><path d="M8 16v-4M12 16V8M16 16v-6"/>',
  bell: '<path d="M6 17V11a6 6 0 0 1 12 0v6l1.500 1.500h-15z"/><path d="M10 21h4"/>',
  flagEnd: `<path d="M5 21V4M5 4h14v10H5"/><path d="M5 4h4.600v5H5zM14.300 4H19v5h-4.700zM9.600 9h4.700v5H9.600z" ${FILL}/>`,
  bookmark: '<path d="M6 3.500h12v17l-6-4.500-6 4.500z"/>',
  scissors: '<circle cx="6" cy="7" r="2.800"/><circle cx="6" cy="17" r="2.800"/><path d="M8.300 8.700L20 17M8.300 15.300L20 7"/>',
  // discs
  blurayDisc: '<circle cx="12" cy="12" r="9"/><path d="M10 7.500v9M10 11.500h2.500a2.500 2.500 0 0 1 0 5H10"/>',
  discMenu: '<circle cx="12" cy="12" r="9"/><rect x="7" y="8" width="10" height="2.600" rx="1"/><rect x="7" y="12.500" width="10" height="2.600" rx="1"/>',
  // PDF
  toolPdf: '<path d="M13.500 2.500H6.500a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2H11"/><path d="M13.500 2.500L19 8v3M13.500 2.500V8H19"/><path d="M8 12.500h5M8 16h3"/><path d="M21 14.500l-5.500 5.500-2.500.8.8-2.500 5.500-5.500z"/>',
  highlightText: '<path d="M14.500 4l5 5-7 7H8.500l-1-1v-4z"/><path d="M7.500 15l-3.500 3.500h5.500L11 16"/><path d="M13 20.500h8"/>',
  signature: '<path d="M3 15c2.500-1 6-6 6-9 0-1.800-1.800-2-2.500 0-1 3-1 8 1 8.500 1.800.4 2.500-3 4-3 1.200 0 .5 2.500 2 2.500 1 0 1.500-1.500 2.500-1.500s1 1 2 1H21"/><path d="M3 19.500h18"/>',
  rubberStamp: '<path d="M9.500 13c0-2.500-1.500-3.500-1.500-6a4 4 0 0 1 8 0c0 2.500-1.500 3.500-1.500 6"/><rect x="4.500" y="13" width="15" height="4.500" rx="1.500"/><path d="M6 21h12"/>',
  blackOut: `<rect x="3" y="4" width="18" height="16" rx="2"/><rect x="6" y="10" width="12" height="4" rx="0.500" ${FILL}/><path d="M6.500 7.200h7M6.500 16.800h9"/>`,
  // gallery
  faces: '<circle cx="8.500" cy="9" r="3"/><circle cx="16" cy="9.500" r="2.500"/><path d="M3 18c0-3.200 2.400-5 5.500-5s5.500 1.800 5.500 5M15 13.300c3.300-0.500 6 1.200 6 4.200"/>',
  mergePeople: '<circle cx="6" cy="6" r="2.500"/><circle cx="18" cy="6" r="2.500"/><path d="M6 10v2.500a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3V10M12 15.500V21M9.500 18.500L12 21l2.500-2.500"/>',
  // uploads
  uploadVideo: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M12 13V7.500M9.500 9.500L12 7l2.500 2.500"/><path d="M7 20h10"/>',
  cloudDrive: '<path d="M7 18a4.500 4.500 0 0 1-0.500-9A6 6 0 0 1 18 8.500 4.500 4.500 0 0 1 17.500 18"/><path d="M12 20v-7M9.500 15.500L12 13l2.500 2.500"/>',
  account: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="10" r="3"/><path d="M6 18.500c1-2.600 3.200-4 6-4s5 1.400 6 4"/>',
};
