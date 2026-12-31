// Line icons for the bars; they take the text colour.
const LINE = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  forward: '<path d="M9 5l7 7-7 7"/>',
  up: '<path d="M12 19V6M6 12l6-6 6 6"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.2-5.5M20 4v5h-5"/>',
  sidebar: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M10 5v14"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="M7 7l10 10M17 7 7 17"/>',
  min: '<path d="M6 12h12"/>',
  max: '<rect x="6.5" y="6.5" width="11" height="11" rx="1.5"/>',
  restore: '<rect x="5.5" y="9" width="9.5" height="9.5" rx="1.5"/><path d="M9 6h8a1.5 1.5 0 0 1 1.5 1.5V15"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>',
  here: '<path d="M3 7h6l2 2h10v10H3z"/>',
  all: '<ellipse cx="12" cy="6.5" rx="7" ry="2.8"/><path d="M5 6.5v11c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8v-11M5 12c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8"/>',
  settings: '<path d="M8.2 4.4h7.6L20.4 12l-4.6 7.6H8.2L3.6 12z"/><circle cx="12" cy="12" r="3"/>',
  dots: '<path d="M6 12h.01M12 12h.01M18 12h.01" stroke-width="3"/>',
  sortUp: '<path d="M7 14l5-5 5 5"/>',
  sortDown: '<path d="M7 10l5 5 5-5"/>',
};

const disc = (fill, body) => `<circle cx="12" cy="12" r="9" fill="${fill}"/>${body}`;
const white = (d, width = 2.2) => `<path d="${d}" fill="none" stroke="#fff" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
const folder = (back, front) => `<path d="M3 5.5h7l2 2.5h9v3H3z" fill="${back}"/><rect x="3" y="9" width="18" height="11" rx="1.6" fill="${front}"/>`;
const sheet = (color, body) => `<path d="M6 2.8h8l5 5v12.4a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20.2V4.3A1.5 1.5 0 0 1 6.5 2.8z" fill="#f7f9fc" stroke="${color}" stroke-width="1.3"/><path d="M14 2.8v5h5z" fill="${color}"/>${body}`;
const drive = (color, light) => `<rect x="3" y="7" width="18" height="11" rx="2.4" fill="${color}"/><rect x="5.5" y="9.5" width="9" height="2" rx="1" fill="#fff" opacity=".85"/><circle cx="17.5" cy="14.8" r="1.3" fill="${light}"/>`;

const COLOR = {
  // Things
  folder: folder("#e8a020", "#ffd056"),
  image: '<rect x="3" y="4" width="18" height="16" rx="2.2" fill="#2f94ff"/><circle cx="8.5" cy="9" r="2" fill="#ffc428"/><path d="M3 15.5 8 11l3.2 2.800L14 11l7 5.200V17.800A2.2 2.2 0 0 1 18.8 20H5.200A2.2 2.2 0 0 1 3 17.800z" fill="#20b060"/>',
  video: '<rect x="2.5" y="5" width="19" height="14" rx="2.4" fill="#7c5cff"/><path d="M10 8.800v6.400l5.2-3.200z" fill="#fff"/>',
  audio: disc("#e84a8a", '<path d="M10 15.800V8.200l5.5-1.400v7.4" fill="none" stroke="#fff" stroke-width="1.7" stroke-linejoin="round"/><circle cx="8.6" cy="15.8" r="1.7" fill="#fff"/><circle cx="14.1" cy="14.3" r="1.7" fill="#fff"/>'),
  archive: sheet("#b7791f", '<path d="M10 4v2M12 6v2M10 8v2M12 10v2" stroke="#b7791f" stroke-width="1.7"/><rect x="9.3" y="13" width="3.6" height="4.6" rx="1" fill="#e8a020"/>'),
  pdf: sheet("#e5484d", '<rect x="7.5" y="12" width="9" height="6" rx="1.2" fill="#e5484d"/><path d="M9.5 15h5" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>'),
  document: sheet("#2470e6", '<path d="M8 11h8M8 14h8M8 17h5" stroke="#2470e6" stroke-width="1.5" stroke-linecap="round"/>'),
  sheet: sheet("#1e9a56", '<path d="M8 11h8v7H8zM8 14.500h8M12 11v7" fill="none" stroke="#1e9a56" stroke-width="1.4"/>'),
  slides: sheet("#e8712a", '<rect x="8" y="11" width="8" height="5.5" rx="1" fill="#e8712a"/><path d="M12 16.500v2" stroke="#e8712a" stroke-width="1.5"/>'),
  text: sheet("#7c8b9c", '<path d="M8 11h8M8 14h6M8 17h8" stroke="#7c8b9c" stroke-width="1.4" stroke-linecap="round"/>'),
  code: sheet("#7c5cff", '<path d="M10 11.5 7.8 14l2.2 2.500M14 11.500l2.2 2.5-2.2 2.5" fill="none" stroke="#7c5cff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'),
  program: '<rect x="3" y="4" width="18" height="16" rx="2.4" fill="#2470e6"/><path d="M3 8.500h18" stroke="#fff" stroke-width="1.5"/><circle cx="12" cy="14.2" r="2.9" fill="#ffc428"/>',
  script: '<rect x="3" y="4" width="18" height="16" rx="2.4" fill="#33404f"/><path d="M7 9l3 3-3 3M12.5 15H17" fill="none" stroke="#6ee7a0" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  font: sheet("#14a8b0", '<path d="M9 18l3-7.500L15 18M10 15.600h4" fill="none" stroke="#14a8b0" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'),
  shortcut: sheet("#2f94ff", '<path d="M9 17v-2a2.5 2.5 0 0 1 2.5-2.500H15M13 10.300l2.5 2.2-2.5 2.2" fill="none" stroke="#2f94ff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>'),
  file: sheet("#93a1b1", ""),
  // Places
  home: '<path d="M12 3.5 3 11h2.500v8.500h13V11H21z" fill="#2f94ff"/><rect x="10" y="13" width="4" height="6.5" rx=".8" fill="#fff"/>',
  desktop: '<rect x="3" y="4" width="18" height="12.5" rx="2" fill="#14a8b0"/><path d="M9 20h6M12 16.500V20" stroke="#14a8b0" stroke-width="2" stroke-linecap="round"/><rect x="5.5" y="6.5" width="4" height="3" rx=".8" fill="#fff"/>',
  downloads: disc("#20b060", white("M12 7v8M8.7 12l3.3 3.3 3.3-3.3")),
  documents: sheet("#2470e6", '<path d="M8 11h8M8 14h8M8 17h5" stroke="#2470e6" stroke-width="1.5" stroke-linecap="round"/>'),
  fixed: drive("#5f7186", "#6ee7a0"),
  removable: drive("#e8712a", "#fff"),
  network: `${drive("#2470e6", "#6ee7a0")}<path d="M12 18v3M7 21h10" stroke="#2470e6" stroke-width="1.6" stroke-linecap="round"/>`,
  optical: disc("#8f7bd8", '<circle cx="12" cy="12" r="2.8" fill="#fff"/>'),
  // Commands
  open: `${folder("#c98612", "#f4b63c")}<path d="M9 14.500h6M12.8 12.200l2.3 2.3-2.3 2.3" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>`,
  openTab: '<path d="M3 9V6.500A1.5 1.5 0 0 1 4.5 5h6L12 8h7.500A1.5 1.5 0 0 1 21 9.500v9a1.5 1.5 0 0 1-1.5 1.500h-15A1.5 1.5 0 0 1 3 18.500z" fill="#14a8b0"/><path d="M12 11v6M9 14h6" stroke="#fff" stroke-width="2" stroke-linecap="round"/>',
  window: '<rect x="2.5" y="3.5" width="15" height="13" rx="2.2" fill="#2f94ff"/><path d="M2.5 7.600h15" stroke="#fff" stroke-width="1.8"/><circle cx="17.5" cy="17.5" r="5" fill="#20b060"/><path d="M17.5 15v5M15 17.500h5" stroke="#fff" stroke-width="2" stroke-linecap="round"/>',
  openWith: '<rect x="3" y="3" width="8" height="8" rx="2" fill="#2f94ff"/><rect x="13" y="3" width="8" height="8" rx="2" fill="#20b060"/><rect x="3" y="13" width="8" height="8" rx="2" fill="#ffba30"/><rect x="13" y="13" width="8" height="8" rx="2" fill="#e5484d"/>',
  goTo: `${folder("#0f8f97", "#2cc4cc")}<circle cx="12" cy="14.5" r="2.4" fill="#fff"/>`,
  reveal: '<circle cx="10.5" cy="10.5" r="7" fill="#7ec8ff" stroke="#2470e6" stroke-width="2"/><path d="M16 16l4.5 4.5" stroke="#2470e6" stroke-width="3" stroke-linecap="round"/>',
  terminal: '<rect x="3" y="4" width="18" height="16" rx="2.4" fill="#33404f"/><path d="M7 9l3 3-3 3M12.5 15H17" fill="none" stroke="#6ee7a0" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  cut: '<path d="M7 4l8 11M17 4 9 15" stroke="#7c8b9c" stroke-width="2.2" stroke-linecap="round"/><circle cx="7.5" cy="17.5" r="2.6" fill="none" stroke="#e5484d" stroke-width="2"/><circle cx="16.5" cy="17.5" r="2.6" fill="none" stroke="#e5484d" stroke-width="2"/>',
  copy: '<rect x="8" y="7" width="12" height="13" rx="2" fill="#14a8b0"/><rect x="4" y="4" width="12" height="13" rx="2" fill="#fff" stroke="#2f94ff" stroke-width="1.6"/>',
  paste: '<rect x="6" y="6" width="13" height="15" rx="2" fill="#fff" stroke="#2470e6" stroke-width="1.6"/><rect x="9" y="3.5" width="7" height="5" rx="1.2" fill="#f4b028"/><rect x="8.5" y="12" width="8" height="2" rx="1" fill="#2f94ff"/><rect x="8.5" y="16" width="5" height="2" rx="1" fill="#20b060"/>',
  rename: '<path d="M4 20l1-4.500L16 4.5 19.5 8 8.5 19z" fill="#ffba30"/><path d="M16 4.5 19.5 8l1.2-1.200a1.5 1.5 0 0 0 0-2.200l-1.3-1.300a1.5 1.5 0 0 0-2.2 0z" fill="#e5484d"/><path d="M4 20l1-4.500L8.5 19z" fill="#33404f"/>',
  trash: '<path d="M9 3.500h6l1 2.200H8z" fill="#ff8c24"/><rect x="5" y="6.2" width="14" height="2.2" rx="1" fill="#e5484d"/><path d="M7.2 8.800h9.600L16 20H8z" fill="#e5484d"/>',
  link: '<path d="M10 14l4-4M8.5 11.5 6 14a3.5 3.5 0 0 0 5 5l2-2M15.5 12.5 18 10a3.5 3.5 0 0 0-5-5l-2 2" fill="none" stroke="#2f94ff" stroke-width="2.2" stroke-linecap="round"/>',
  star: '<path d="M12 3.200l2.7 5.6 6.1.8-4.5 4.2 1.2 6.1-5.5-3-5.5 3 1.2-6.100L3.2 9.600l6.1-.8z" fill="#ffba30"/>',
  unstar: '<path d="M12 3.200l2.7 5.6 6.1.8-4.5 4.2 1.2 6.1-5.5-3-5.5 3 1.2-6.100L3.2 9.600l6.1-.8z" fill="#b9c3cf"/><path d="M5 19 19 5" stroke="#e5484d" stroke-width="2.2" stroke-linecap="round"/>',
  about: disc("#2f94ff", '<circle cx="12" cy="8.2" r="1.3" fill="#fff"/><rect x="10.8" y="11" width="2.4" height="6" rx="1" fill="#fff"/>'),
  info: '<rect x="4" y="3" width="16" height="18" rx="2.4" fill="#8f7bd8"/><circle cx="12" cy="7.8" r="1.3" fill="#fff"/><path d="M12 11v6" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>',
  newFolder: `${folder("#e8a020", "#ffd056")}<circle cx="17.5" cy="17" r="5" fill="#20b060"/><path d="M17.5 14.500v5M15 17h5" stroke="#fff" stroke-width="1.9" stroke-linecap="round"/>`,
  newFile: `${sheet("#2f94ff", "")}<circle cx="16.5" cy="17" r="5" fill="#20b060"/><path d="M16.5 14.500v5M14 17h5" stroke="#fff" stroke-width="1.9" stroke-linecap="round"/>`,
  refresh: disc("#2f94ff", '<path d="M16.2 8.400a5 5 0 1 0 1.1 4.4" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/><path d="M16.2 5.200v4h-4" fill="none" stroke="#ffd15c" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>'),
  selectAll: '<rect x="3" y="3" width="18" height="18" rx="3" fill="#2f94ff" opacity=".35"/><rect x="6" y="6" width="12" height="12" rx="2" fill="#2470e6"/><path d="M8.8 12l2.3 2.3 4.2-4.4" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  redo: disc("#20b060", white("M14.5 7.5 17.2 10.2l-2.700 2.700M17 10.200h-6.300a3.2 3.2 0 0 0 0 6.400h2.800", 2)),
  viewList: '<rect x="3" y="4" width="4.5" height="4.5" rx="1.2" fill="#2f94ff"/><rect x="3" y="10" width="4.5" height="4.5" rx="1.2" fill="#20b060"/><rect x="3" y="16" width="4.5" height="4.5" rx="1.2" fill="#ff8c24"/><path d="M10.500 6.300H20M10.500 12.300H20M10.500 18.300H20" stroke="#93a1b1" stroke-width="2.4" stroke-linecap="round"/>',
  viewGrid: '<rect x="3.5" y="3.5" width="7.5" height="7.5" rx="1.8" fill="#2f94ff"/><rect x="13" y="3.5" width="7.5" height="7.5" rx="1.8" fill="#20b060"/><rect x="3.5" y="13" width="7.5" height="7.5" rx="1.8" fill="#ffba30"/><rect x="13" y="13" width="7.5" height="7.5" rx="1.8" fill="#8f7bd8"/>',
  undo: disc("#ff8c24", white("M9.5 7.5 6.8 10.200l2.7 2.700M7 10.200h6.300a3.2 3.2 0 0 1 0 6.400H10.5", 2)),
  eye: '<path d="M2 12s3.8-6.5 10-6.500S22 12 22 12s-3.8 6.5-10 6.500S2 12 2 12z" fill="#fff" stroke="#7c5cff" stroke-width="1.7"/><circle cx="12" cy="12" r="3.2" fill="#7c5cff"/>',
  settings: '<path fill="#ffba30" fill-rule="evenodd" d="M8.2 3.200h7.600L21 12l-5.2 8.800H8.200L3 12zM14.8 12a2.8 2.8 0 1 0-5.6 0 2.8 2.8 0 1 0 5.6 0z"/>',
  exit: '<rect x="4" y="4" width="9" height="16" rx="1.5" fill="#2470e6"/><path d="M11 12h8M16 8.5 19.5 12 16 15.5" fill="none" stroke="#e5484d" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  show: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5" fill="#2f94ff"/><path d="M3.5 9h17" stroke="#fff" stroke-width="2"/><rect x="6" y="12" width="8" height="4" rx="1" fill="#fff"/>',
  hide: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5" fill="#93a1b1"/><path d="M7.5 15.500h9" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/>',
  move: disc("#14a8b0", white("M7 12h9M12.5 8.5 16 12l-3.5 3.5")),
  // Dialogs
  ok: disc("#20b060", white("M7.8 12.300l3 3 5.6-6")),
  cancel: disc("#e5484d", white("M8.5 8.500l7 7M15.5 8.500l-7 7")),
  defaults: disc("#8f7bd8", '<path d="M8 8.500a5 5 0 1 1-1 4.5" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round"/><path d="M7.5 5.800v3.400h3.4" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'),
  warning: '<path d="M12 3 22 20.500H2z" fill="#ffba30"/><path d="M12 9.500v5M12 17.500h.01" stroke="#33404f" stroke-width="2.2" stroke-linecap="round"/>',
  replace: disc("#e8712a", white("M7.5 9.500h8M13 7l2.7 2.500L13 12M16.5 14.500h-8M11 12l-2.7 2.500L11 17", 1.7)),
  both: '<rect x="3" y="5" width="11" height="14" rx="2" fill="#2f94ff"/><rect x="10" y="5" width="11" height="14" rx="2" fill="#20b060" stroke="#fff" stroke-width="1.2"/>',
  skip: disc("#7c8b9c", white("M8 8.500l4.5 3.500L8 15.500zM15.5 8.500v7")),
  general: '<rect x="3" y="3" width="18" height="18" rx="4" fill="#2470e6"/><path d="M7 8.500h10M7 12h10M7 15.500h10" stroke="#fff" stroke-width="1.5" stroke-linecap="round"/><circle cx="10" cy="8.5" r="1.8" fill="#ffc428"/><circle cx="14.5" cy="12" r="1.8" fill="#6ee7a0"/><circle cx="9" cy="15.5" r="1.8" fill="#ff8fb3"/>',
  look: '<path d="M12 3a9 9 0 0 0 0 18c1.5 0 2.2-.9 2.2-2 0-1.6-1.3-1.9-1.3-3.2 0-1.1.9-2 2-2H18a3.5 3.5 0 0 0 3-3.500C21 6.3 17 3 12 3z" fill="#f3dfc1" stroke="#b7791f" stroke-width="1.1"/><circle cx="7.5" cy="11.5" r="1.5" fill="#e5484d"/><circle cx="10" cy="7.5" r="1.5" fill="#2f94ff"/><circle cx="15" cy="7.5" r="1.5" fill="#20b060"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5" fill="#d9ecff" stroke="#2470e6" stroke-width="2.2"/><path d="M15.5 15.5 20.5 20.5" stroke="#e8712a" stroke-width="3.2" stroke-linecap="round"/>',
  picture: '<rect x="3" y="4" width="18" height="16" rx="2.2" fill="#14a8b0"/><circle cx="8.5" cy="9" r="2" fill="#ffc428"/><path d="M4 18l5-6 3.5 3.500L15 13l5 5z" fill="#fff"/>',
  "flag-ko": '<rect x="2" y="5.5" width="20" height="13" rx="2" fill="#fff" stroke="#d6dde6" stroke-width=".8"/><path d="M8.4 12a3.6 3.6 0 0 1 7.2 0z" fill="#cd2e3a"/><path d="M8.4 12a3.6 3.6 0 0 0 7.2 0 1.8 1.8 0 0 0-3.6 0 1.8 1.8 0 0 1-3.6 0z" fill="#0047a0"/><path d="M8.4 12a1.8 1.8 0 0 0 3.6 0z" fill="#cd2e3a"/><g stroke="#111" stroke-width=".7" stroke-linecap="round"><path d="M4.3 9.500l1.7-2M5.2 10.200l1.7-2M18 7.500l1.7 2M17.1 8.200l1.7 2M4.3 14.500l1.7 2M5.2 13.800l1.7 2M18 16.500l1.7-2M17.1 15.800l1.7-2"/></g>',
  "flag-en": '<clipPath id="gb"><rect x="2" y="5.5" width="20" height="13" rx="2"/></clipPath><g clip-path="url(#gb)" fill="none"><path d="M2 5.500h20v13H2z" fill="#012169"/><path d="M2 5.500l20 13M22 5.500l-20 13" stroke="#fff" stroke-width="3"/><path d="M2 5.500l20 13M22 5.500l-20 13" stroke="#c8102e" stroke-width="1.2"/><path d="M12 5.500v13M2 12h20" stroke="#fff" stroke-width="5"/><path d="M12 5.500v13M2 12h20" stroke="#c8102e" stroke-width="2.6"/></g>',
};
COLOR.pictures = COLOR.image;
COLOR.music = COLOR.audio;
COLOR.videos = COLOR.video;

export function line(name) {
  return `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${LINE[name]}</svg>`;
}

export function color(name) {
  return `<svg class="art" viewBox="0 0 24 24" aria-hidden="true">${COLOR[name] ?? COLOR.file}</svg>`;
}

/** Six dots that fill the lower right half of a square, all of them inside it. */
export function gripMark() {
  const dots = [[11, 1], [6, 6], [11, 6], [1, 11], [6, 11], [11, 11]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.3"/>`);
  return `<svg viewBox="-0.5 -0.5 13 13" aria-hidden="true">${dots.join("")}</svg>`;
}

export const hasLine = (name) => name in LINE;
export const hasColor = (name) => name in COLOR;
