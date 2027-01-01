// The icons of the windows for letters, paragraphs, numbering, styles, sections and pages
// (wordformat.js). The same 24×24 stroke style as icons.js (which merges them); one for each command.
const sheet = '<rect x="4.5" y="2.5" width="15" height="19" rx="1.5"/>';
const gear = '<circle cx="17.5" cy="17.5" r="2"/><path d="M17.5 13.8v1.5M17.5 19.7v1.5M13.8 17.5h1.5M19.7 17.5h1.5"/>';

export const FORMAT_ICONS = {
  // ── letters
  letterShape: `<path d="M2.5 17L8 3.5 13.5 17M4.6 12h6.8"/>${gear}`,
  lettersWider: '<path d="M6 14l6-10 6 10M8.4 10.2h7.2"/><path d="M3 19h18M5.5 16.5L3 19l2.5 2.5M18.5 16.5L21 19l-2.5 2.5"/>',
  lettersNarrower: '<path d="M9.5 14L12 4l2.5 10M10.4 10.5h3.2"/><path d="M2.5 19H9M15 19h6.5M6.5 16.5L9 19l-2.5 2.5M17.5 16.5L15 19l2.5 2.5"/>',
  hiddenText: '<path d="M5 15l5-11 5 11M6.8 11h6.4" stroke-dasharray="2 2"/><path d="M4 21L20 5"/><path d="M15 19h6"/>',
  selectSimilar: '<path d="M3 9l3-6 3 6M4 7h4M15 9l3-6 3 6M16 7h4M3 21l3-6 3 6M4 19h4"/><path d="M13 13l8 3-3.5 1.5L16 21z"/>',
  letterStyle: '<path d="M3 16L7.5 5 12 16M4.7 12h5.6"/><path d="M14 8h7M14 12h7M14 16h4"/><path d="M3 20h18"/>',
  // ── paragraphs and numbers
  paraShape: `<path d="M8 3.5H5.8a3.3 3.3 0 0 0 0 6.6H8M8 3.5v14M11.5 3.5v10M6.5 3.5H15"/>${gear}`,
  alignDistribute: '<path d="M6 5h12M6 10h12M6 15h12M6 20h12M2.5 3v18M21.5 3v18"/>',
  listShape: `<path d="M3 5h1.5v4M3 9h3M9 7h11M3.5 14.5h2.5l-2.5 4H6M9 16.5h3"/>${gear}`,
  listRestart: '<path d="M4 4.5h1.5V10M4 10h3M10.5 7H20M10.5 17H20"/><path d="M7.5 15.5A2.6 2.6 0 1 0 8 18M8 13.8v2h-2"/>',
  listContinue: '<path d="M10.5 7H20M10.5 17H20M3.5 5h3v5M5 14v6M3 17.5l2 2.5 2-2.5"/>',
  headingNumbers: '<path d="M3 4h1.5v5M3 9h3M8.5 6.5H21M7 12.5h1.3v4M7 16.5h2.6M12 14.5h9M11 20h1.2M14.5 20H21"/>',
  // ── styles
  ownStyle: '<path d="M8 3.5H5.8a3.3 3.3 0 0 0 0 6.6H8M8 3.5v14M11 3.5v8"/><circle cx="17" cy="15" r="3"/><path d="M12 21.5c.6-2.4 2.6-3.5 5-3.5s4.4 1.1 5 3.5"/>',
  newStyle: '<path d="M4 6V3.5h12V6M10 3.5V17M7.5 17h5"/><path d="M18.5 14v7M15 17.5h7"/>',
  deleteStyle: '<path d="M4 6V3.5h12V6M10 3.5V17M7.5 17h5"/><path d="M16 15l5 5M21 15l-5 5"/>',
  // ── sections and pages
  sectionBreakEven: '<path d="M5 9V3h14v6M5 15v6h14v-6"/><path d="M2 12h6M16 12h6"/><path d="M10.5 10.8a1.5 1.5 0 0 1 3 .2c0 1-3 1.8-3 3.2h3"/>',
  sectionBreakOdd: '<path d="M5 9V3h14v6M5 15v6h14v-6"/><path d="M2 12h6M16 12h6"/><path d="M10.7 10.3H12v4M10.7 14.3h2.6"/>',
  sectionSettings: `<path d="M19.5 11V4a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 4v16A1.5 1.5 0 0 0 6 21.5h6"/><path d="M4.5 9h15"/>${gear}`,
  columnSettings: `<path d="M3 4h7.5v16H3z"/><path d="M13.5 10.5V4H21v6.5M5 8h3.5M5 12h3.5M5 16h3.5"/>${gear}`,
  pageBorders: `${sheet}<rect x="7.5" y="5.5" width="9" height="13" stroke-dasharray="2 1.6"/>`,
  pageBackground: `${sheet}<path d="M4.5 14l9-11.5M4.5 20L18 3M8 21.5L19.5 7M13.5 21.5l6-7.5"/>`,
  pagePicture: `${sheet}<circle cx="9" cy="8" r="1.6"/><path d="M4.5 17l4.5-4.5 3.5 3 3-3.5 4 4.5"/>`,
  watermarkShape: `${sheet}<path d="M8 17.5l4.5-9 3 6.5M9.6 14.2l4.2-1.2"/>`,
  lineNumbering: '<path d="M9.5 5H21M9.5 10H21M9.5 15H21M9.5 20H21M3.5 3.5h1.2V7M3.3 13.2a1.3 1.3 0 0 1 2.6.1c0 .9-2.6 1.6-2.6 2.8h2.7M7.5 3v18"/>',
  hideOnPage: `${sheet}<path d="M7.5 6h9M7.5 18h9"/><path d="M8 14.5l8-5M8 9.5l8 5"/>`,
  newPageNumber: `${sheet}<path d="M10.7 8H12v6M10.4 14h3.2M8 18.5h8"/>`,
  pictureBullet: '<rect x="2.5" y="3" width="7" height="7" rx="1"/><path d="M2.5 8.7l2-2 1.6 1.5 1.2-1.2 2.2 2"/><rect x="2.5" y="14" width="7" height="7" rx="1"/><path d="M2.5 19.7l2-2 1.6 1.5 1.2-1.2 2.2 2M13 6.5h8.5M13 17.5h8.5"/>',
  headerFromHere: `${sheet}<path d="M7.5 6h5M4.5 11h15" /><path d="M16 3.8v4.4M13.8 6h4.4M12 13.5v5M9.8 16.3l2.2 2.2 2.2-2.2"/>`,
  masterAll: '<rect x="7.5" y="2.5" width="13" height="15" rx="1.2"/><path d="M16.5 17.5v4h-13v-15h4"/><path d="M10.5 7h7M10.5 13h7"/>',
  masterOdd: `${sheet}<path d="M7.5 6h9M7.5 18h9M10.7 9.3H12v5.4M10.5 14.7h3"/>`,
  masterEven: `${sheet}<path d="M7.5 6h9M7.5 18h9M10 10.4a1.9 1.9 0 0 1 3.9.2c0 1.5-3.9 2.5-3.9 4.1h4"/>`,
  masterLast: `${sheet}<path d="M7.5 6h9M7.5 18h9M9.5 9.5l3 2.5-3 2.5M15 9.3v5.4"/>`,
  printBooklet: '<path d="M12 6v14M12 6C9.5 4 6 3.5 2.5 4v14c3.5-.5 7 0 9.5 2 2.5-2 6-2.5 9.5-2V4C18 3.5 14.5 4 12 6z"/><path d="M5.5 8.5h3M15.5 8.5h3"/>',
  pagePictures: '<rect x="2.5" y="2.5" width="12" height="16" rx="1.2"/><path d="M17.5 6.5h2a2 2 0 0 1 2 2V19a2.5 2.5 0 0 1-2.5 2.5H8"/><circle cx="6.8" cy="7.5" r="1.4"/><path d="M2.5 15.5l4-4 3 3 1.8-2 3.2 3"/>',
  manyPages: '<rect x="2.5" y="3" width="5.4" height="7.6" rx=".8"/><rect x="9.3" y="3" width="5.4" height="7.6" rx=".8"/><rect x="16.1" y="3" width="5.4" height="7.6" rx=".8"/><rect x="2.5" y="13.4" width="5.4" height="7.6" rx=".8"/><rect x="9.3" y="13.4" width="5.4" height="7.6" rx=".8"/><path d="M16.6 17.2h4.4M18.8 15v4.4"/>',
  pageGrid: `${sheet}<path d="M4.5 7.5h15M4.5 12h15M4.5 16.5h15M9.5 2.5v19M14.5 2.5v19" stroke-width="1"/>`,
  headerLink: '<path d="M4 3h16v5H4zM4 16h16v5H4z"/><path d="M12 14.5v-5M9.8 11.5L12 9.3l2.2 2.2"/>',
  headerFirst: '<path d="M5 2.5h14v19H5zM5 8h14"/><path d="M8 5.3h8M11 12.2h1.2v5M10.8 17.2h2.8"/>',
  noteShape: `<path d="M4 3v12M4 15h8M7 19h4M8 4h12M8 8h12"/>${gear}`,
  docInfo: '<path d="M13 21.5H6A1.5 1.5 0 0 1 4.5 20V4A1.5 1.5 0 0 1 6 2.5h8l5 5V13"/><path d="M8 9h4M8 13h5M8 17h3"/><path d="M18 16v.01M18 18.5V22"/>',
};
