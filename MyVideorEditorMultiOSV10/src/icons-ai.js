// AI feature icons (24×24 grid, drawn by icon() in icons.js with a 1.8 stroke in currentColor).
// Every entry is the inner SVG markup; no two entries (here or in icons.js) may be the same.

const FILL = 'fill="currentColor" stroke="none"';
/** A small four-point spark in the top right corner: "made by AI". */
const SPARK = `<path d="M19 1.8l.9 2.3 2.3.9-2.3.9-.9 2.3-.9-2.3-2.3-.9 2.3-.9z" ${FILL}/>`;

export const AI_ICONS = {
  download: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
  // Speech becoming captions: a caption box with two lines under a sound wave.
  aiCaptions: `<rect x="2.5" y="9" width="17" height="11" rx="2"/><path d="M6 14h6M6 17h9"/><path d="M3 5.5h1.5M6.5 3.5v4M9 4.5v2M11.5 3v5M14 4.5v2"/>${SPARK}`,
  // A person cut out of a checked background.
  aiCutout: `<rect x="2.5" y="3" width="19" height="18" rx="2" stroke-dasharray="2.5 2"/><circle cx="12" cy="9" r="3"/><path d="M6.5 21c.6-3.6 2.8-5.5 5.5-5.5s4.9 1.9 5.5 5.5"/>${SPARK}`,
  // Two speech bubbles, A and 가.
  aiTranslate: '<path d="M3 4h9a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H8l-3 2.5V12H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"/><path d="M5.5 9.8l1.5-4 1.5 4M6 8.6h2"/><path d="M21 10h-5v5h1.5v2.5l3-2.5h.5a1 1 0 0 0 1-1v-3a1 1 0 0 0-1-1z"/><path d="M17.5 12h2.5M18.7 12v2.2"/>',
  // A page being written with a spark.
  aiScript: `<path d="M5 3h9l4 4v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M7.5 10h7M7.5 13.5h7M7.5 17h4"/>${SPARK}`,
  // A big T with a spark: a suggested title.
  aiTitle: `<path d="M4 5h12M10 5v15M7.5 20h5"/><path d="M15 12h5M17.5 12v8"/>${SPARK}`,
};
