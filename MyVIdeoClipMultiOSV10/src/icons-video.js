// Video editor icons (24×24 grid, drawn by icon() in icons.js with a 1.8 stroke in currentColor).
// Every entry is the inner SVG markup; no two entries (here or in icons.js) may be the same.

const FILL = 'fill="currentColor" stroke="none"';
const TXT = 'text-anchor="middle" fill="currentColor" stroke="none" font-family="sans-serif" font-weight="700"';
const SOFT = 'fill="currentColor" stroke="none" opacity="0.45"';

// Picture frames shared by many icons (each icon adds its own contents, so the markup differs).
const FRAME = '<rect x="2.5" y="5" width="19" height="14" rx="2"/>';
const SCREEN = '<rect x="2.5" y="4" width="19" height="16" rx="2"/>';
const PAGE = '<path d="M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v5h5"/>';
const OUT = '<path d="M13 19h8M18 16l3 3-3 3"/>';

// Picture-in-picture layouts: the screen with a filled box in the named place.
const box = (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1" ${FILL}/>`;

// Halftone: a 3×3 grid of dots that shrink toward one corner.
const halftone = [0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => `<circle cx="${6 + j * 6}" cy="${6 + i * 6}" r="${[2.6, 2, 1.4, 0.9, 0.5][i + j]}" ${FILL}/>`)).join('');

export const VIDEO_ICONS = {
  // ── app and files
  clapper: '<path d="M4 10h16v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"/><path d="M4 10l-.6-3.2 15.4-2.9.6 3.2z"/><path d="M8.2 6.1l2.5 2.9M13.1 5.2l2.5 2.9"/>',
  filmStrip: '<rect x="5" y="2.5" width="14" height="19" rx="1.5"/><path d="M9 2.5v19M15 2.5v19"/><path d="M7 6h.01M7 10h.01M7 14h.01M7 18h.01M17 6h.01M17 10h.01M17 14h.01M17 18h.01" stroke-width="2"/>',
  fileVideo: `${PAGE}<path d="M10 12v6l5-3z"/>`,
  fileAudio: `${PAGE}<path d="M11 18v-6l4-1v5"/><circle cx="9.5" cy="18" r="1.5"/><circle cx="13.5" cy="16" r="1.5"/>`,
  fileImage: `${PAGE}<path d="M8 18l2.5-3.5 2 2.5 1.5-1.5L16 18z"/><circle cx="9.5" cy="11.5" r="1.2"/>`,
  exportVideo: `<rect x="2.5" y="4" width="15" height="11" rx="2"/><path d="M8.5 7.5v4l3.5-2z"/>${OUT}`,
  exportAudio: `<path d="M4 7v4M7 4v10M10 6v6M13 3v12M16 7v4"/>${OUT}`,
  exportGif: `<rect x="2.5" y="3" width="15" height="11" rx="2"/><text x="10" y="11.3" font-size="6.5" ${TXT}>GIF</text>${OUT}`,
  exportFrame: `<rect x="2.5" y="3" width="15" height="12" rx="1.5"/><path d="M5 12.5l3.5-4 3 3 2-2 2 3"/><circle cx="13.5" cy="6.5" r="1"/>${OUT}`,
  importMedia: '<path d="M3 13v6a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-6"/><path d="M12 3v11M7.5 9.5L12 14l4.5-4.5"/>',
  mediaLibrary: '<rect x="7" y="7" width="14" height="12" rx="1.5"/><path d="M4 16V5a1 1 0 0 1 1-1h12"/><path d="M12.5 10.5v5l4-2.5z"/>',
  packageFile: '<path d="M4 7.5L12 3l8 4.5v9L12 21l-8-4.5z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9M8 5.25l8 4.5v3"/>',
  relink: '<path d="M13 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h4"/><path d="M13 3l5 5v2"/><path d="M14 18l3-3"/><path d="M15.5 13.5l1-1a2.1 2.1 0 0 1 3 3l-1 1M15.5 19.5l-1 1a2.1 2.1 0 0 1-3-3l1-1"/>',
  missingMedia: '<rect x="3" y="4" width="18" height="16" rx="2" stroke-dasharray="3 2.5"/><path d="M9.8 10a2.3 2.3 0 1 1 3.2 2.1c-.6.3-1 .8-1 1.4v.5M12 17h.01"/>',
  newVideo: '<rect x="2.5" y="5" width="14" height="14" rx="2.5"/><path d="M16.5 10l5-3v10l-5-3"/><path d="M9.5 9v6M6.5 12h6"/>',
  sampleVideo: '<rect x="3" y="4" width="13" height="11" rx="2"/><path d="M8 7v5l4-2.5z"/><path d="M18.5 15.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z"/>',
  templateVideo: '<rect x="3" y="4" width="18" height="16" rx="2" stroke-dasharray="3 2"/><path d="M10 9v6l5-3z"/>',
  aspectMenu: '<rect x="3" y="6" width="18" height="12" rx="1.5"/><path d="M6 11.5V9h2.5M18 12.5V15h-2.5"/>',
  fpsMenu: `${FRAME}<text x="12" y="14.6" font-size="7" ${TXT}>FPS</text>`,
  aspectCustom: '<rect x="3" y="4" width="14" height="11" rx="1.5" stroke-dasharray="2.5 2"/><path d="M14 12l7 7M21 15v4h-4"/>',

  // ── left rail tabs
  railMedia: '<rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="8" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/><path d="M14.5 14v6l5-3z"/>',
  railRecord: `<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4" ${FILL}/>`,
  railText: '<path d="M3 19l4.5-13h1L13 19M4.6 14.5h6.8"/><circle cx="17.5" cy="16" r="2.8"/><path d="M20.3 12v7"/>',
  railGraphics: '<circle cx="7.5" cy="7.5" r="4.5"/><path d="M16.5 3l5 8.5h-10z"/><rect x="3.5" y="14" width="7" height="7" rx="1"/><path d="M14 14.5l6 6M20 14.5l-6 6"/>',
  railBackgrounds: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 11l8-8M3 17L17 3M7 21L21 7M13 21l8-8"/>',
  railAudio: '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4.5" height="7" rx="1.5"/><rect x="16.5" y="14" width="4.5" height="7" rx="1.5"/>',
  railTransitions: '<path d="M3 5l8.5 7L3 19z"/><path d="M21 5l-8.5 7 8.5 7z"/>',
  railTemplates: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 9v12"/><path d="M13 13v4.5l3.5-2.25z"/>',
  railBrand: '<circle cx="12" cy="9" r="6"/><circle cx="12" cy="9" r="2.5"/><path d="M8.5 14l-1.5 7 5-2.5 5 2.5-1.5-7"/>',
  // Free online media: a picture in front of a globe.
  railStock: '<path d="M14.5 3.4A9 9 0 1 0 20.6 9.5"/><path d="M3.2 10h6M3.6 15h5M10 3.4c-1.6 2-2.5 4.5-2.6 7.1M10 20.6c-1.2-1.5-2-3.3-2.3-5.1"/><rect x="12" y="11" width="10" height="9" rx="1.5"/><path d="M13.5 18.5l2.5-3 1.8 2 1.2-1.2 1.5 2.2"/>',
  // Share: three linked points; download: an arrow into a tray.
  share: '<circle cx="18" cy="5.5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="18.5" r="2.5"/><path d="M8.2 10.8l7.6-4.1M8.2 13.2l7.6 4.1"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/>',
  railCaptions: '<path d="M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-8l-5 4v-4H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"/><path d="M7 9h4M13 9h4M7 12.5h7"/>',

  // ── recording
  recordScreen: `<rect x="2.5" y="4" width="19" height="13" rx="2"/><path d="M8 21h8M12 17v4"/><circle cx="12" cy="10.5" r="3" ${FILL}/>`,
  recordCamera: '<circle cx="12" cy="10" r="7"/><circle cx="12" cy="10" r="2.5"/><path d="M8 21h8M12 17v4"/>',
  recordMic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M9 21h6"/>',
  recordScreenCam: '<rect x="2.5" y="4" width="19" height="13" rx="2"/><path d="M8 21h8M12 17v4"/><circle cx="16" cy="12" r="2.8"/><path d="M5.5 7.5h6M5.5 10.5h4"/>',
  recordDot: `<circle cx="12" cy="12" r="6.5" ${FILL}/>`,

  // ── audio
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
  soundFx: '<path d="M8 7l1.4 3.6L13 12l-3.6 1.4L8 17l-1.4-3.6L3 12l3.6-1.4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18.5 6a8 8 0 0 1 0 12"/>',
  speech: '<path d="M4 4h10a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H9l-4 3.5V13H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"/><path d="M6.5 7h5M9 7v3.5"/><path d="M17.5 13a3 3 0 0 1 0 5M19.5 10.5a7 7 0 0 1 0 10"/>',
  volume: '<path d="M4 9h3.5L12 5v14l-4.5-4H4z"/><path d="M15.5 9.5a3.5 3.5 0 0 1 0 5M18 6.5a8 8 0 0 1 0 11"/>',
  volumeMute: '<path d="M4 9h3.5L12 5v14l-4.5-4H4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>',
  volumeUp: '<path d="M4 9h3.5L12 5v14l-4.5-4H4z"/><path d="M15.5 12h6M18.5 9v6"/>',
  enhanceVoice: '<rect x="5" y="3" width="6" height="11" rx="3"/><path d="M2.5 11a5.5 5.5 0 0 0 11 0M8 16.5V21M5.5 21h5"/><path d="M17.5 5l1.2 3 3 1.2-3 1.2-1.2 3-1.2-3-3-1.2 3-1.2z"/>',
  removeSilence: '<path d="M2 12h1M5 9v6M8 7v10"/><path d="M16 7v10M19 9v6M22 12h-1"/><path d="M10.5 12h3" stroke-dasharray="1 1.5"/><path d="M12 3v3M12 18v3"/>',
  denoise: '<path d="M3 12h1M6 9v6M9 6v12M12 9v6"/><path d="M15 7.5l1 .5M19 6l1 1M16 12h1.2M20 11.5h1M15.5 16l1-.5M19.5 17l1 .5" opacity="0.55"/><path d="M14 4l8 16"/>',
  fontSystem: '<rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M9 20h6M12 16v4"/><path d="M9.5 13l2.5-6 2.5 6M10.4 11h3.2"/>',
  fontSans: '<path d="M5 20L12 4l7 16M8 14h8"/>',
  fontSerif: '<path d="M6 20L12 4l6 16M8.6 14h6.8"/><path d="M3.5 20h5M15.5 20h5M9.5 4h5"/>',
  fontMono: '<path d="M8 6l-5 6 5 6M16 6l5 6-5 6"/><path d="M10 19h4"/>',
  fontScript: '<path d="M3 18c3 0 5-3 6.5-7S13 4 15 5s-.5 6-3.5 9-2.5 4-.5 4 4-3 5.5-5 2.5 3 4.5 3"/>',
  fontDisplay: '<path d="M4 20L10 4h4l6 16h-4.5l-1-3.5h-5L8.5 20z"/><path d="M10.6 12.5h2.8"/>',
  fontHangul: '<path d="M3.5 6h7c0 6-3 10.5-7 12.5"/><path d="M15 3.5v17M15 11.5h5"/>',
  waveform: '<path d="M3 12h1M6 9v6M9 5v14M12 8v8M15 10v4M18 6v12M21 11v2"/>',
  detachAudio: '<rect x="3" y="3" width="18" height="7" rx="1.5"/><path d="M10.5 5v3l2.5-1.5z"/><path d="M4 17.5h1M7 15v5M10 14v7M13 15.5v4M16 14v7M19 16v3"/><path d="M3 12h3M18 12h3" opacity="0.5"/>',
  fadeIn: '<path d="M3 19L21 5v14z"/>',
  fadeOut: '<path d="M3 5l18 14H3z"/>',
  audioFadeIn: '<path d="M4 11.5v1M7 10.5v3M10 9v6M13 7.5v9M16 6v12M19 4.5v15"/>',
  audioFadeOut: '<path d="M5 4.5v15M8 6v12M11 7.5v9M14 9v6M17 10.5v3M20 11.5v1"/>',

  // ── text
  textTitle: `${SCREEN}<path d="M7 8.5h10M12 8.5v7.5"/>`,
  textSubtitle: `${SCREEN}<path d="M7 13.5h10M9 16.5h6"/>`,
  textLowerThird: `${SCREEN}<rect x="5" y="12.5" width="10" height="5" rx="1" ${SOFT}/><path d="M5 12.5v5"/>`,
  textStyle: '<path d="M3 19l5-14h2l5 14M5.2 14h7.6"/><path d="M19 4v8.5M17 12.5h4l-.5 3.5h-3z"/>',

  // ── graphics
  shapes: '<rect x="3" y="9" width="12" height="12" rx="1.5"/><circle cx="15" cy="9" r="6"/>',
  stickers: '<path d="M5 3h14a2 2 0 0 1 2 2v9l-7 7H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M21 14h-5a2 2 0 0 0-2 2v5"/><path d="M8.5 12.5a4 4 0 0 0 4.5 0M9 8.5h.01M14 8.5h.01"/>',
  // shape and sticker categories
  catSymbols: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
  catNature: '<path d="M5 20c0-9 6-15 15-15 0 9-5 15-14 15"/><path d="M5 20l8-8"/>',
  catFood: '<path d="M3.5 11h17a8.5 8.5 0 0 1-17 0z"/><path d="M8 7.5c0-1.5 1-2 1-3.5M12 7.5c0-1.5 1-2 1-3.5M16 7.5c0-1.5 1-2 1-3.5"/>',
  overlays: '<rect x="3" y="3" width="13" height="13" rx="2"/><rect x="8" y="8" width="13" height="13" rx="2" stroke-dasharray="2.5 2"/>',
  // Background categories (left panel › Backgrounds): a gradient, a pattern, a landscape, your own.
  bgGradient: `${FRAME}<rect x="5" y="7.5" width="4" height="9" ${FILL} opacity="0.75"/><rect x="10" y="7.5" width="4" height="9" ${FILL} opacity="0.45"/><rect x="15" y="7.5" width="4" height="9" ${FILL} opacity="0.2"/>`,
  bgPattern: `${FRAME}<circle cx="7" cy="9" r="1.4" ${FILL}/><circle cx="12" cy="9" r="1.4" ${FILL}/><circle cx="17" cy="9" r="1.4" ${FILL}/><circle cx="9.5" cy="15" r="1.4" ${FILL}/><circle cx="14.5" cy="15" r="1.4" ${FILL}/>`,
  bgNature: `${FRAME}<path d="M2.5 17l5.5-6 4 4 3-3 6.5 6"/><circle cx="16.5" cy="8.5" r="1.6"/>`,
  bgCustom: `${FRAME}<path d="M6 15.5c1.5-4 4.5-6 7.5-6"/><circle cx="7" cy="9" r="1.3" ${FILL}/><path d="M17.5 10.5v7M14 14h7" stroke-width="2"/>`,
  layoutPip: '<rect x="2" y="3" width="15" height="12" rx="2"/><rect x="11" y="11" width="11" height="9" rx="1.5"/><path d="M15 13.5v4l3.2-2z"/>',

  // ── timeline
  split: '<path d="M12 2.5v19"/><path d="M4 7h5v10H4M20 7h-5v10h5"/>',
  trimStart: '<path d="M5 4v16"/><path d="M5 7h14a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H5"/><path d="M8 12h6M11.5 9.5L14 12l-2.5 2.5"/>',
  trimEnd: '<path d="M19 4v16"/><path d="M19 7H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14"/><path d="M16 12h-6M12.5 9.5L10 12l2.5 2.5"/>',
  rippleDelete: '<rect x="2.5" y="10" width="5" height="9" rx="1"/><rect x="16.5" y="10" width="5" height="9" rx="1"/><path d="M10 12.5l4 4M14 12.5l-4 4"/><path d="M19 5h-7M14 3l-2 2 2 2"/>',
  closeGaps: '<rect x="2.5" y="11" width="7" height="8" rx="1"/><rect x="14.5" y="11" width="7" height="8" rx="1"/><path d="M3 6h6M7 4l2 2-2 2M21 6h-6M17 4l-2 2 2 2"/>',
  magnet: '<path d="M5 4v8a7 7 0 0 0 14 0V4h-4v8a3 3 0 0 1-6 0V4z"/><path d="M5 8h4M15 8h4"/>',
  marker: '<path d="M7 3h10v10l-5 4-5-4z"/><path d="M12 17v4"/>',
  markerAdd: '<path d="M4 3h9v9l-4.5 3.5L4 12z"/><path d="M8.5 15.5V21M18 13v8M14 17h8"/>',
  markerNext: '<path d="M3 3h9v9l-4.5 3.5L3 12z"/><path d="M7.5 15.5V21M14 18h7M18.5 15.5L21 18l-2.5 2.5"/>',
  markerPrev: '<path d="M12 3h9v9l-4.5 3.5L12 12z"/><path d="M16.5 15.5V21M10 18H3M5.5 15.5L3 18l2.5 2.5"/>',
  tlZoomIn: '<path d="M3 5h18M3 9h5"/><circle cx="15" cy="14" r="5"/><path d="M21 20.5l-2.5-2.5M13 14h4M15 12v4"/>',
  tlZoomOut: '<path d="M3 5h18M3 9h5"/><circle cx="15" cy="14" r="5"/><path d="M21 20.5l-2.5-2.5M13 14h4"/>',
  tlFit: '<path d="M3 6v12M21 6v12"/><rect x="6" y="9" width="5" height="6" rx="1"/><rect x="13" y="9" width="5" height="6" rx="1"/>',
  trackAdd: '<rect x="3" y="4" width="11" height="5" rx="1.5"/><rect x="3" y="11" width="11" height="5" rx="1.5"/><path d="M19 14v7M15.5 17.5h7"/>',
  trackVisual: '<rect x="2.5" y="6" width="19" height="12" rx="1.5"/><path d="M8.5 6v12M15.5 6v12"/><path d="M11 10.5v3l2.5-1.5z"/>',
  trackAudio: '<rect x="2.5" y="6" width="19" height="12" rx="1.5"/><path d="M6 12h.01M9 10v4M12 8.5v7M15 10v4M18 12h.01"/>',
  trackMute: `${SCREEN}<path d="M6 10h2l3-2.5v9L8 14H6z"/><path d="M14 10l4 4M18 10l-4 4"/>`,
  trackHide: '<path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z"/><circle cx="12" cy="12" r="2.5"/><path d="M4 4l16 16"/>',
  trackLock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3M12 14.5v2.5"/>',
  playhead: '<path d="M8.5 3h7v3.5L12 10 8.5 6.5z"/><path d="M12 10v11M3 17v4M7 18.5v2.5M17 18.5v2.5M21 17v4"/>',
  selectAfter: '<path d="M6 3v18"/><rect x="9" y="6" width="12" height="12" rx="1.5" stroke-dasharray="2.5 2"/><path d="M12 12h5M15 10l2 2-2 2"/>',

  // ── clip
  speedClip: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M7 9l3 3-3 3M12 9l3 3-3 3"/>',
  reverseClip: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M17 12H7M10 9l-3 3 3 3"/>',
  freezeFrame: `${SCREEN}<path d="M12 7.5v9M8.1 9.75l7.8 4.5M8.1 14.25l7.8-4.5"/>`,
  chromaKey: '<rect x="2.5" y="4" width="19" height="16" rx="2" stroke-dasharray="3 2"/><circle cx="12" cy="10" r="2.5"/><path d="M7.5 20a4.5 4.5 0 0 1 9 0"/>',
  cropClip: '<path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M2 6h14a2 2 0 0 1 2 2v14"/>',
  rotateCw: '<rect x="3" y="10" width="10" height="10" rx="1.5"/><path d="M9 4.5h5a6 6 0 0 1 6 6v1.5"/><path d="M17.5 9.5L20 12l2.5-2.5"/>',
  rotateCcw: '<rect x="11" y="10" width="10" height="10" rx="1.5"/><path d="M15 4.5h-5a6 6 0 0 0-6 6v1.5"/><path d="M6.5 9.5L4 12l-2.5-2.5"/>',
  fitFill: '<rect x="4" y="6.5" width="16" height="11" rx="1" fill="currentColor" fill-opacity="0.35"/><rect x="2" y="3" width="20" height="18" rx="2" stroke-dasharray="2 2"/>',
  fitContain: '<rect x="3" y="4" width="18" height="16" rx="1.5"/><rect x="8.5" y="6.5" width="7" height="11" rx="1"/>',
  fitStretch: '<rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="M6.5 12h11M9 9.5L6.5 12 9 14.5M15 9.5l2.5 2.5-2.5 2.5"/>',
  adjustSliders: '<path d="M4 6h3M11 6h9M4 12h9M17 12h3M4 18h5M13 18h7"/><circle cx="9" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="11" cy="18" r="2"/>',
  filters: '<circle cx="12" cy="8.5" r="5"/><circle cx="8.5" cy="15" r="5"/><circle cx="15.5" cy="15" r="5"/>',
  effects: '<path d="M3.5 20.5l10-10"/><path d="M16 3l1.2 2.8L20 7l-2.8 1.2L16 11l-1.2-2.8L12 7l2.8-1.2z"/><path d="M6 6h.01M20 15h.01M9 3.5h.01"/>',
  animIn: '<rect x="11" y="7" width="10" height="10" rx="2"/><path d="M3 9h5M5 12h3.5M3 15h5"/>',
  animOut: '<rect x="3" y="7" width="10" height="10" rx="2" stroke-dasharray="2.5 2"/><path d="M16 9h5M15.5 12h3.5M16 15h5"/>',
  motionPan: `${SCREEN}<rect x="5" y="7" width="6" height="5" rx="1"/><path d="M11.5 13l5 3.5M17.5 13.5v3.5H14"/>`,
  transitionAdd: '<rect x="2.5" y="8" width="7" height="11" rx="1.5"/><rect x="14.5" y="8" width="7" height="11" rx="1.5"/><path d="M9.5 10l5 7M14.5 10l-5 7M12 2.5v4M10 4.5h4"/>',
  pip: `${SCREEN}<rect x="12" y="11" width="7" height="6" rx="1"/>`,
  resetClip: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 3.5v5h5"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/>',

  // ── transport
  skipStart: '<path d="M4 5v14"/><path d="M13 5l-7 7 7 7zM21 5l-7 7 7 7z"/>',
  skipEnd: '<path d="M20 5v14"/><path d="M11 5l7 7-7 7zM3 5l7 7-7 7z"/>',
  frameBack: '<rect x="12" y="6" width="9" height="12" rx="1.5"/><path d="M9 8l-4 4 4 4"/>',
  frameForward: '<rect x="3" y="6" width="9" height="12" rx="1.5"/><path d="M15 8l4 4-4 4"/>',
  loopPlay: '<path d="M17 3l3 3-3 3"/><path d="M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3"/><path d="M20 13v2a3 3 0 0 1-3 3H4"/>',
  snapshot: '<path d="M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/>',
  previewQuality: `${FRAME}<text x="12" y="14.8" font-size="7.5" ${TXT}>HD</text>`,
  safeArea: `${SCREEN}<rect x="6" y="7.5" width="12" height="9" rx="0.5" stroke-dasharray="2 1.8"/>`,

  // ── captions
  captions: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M10.5 10a2.5 2.5 0 1 0 0 4M17 10a2.5 2.5 0 1 0 0 4"/>',
  captionImport: '<rect x="8.5" y="7" width="13" height="10" rx="2"/><path d="M14 10.5a1.8 1.8 0 1 0 0 3M18.5 10.5a1.8 1.8 0 1 0 0 3"/><path d="M2 12h5M4.5 9.5L7 12l-2.5 2.5"/>',
  captionExport: '<rect x="2.5" y="7" width="13" height="10" rx="2"/><path d="M8 10.5a1.8 1.8 0 1 0 0 3M12.5 10.5a1.8 1.8 0 1 0 0 3"/><path d="M17 12h5M19.5 9.5L22 12l-2.5 2.5"/>',
  captionScript: '<rect x="3" y="13" width="18" height="8" rx="2"/><path d="M6 17h6M14 17h4"/><path d="M5 4h14M5 8h10"/>',

  // ── brand
  brandKit: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/><path d="M12 10.5l1 2 2.2.3-1.6 1.5.4 2.2-2-1-2 1 .4-2.2-1.6-1.5 2.2-.3z"/>',
  logo: '<circle cx="12" cy="12" r="9"/><path d="M8 16c0-5 3-8 8-8 0 5-3 8-8 8zM8 16l4-4"/>',
  brandColors: `<rect x="3" y="3" width="7" height="18" rx="2"/><path d="M10 8l4.5-3 4 6-8.5 5.5"/><path d="M10 15h9a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2H6.5"/><circle cx="6.5" cy="17" r="1.2" ${FILL}/>`,

  // ── menus
  menuClip: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M7.5 12h.01M12 12h.01M16.5 12h.01" stroke-width="2.6"/>',
  menuInsert: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M12 7.5v9M7.5 12h9"/>',

  // ── colour adjustment rows
  adjBrightness: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  adjContrast: `<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" ${FILL}/>`,
  adjSaturation: '<path d="M12 3s6.5 7 6.5 11.5a6.5 6.5 0 0 1-13 0C5.5 10 12 3 12 3z"/><path d="M8.8 14.5a3.2 3.2 0 0 0 3.2 3.2"/>',
  adjExposure: '<rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M20.5 3.5l-17 17M6 8.5h5M8.5 6v5M13.5 16h4.5"/>',
  adjTemperature: '<path d="M9.5 14.5V5a2.5 2.5 0 0 1 5 0v9.5a4.5 4.5 0 1 1-5 0z"/><path d="M12 9v7.5"/><path d="M17.5 6h2.5M17.5 9.5h2.5"/>',
  adjTint: '<path d="M14.5 4.5l5 5M17 7l-9 9-3 .5.5-3 9-9"/><path d="M5 21.5a1.6 1.6 0 0 1-1.6-1.6c0-1 1.6-2.6 1.6-2.6s1.6 1.6 1.6 2.6A1.6 1.6 0 0 1 5 21.5z"/>',
  adjHue: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3"/><path d="M12 3.5V9M12 15v5.5M4.6 7.75l4.8 2.75M14.6 13.5l4.8 2.75M4.6 16.25l4.8-2.75M14.6 10.5l4.8-2.75"/>',
  adjHighlights: `<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12a8.5 8.5 0 0 1 17 0z" ${FILL}/>`,
  adjShadows: `<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12a8.5 8.5 0 0 0 17 0z" ${FILL}/>`,
  adjVignette: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5" stroke-dasharray="2 1.6"/>',
  adjGrain: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M7 7h.01M12 8h.01M17 7h.01M9 12h.01M15 11h.01M7 17h.01M12 15h.01M17 17h.01M11 18h.01" stroke-width="2.4"/>',
  adjSharpen: `<path d="M12 3l8.5 17h-17z"/><path d="M12 10l3.5 7h-7z" ${FILL}/>`,
  adjFade: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 7v10"/><path d="M12 7v10" opacity="0.6"/><path d="M16 7v10" opacity="0.3"/>',

  // ── aspect ratios: a frame of that shape
  aspectWide: '<rect x="2" y="6.4" width="20" height="11.2" rx="1.5"/>',
  aspectTall: '<rect x="6.4" y="2" width="11.2" height="20" rx="1.5"/>',
  aspectSquare: '<rect x="4.5" y="4.5" width="15" height="15" rx="1.5"/>',
  aspectPortrait: '<rect x="4.4" y="2.5" width="15.2" height="19" rx="1.5"/>',
  aspectClassic: '<rect x="2" y="4.5" width="20" height="15" rx="1.5"/>',
  aspectCinema: '<rect x="2" y="7.7" width="20" height="8.6" rx="1.5"/>',
  aspectPhoto: '<rect x="5.35" y="2" width="13.3" height="20" rx="1.5"/>',

  // ── visual effects: a tiny picture of each
  fxBlur: '<circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="7" stroke-dasharray="1.5 2.5" opacity="0.7"/><circle cx="12" cy="12" r="9.5" stroke-dasharray="1 3" opacity="0.4"/>',
  fxSharpen: '<path d="M12 3l3 9-3 9-3-9z"/><path d="M3 12h4M17 12h4"/>',
  fxPixelate: '<rect x="3" y="3" width="18" height="18" rx="1"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/><path d="M3 3h6v6H3zM15 9h6v6h-6zM9 15h6v6H9z" fill="currentColor" stroke="none" opacity="0.6"/>',
  fxGlitch: '<path d="M3 5h10M9 9h12M5 13h8M15 13h4M7 17h13M4 21h7"/>',
  fxRgb: '<rect x="3" y="3" width="12" height="12" rx="2"/><rect x="6" y="6" width="12" height="12" rx="2" opacity="0.65"/><rect x="9" y="9" width="12" height="12" rx="2" opacity="0.35"/>',
  fxVhs: '<rect x="2.5" y="5" width="19" height="14" rx="2"/><circle cx="8" cy="11" r="2"/><circle cx="16" cy="11" r="2"/><path d="M10 11h4M7 16h10"/>',
  fxGrain: `${SCREEN}<path d="M6 8h.01M10 7h.01M14 9h.01M18 7h.01M7 12h.01M11 11h.01M16 13h.01M6 16h.01M10 15h.01M13 17h.01M18 16h.01" stroke-width="2.2"/>`,
  fxVignette: `${SCREEN}<path fill-rule="evenodd" d="M2.5 6a2 2 0 0 1 2-2h15a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2zM5 12a7 5.5 0 1 0 14 0a7 5.5 0 1 0-14 0z" ${SOFT}/><ellipse cx="12" cy="12" rx="7" ry="5.5"/>`,
  fxGlow: `<circle cx="12" cy="12" r="4.5" ${FILL}/><circle cx="12" cy="12" r="7.5" opacity="0.45"/><path d="M12 2v1.5M12 20.5V22M2 12h1.5M20.5 12H22M4.9 4.9l1 1M18.1 18.1l1 1M4.9 19.1l1-1M18.1 5.9l1-1" opacity="0.7"/>`,
  fxInvert: `<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 21L21 3v16a2 2 0 0 1-2 2z" ${FILL}/>`,
  fxPosterize: '<path d="M3 20v-4h4.5v-4H12V8h4.5V4H21v16z"/>',
  fxEdges: '<path d="M3 19l6-10 4 6 3-4 5 8H3"/><circle cx="17" cy="6" r="2"/>',
  fxHalftone: halftone,
  fxMirror: '<path d="M3 12h18"/><path d="M6 10l4-6 4 4 2-2 3 4z"/><path d="M6 14l4 6 4-4 2 2 3-4z" opacity="0.45"/>',
  fxKaleido: '<path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z"/><path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9"/>',
  fxWave: '<path d="M3 7c3-3 6 3 9 0s6-3 9 0M3 12c3-3 6 3 9 0s6-3 9 0M3 17c3-3 6 3 9 0s6-3 9 0"/>',
  fxFisheye: '<circle cx="12" cy="12" r="9"/><path d="M12 3v18M3 12h18M7.5 4.2c-2 5-2 10.6 0 15.6M16.5 4.2c2 5 2 10.6 0 15.6M4.2 7.5c5-2 10.6-2 15.6 0M4.2 16.5c5 2 10.6 2 15.6 0"/>',
  fxShake: '<rect x="7" y="5" width="10" height="14" rx="2"/><path d="M4 8v8M20 8v8M1.5 10v4M22.5 10v4"/>',
  fxPulse: '<path d="M2.5 12h4l2-5 3 10 2.5-7 1.5 2h6"/>',
  fxFlicker: '<path d="M13 2L5 13h6l-1 9 8-12h-6z"/>',
  fxScan: `${SCREEN}<path d="M2.5 8.5h19M2.5 15.5h19" opacity="0.45"/><path d="M5 12h14" stroke-width="2.6"/>`,
  fxDuotone: `<circle cx="12" cy="12" r="8.5"/><path d="M6 18L18 6a8.5 8.5 0 0 1-12 12z" ${SOFT}/>`,

  // ── transitions: a tiny picture of each (B is the soft-filled part)
  trCross: '<rect x="2.5" y="3" width="12" height="10" rx="1.5"/><rect x="9.5" y="11" width="12" height="10" rx="1.5" fill="currentColor" fill-opacity="0.35"/>',
  trBlack: '<rect x="2" y="7" width="6" height="10" rx="1"/><rect x="9" y="7" width="6" height="10" rx="1" fill="currentColor"/><rect x="16" y="7" width="6" height="10" rx="1"/>',
  trWhite: `<rect x="2" y="8" width="5" height="8" rx="1" ${SOFT}/><rect x="9" y="7.5" width="6" height="9" rx="1"/><rect x="17" y="8" width="5" height="8" rx="1" ${SOFT}/><path d="M12 3v2.5M12 18.5V21"/>`,
  trWipeL: `${FRAME}<path d="M13 5h6.5a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H13z" ${SOFT}/><path d="M13 5v14M10.5 12H5.5M7.5 10l-2 2 2 2"/>`,
  trWipeR: `${FRAME}<path d="M11 5H4.5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2H11z" ${SOFT}/><path d="M11 5v14M13.5 12h5M16.5 10l2 2-2 2"/>`,
  trWipeU: `${SCREEN}<path d="M2.5 13h19v5a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2z" ${SOFT}/><path d="M2.5 13h19M12 11V6.5M10 8.5l2-2 2 2"/>`,
  trWipeD: `${SCREEN}<path d="M2.5 11h19V6a2 2 0 0 0-2-2h-15a2 2 0 0 0-2 2z" ${SOFT}/><path d="M2.5 11h19M12 13v4.5M10 15.5l2 2 2-2"/>`,
  trSlideL: '<rect x="2.5" y="6" width="8" height="12" rx="1.5"/><rect x="12" y="6" width="9.5" height="12" rx="1.5" fill="currentColor" fill-opacity="0.35"/><path d="M19 12h-4.5M16.5 10l-2 2 2 2"/>',
  trSlideR: '<rect x="13.5" y="6" width="8" height="12" rx="1.5"/><rect x="2.5" y="6" width="9.5" height="12" rx="1.5" fill="currentColor" fill-opacity="0.35"/><path d="M5 12h4.5M7.5 10l2 2-2 2"/>',
  trSlideU: '<rect x="4" y="2.5" width="16" height="7" rx="1.5"/><rect x="4" y="11" width="16" height="10.5" rx="1.5" fill="currentColor" fill-opacity="0.35"/><path d="M12 19v-5M10 16l2-2 2 2"/>',
  trSlideD: '<rect x="4" y="14.5" width="16" height="7" rx="1.5"/><rect x="4" y="2.5" width="16" height="10.5" rx="1.5" fill="currentColor" fill-opacity="0.35"/><path d="M12 5v5M10 8l2 2 2-2"/>',
  trCover: '<rect x="2.5" y="6" width="19" height="13" rx="2"/><rect x="10" y="3" width="11.5" height="13" rx="1.5" fill="currentColor" fill-opacity="0.45"/><path d="M8 10H4.5M6 8.5L4.5 10 6 11.5"/>',
  trZoomIn: `${SCREEN}<rect x="9" y="9.5" width="6" height="5" rx="1" ${SOFT}/><path d="M8 8.5L5.5 6.5M16 8.5l2.5-2M8 15.5l-2.5 2M16 15.5l2.5 2"/>`,
  trZoomOut: `${SCREEN}<rect x="9" y="9.5" width="6" height="5" rx="1"/><path d="M5 6.5l2.5 2M19 6.5l-2.5 2M5 17.5l2.5-2M19 17.5l-2.5-2"/>`,
  trCircle: `${SCREEN}<circle cx="12" cy="12" r="4.5" ${SOFT}/><circle cx="12" cy="12" r="6.5" stroke-dasharray="1.5 2"/>`,
  trCircleClose: '<rect x="2.5" y="4" width="19" height="16" rx="2" fill="currentColor" fill-opacity="0.35"/><circle cx="12" cy="12" r="4.5"/><path d="M12 5v2.5M12 16.5V19M5 12h2.5M16.5 12H19"/>',
  trDiagonal: `${FRAME}<path d="M9 19L17 5h2.5a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2z" ${SOFT}/><path d="M9 19L17 5"/>`,
  trDoors: `${FRAME}<rect x="10" y="5" width="4" height="14" ${SOFT}/><path d="M10 5v14M14 5v14M8 12H5M6.5 10.5L5 12l1.5 1.5M16 12h3M17.5 10.5L19 12l-1.5 1.5"/>`,
  trClock: `${SCREEN}<path d="M12 12V4h7.5a2 2 0 0 1 2 2v6z" ${SOFT}/><path d="M12 12V4M12 12h9.5"/><circle cx="12" cy="12" r="1" ${FILL}/>`,
  trBlur: `${FRAME}<circle cx="12" cy="12" r="2.5"/><circle cx="12" cy="12" r="5" stroke-dasharray="1.2 2" opacity="0.6"/>`,
  trSpin: '<rect x="7.5" y="9" width="9" height="9" rx="1.5" transform="rotate(15 12 13.5)"/><path d="M4.5 9A8 8 0 0 1 19 7M19 3v4h-4"/>',
  trFlash: `${FRAME}<path d="M12 7.5v2M12 14.5v2M7 12h2M15 12h2M8.8 8.8l1.2 1.2M14 14l1.2 1.2M8.8 15.2l1.2-1.2M14 10l1.2-1.2"/>`,
  trGlitch: `${FRAME}<path d="M5 9h7M10 12h9M4.5 15h6" stroke-width="2.4"/>`,
  trPixel: `${SCREEN}<path d="M12 4h4.75v5.33H12zM16.75 9.33h4.75v5.34h-4.75zM12 14.67h4.75V20H12zM7.25 9.33H12v5.34H7.25z" ${SOFT}/>`,
  trBlinds: `${FRAME}<path d="M7 5h2.5v14H7zM12 5h2.5v14H12zM17 5h2.5v14H17z" ${SOFT}/><path d="M7 5v14M12 5v14M17 5v14"/>`,
  trHeart: `${FRAME}<path d="M12 16.5s-4.5-2.8-4.5-5.6A2.3 2.3 0 0 1 12 9.6a2.3 2.3 0 0 1 4.5 1.3c0 2.8-4.5 5.6-4.5 5.6z" fill="currentColor" fill-opacity="0.45"/>`,
  trChecker: `${FRAME}<path d="M6 6h4v4H6zM14 6h4v4h-4zM10 10h4v4h-4zM6 14h4v4H6zM14 14h4v4h-4z" ${SOFT}/><path d="M6 6h12v12H6z"/>`,

  // ── picture-in-picture layouts: the screen with a box in the named place
  layoutFull: `${SCREEN}${box(4.5, 6, 15, 12)}`,
  layoutFit: `${SCREEN}${box(8, 6, 8, 12)}`,
  layoutTL: `${SCREEN}${box(4.5, 6, 7, 5.5)}`,
  layoutTR: `${SCREEN}${box(12.5, 6, 7, 5.5)}`,
  layoutBL: `${SCREEN}${box(4.5, 12.5, 7, 5.5)}`,
  layoutBR: `${SCREEN}${box(12.5, 12.5, 7, 5.5)}`,
  layoutLeft: `${SCREEN}${box(4.5, 6, 7, 12)}`,
  layoutRight: `${SCREEN}${box(12.5, 6, 7, 12)}`,

  // ── moving backgrounds (start page chips): anim + the ANIMATIONS name, capitalised
  animFilmstrip: '<rect x="2" y="5" width="20" height="14" rx="1"/><path d="M2 8.5h20M2 15.5h20M8.5 8.5v7M15.5 8.5v7"/><path d="M4.5 6.8h1M8.5 6.8h1M12.5 6.8h1M16.5 6.8h1M4.5 17.2h1M8.5 17.2h1M12.5 17.2h1M16.5 17.2h1"/>',
  animTimeline: '<path d="M2.5 6h8M12.5 6h9M2.5 12h5M9.5 12h12M2.5 18h11M15.5 18h6" stroke-width="3" opacity="0.55"/><path d="M14 2.5v19"/>',
  animWaveform: '<path d="M2 12c2-7 3-7 5 0s3 7 5 0 3-7 5 0 3 7 5 0"/><path d="M2 12h20" opacity="0.3"/>',
  animClapper: '<rect x="3" y="10" width="15" height="10" rx="1"/><path d="M3 10l12.5-6.5 1.6 3"/><path d="M19.5 4l2-1M20 8h2M19.5 12l2 1"/>',
  animBokeh: '<circle cx="7" cy="8" r="4"/><circle cx="16.5" cy="6.5" r="2.5"/><circle cx="15" cy="15.5" r="5"/><circle cx="5.5" cy="17.5" r="2"/>',
  animEqualizer: '<path d="M4.5 21v-5M8.5 21V9M12.5 21v-8M16.5 21V7M20.5 21v-6"/><path d="M3.5 13h2M7.5 6h2M11.5 9.5h2M15.5 4h2M19.5 12h2"/>',
  animReels: '<circle cx="7" cy="9" r="4.5"/><circle cx="17" cy="9" r="4.5"/><circle cx="7" cy="9" r="1"/><circle cx="17" cy="9" r="1"/><path d="M3 20h18M7 13.5v6.5M17 13.5v6.5"/>',
  animColorbars: '<rect x="2.5" y="4" width="19" height="16" rx="1"/><path d="M5.2 4v12M7.9 4v12M10.6 4v12M13.4 4v12M16.1 4v12M18.8 4v12M2.5 16h19"/>',
  animScrub: `<rect x="2.5" y="3" width="19" height="11" rx="1.5"/><path d="M2.5 19h19"/><circle cx="10" cy="19" r="2.2" ${FILL}/><path d="M10.5 6.5v4l3-2z"/>`,
  animFrames: '<rect x="2.5" y="2.5" width="11" height="8" rx="1"/><rect x="7" y="8" width="11" height="8" rx="1"/><rect x="10.5" y="13.5" width="11" height="8" rx="1"/>',
  animLightleak: `<circle cx="5.5" cy="5.5" r="3" ${FILL}/><path d="M3 13L13 3M3 20L20 3"/><path d="M10 21L21 10" opacity="0.5"/>`,
  animSpectrum: '<path d="M3 19a9 9 0 0 1 18 0M6.5 19a5.5 5.5 0 0 1 11 0M10 19a2 2 0 0 1 4 0"/>',
  animCountdown: `<circle cx="12" cy="12" r="9"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3" opacity="0.5"/><text x="12" y="15.6" font-size="10" ${TXT}>3</text>`,
  animAperture: '<circle cx="12" cy="12" r="9"/><path d="M14.3 8l5.7 9.9M9.7 8h11.5M7.4 12l5.7-9.9M9.7 16L4 6.1M14.3 16H2.8M16.6 12l-5.7 9.9"/>',
  animConfetti: '<path d="M4 4l2 3M15 5l3-1M20 9l-1 3M6 12l2.5-1M12 10l1 2M16 15l3 1M8 18l-1 3M13 19l2.5 1"/><path d="M10 3.5h.01M4 16h.01M19.5 20h.01M11 15h.01" stroke-width="2.4"/>',
  animMosaic: '<rect x="2.5" y="2.5" width="19" height="19" rx="1.5"/><path d="M2.5 9h9V2.5M11.5 9v6.5H2.5M11.5 13h10M16 2.5V13M7 15.5v6M16 13v8.5"/>',

  // ── keyframes and automatic video
  keyframe: '<path d="M12 4l8 8-8 8-8-8z"/>',
  keyframeOn: `<path d="M12 4l8 8-8 8-8-8z" ${FILL}/>`,
  keyframePrev: '<path d="M14 6l-6 6 6 6z"/><path d="M5 6v12"/>',
  keyframeNext: '<path d="M10 6l6 6-6 6z"/><path d="M19 6v12"/>',
  keyframeClear: '<path d="M9 5l7 7-7 7-7-7z"/><path d="M15 9l6 6M21 9l-6 6"/>',
  easeLinear: '<path d="M4 20L20 4"/><circle cx="4" cy="20" r="1.5"/><circle cx="20" cy="4" r="1.5"/>',
  easeInOut: '<path d="M4 20c8 0 8-16 16-16"/><circle cx="4" cy="20" r="1.5"/><circle cx="20" cy="4" r="1.5"/>',
  easeHold: '<path d="M4 20h16V4"/><circle cx="4" cy="20" r="1.5"/><circle cx="20" cy="4" r="1.5"/>',
  autoVideo: '<rect x="2.5" y="6" width="14" height="13" rx="2"/><path d="M7.5 10v5l4-2.5z"/><path d="M19 2.5l.8 1.7 1.7.8-1.7.8-.8 1.7-.8-1.7-1.7-.8 1.7-.8z"/><path d="M19.5 11v2M18.5 12h2"/>',

  // ── generic glyphs used by shared code
  note: '<path d="M5 3h14a1 1 0 0 1 1 1v11l-6 6H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 21v-5a1 1 0 0 1 1-1h5M8 8h8M8 12h5"/>',
  arrowUp: '<path d="M12 20V4M5 11l7-7 7 7"/>',
  arrowDown: '<path d="M12 4v16M5 13l7 7 7-7"/>',
};
