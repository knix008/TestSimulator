// Icons of the word processor's woeq commands: 24×24 strokes like icons.js, which merges them.
export const WOEQ_ICONS = {
  // The equation window's input modes. Visual: a fraction built up, with a caret in its slot.
  woeqVisual: '<path d="M6 11h9"/><rect x="8" y="3.5" width="5" height="5" rx="1"/><rect x="8" y="13.5" width="5" height="5" rx="1"/><path d="M18 4v16"/>',
  // TeX: a backslash command with its braces.
  woeqTex: '<path d="M3 5l5 14"/><path d="M13 6c-1.5 0-2 .8-2 2v2l-1 1 1 1v2c0 1.2.5 2 2 2"/><path d="M18 6c1.5 0 2 .8 2 2v2l1 1-1 1v2c0 1.2-.5 2-2 2"/>',
  // Linear: a fraction written on one line, a/b, with a base line.
  woeqLinear: '<path d="M4 15c0-2 1-3 2.5-3S9 13 9 15s-1 3-2.5 3S4 17 4 15z"/><path d="M9 12v6"/><path d="M11 19l4-14"/><path d="M17 6v12M17 13c0-1 1-1.5 2-1.5s2 1 2 3-1 3-2 3-2-.5-2-1.5"/><path d="M3 21h18"/>',
  // The HWP equation script: words over a box.
  woeqScript: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M6 9h4M12 9h6"/><path d="M6 13h6M14 13h4"/><path d="M6 17h3"/>',
  // A matrix of n × m cells in brackets.
  woeqMatrix: '<path d="M6 4H4v16h2M18 4h2v16h-2"/><path d="M8 8h2M14 8h2M8 12h2M14 12h2M8 16h2M14 16h2"/>',
  // Commands. One equation between built-up and linear: a fraction with arrows both ways.
  woeqToggleLinear: '<path d="M3 7h6"/><rect x="4.5" y="2.5" width="3" height="3" rx=".8"/><rect x="4.5" y="8.5" width="3" height="3" rx=".8"/><path d="M13 7h8M18 4l3 3-3 3"/><path d="M21 17h-8M16 14l-3 3 3 3"/><path d="M4 20l4-6"/>',
  // Every equation linear: three lines of a/b.
  woeqAllLinear: '<path d="M3 5h5M10 3l-2 4M11 5h5"/><path d="M3 12h5M10 10l-2 4M11 12h5"/><path d="M3 19h5M10 17l-2 4M11 19h5"/><path d="M19 4v16"/>',
  // Every equation built up: stacked fractions in a column.
  woeqAllProfessional: '<path d="M4 7h7M4 17h7"/><rect x="6" y="2.5" width="3" height="3" rx=".8"/><rect x="6" y="8.5" width="3" height="3" rx=".8"/><rect x="6" y="12.5" width="3" height="3" rx=".8"/><rect x="6" y="18.5" width="3" height="3" rx=".8"/><path d="M15 7h6M15 17h6"/>',
  // A display equation with its number at the right margin.
  woeqNumber: '<path d="M3 12h8"/><path d="M5 8l2-2 2 2M5 16l2 2 2-2"/><path d="M15 8c-1 1-1.5 2.5-1.5 4s.5 3 1.5 4M20 8c1 1 1.5 2.5 1.5 4s-.5 3-1.5 4"/><path d="M16.5 10l1-1v6"/>',
  // The Equations submenu: a sum beside a fraction.
  woeqMenu: '<path d="M10 5H3l4 7-4 7h7"/><path d="M14 12h7"/><path d="M17.5 6.5v3M17.5 14.5v3"/>',
};
