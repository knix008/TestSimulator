const PATHS = {
  dot: '<circle cx="12" cy="12" r="3"/>',
  blank: '<path d="M6 12h12"/>',
  save: '<path d="M5 4h11l3 3v13H5zM8 4v5h7M8 20v-6h8v6"/>',
  undo: '<path d="M8 8H4v4M4.5 12A8 8 0 1 0 7 6"/>',
  redo: '<path d="M16 8h4v4M19.5 12A8 8 0 1 1 17 6"/>',
  copy: '<path d="M8 8h10v12H8zM6 16H5a1 1 0 0 1-1-1V4h10v2"/>',
  print: '<path d="M7 8V4h10v4M7 16H5V9h14v7h-2M7 13h10v7H7z"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.2-5.5M20 4v5h-5"/>',
  settings: '<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M8.2 4.4h7.6L20.4 12l-4.6 7.6H8.2L3.6 12zM15.4 12a3.4 3.4 0 1 0-6.8 0 3.4 3.4 0 1 0 6.8 0z"/>',
  about: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 8h.01"/>',
  exit: '<path d="M10 5H6v14h4M10 12h9M16 8l4 4-4 4"/>',
  flagKr: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="3.2"/>',
  flagGb: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M12 6v12M2.5 12h19"/>',
  link: '<path d="M10 14l4-4M8 16l-2 2a4 4 0 0 1-6-6l2-2M16 8l2-2a4 4 0 0 1 6 6l-2 2"/>',
  font: '<path d="M5 19L12 5l7 14M8 14h8"/>',
  image: '<path d="M4 5h16v14H4zM8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4M4 16l5-4 3 3 2-2 6 5"/>',
  trash: '<path d="M4 7h16M9 7V5h6v2M7 7l1 13h8l1-13"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-3.5-3.5"/>',
  add: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  warning: '<path d="M12 4l9 16H3zM12 10v4M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 8h.01"/>',
  check: '<path d="M5 12l5 5L20 7"/>',
  eye: '<path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  list: '<path d="M4 7h16M4 12h16M4 17h10"/>',
  drag: '<path d="M5 6h14M5 10h14M5 14h14M5 18h14"/>',
  pagePrev: '<path d="M14.5 6l-6 6 6 6"/>',
  pageNext: '<path d="M9.5 6l6 6-6 6"/>',
  date: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/>',
  area: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><path d="M13.5 16.5l2.5 2.5 4.5-5"/>',
  sites: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.8 3.8 5.8 3.8 9S14.5 18.2 12 21c-2.5-2.8-3.8-5.8-3.8-9S9.5 5.8 12 3z"/>',
  windowMin: '<path d="M6 12h12"/>',
  windowMax: '<rect x="6.5" y="6.5" width="11" height="11" rx="1.5"/>',
  windowRestore: '<rect x="5.5" y="9" width="9.5" height="9.5" rx="1.5"/><path d="M9 6.5v-.1c0-.5.4-.9.9-.9h7.2c.8 0 1.4.6 1.4 1.4v7.2c0 .5-.4.9-.9.9h-.1"/>',
  windowClose: '<path d="M7 7l10 10M17 7 7 17"/>',
  window: '<rect x="3" y="4" width="14" height="12" rx="2"/><path d="M3 8h14M18 14v6M15 17h6"/>',
  board: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 8h18M7 16l3-3 2 2 5-5"/>',
  show: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 9h16"/>',
  overview: '<rect x="3" y="4" width="5" height="7" rx="1"/><rect x="9.5" y="4" width="5" height="7" rx="1"/><rect x="16" y="4" width="5" height="7" rx="1"/><rect x="3" y="13" width="5" height="7" rx="1"/><rect x="9.5" y="13" width="5" height="7" rx="1"/><rect x="16" y="13" width="5" height="7" rx="1"/>',
  popout: '<path d="M11 5H5v14h14v-6M14 4h6v6M20 4l-9 9"/>',
  general: '<path d="M4 7h16M4 12h16M4 17h16"/><circle cx="9" cy="7" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="8" cy="17" r="1.6"/>',
  palette: '<path d="M12 4a8 8 0 0 0 0 16c1.3 0 2-.8 2-1.8 0-1.4-1.2-1.7-1.2-2.9 0-1 .8-1.8 1.8-1.8H17a3 3 0 0 0 3-3C20 7.1 16.4 4 12 4z"/><circle cx="8.2" cy="11" r="1"/><circle cx="10.5" cy="7.6" r="1"/><circle cx="14.6" cy="7.8" r="1"/>',
  moon: '<path d="M18.5 14.5A7 7 0 0 1 9.5 5.5a7 7 0 1 0 9 9z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4"/>',
};

// Resize markers are six dots stacked into a triangle in the bottom-right corner (3 + 2 + 1).
const GRIP_DOTS = [
  [12, 2],
  [7, 7], [12, 7],
  [2, 12], [7, 12], [12, 12],
];

export function gripIcon() {
  const dots = GRIP_DOTS.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.4"/>`).join("");
  return `<svg class="grip-svg" viewBox="0 0 14 14" aria-hidden="true"><g fill="currentColor">${dots}</g></svg>`;
}

const COLOR = {
  address: '<rect x="3" y="6" width="18" height="12" rx="3.5" fill="#8a5cf6"/><path d="M7 12h.01M10.3 12h.01M13.6 12h3.4" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/>',
  hide: '<path d="M1.8 12C4.4 7.6 8 5.5 12 5.5s7.6 2.1 10.2 6.5c-2.6 4.4-6.2 6.5-10.2 6.5S4.4 16.4 1.8 12z" fill="#94a3b8"/><circle cx="12" cy="12" r="3.6" fill="#fff"/><path d="M4.5 20 19.5 4" stroke="#e5484d" stroke-width="2.6" stroke-linecap="round"/>',
  date: '<rect x="3" y="4" width="18" height="17" rx="3.5" fill="#fff" stroke="#c9d3df" stroke-width="1"/><path d="M3 9.6V7.5A3.5 3.5 0 0 1 6.5 4h11A3.5 3.5 0 0 1 21 7.5v2.1z" fill="#e5484d"/><path d="M8 2.5v3.6M16 2.5v3.6" stroke="#7b8794" stroke-width="1.9" stroke-linecap="round"/><circle cx="12" cy="15.2" r="3.2" fill="#ffb02e"/>',
  weather: '<circle cx="16" cy="8.5" r="4.5" fill="#ffb52e"/><path d="M7.2 20h9.6a4.2 4.2 0 0 0 .6-8.36A6 6 0 0 0 6.3 12.6 3.75 3.75 0 0 0 7.2 20z" fill="#7fb6f5"/>',
  top: '<rect x="3" y="3" width="18" height="18" rx="5" fill="#ff7a2f"/><path d="M6.8 10.4h2.7l5.3-3.2v9.6l-5.3-3.2H6.8z" fill="#fff"/><path d="M17.2 10a3 3 0 0 1 0 4" stroke="#fff" stroke-linecap="round" stroke-linejoin="round" fill="none" stroke-width="1.7"/>',
  rank: '<path d="M12 2.5c.6 3.8 5.9 5.6 5.9 11.3a5.9 5.9 0 0 1-11.8 0c0-2.6 1.3-4 2.3-5.4.4 1.4 1 2 1.9 2.3C10 7.6 10.6 4.7 12 2.5z" fill="#ff5a36"/><path d="M12 12c.5 1.6 2.6 2.3 2.6 4.5a2.6 2.6 0 0 1-5.2 0C9.4 14.6 11 13.8 12 12z" fill="#ffc930"/>',
  politics: '<path d="M12 3 2.8 8.2h18.4z" fill="#4a68c8"/><path d="M5.5 10v7M9.8 10v7M14.2 10v7M18.5 10v7" stroke="#7f97e6" stroke-width="2.2"/><rect x="3" y="17.6" width="18" height="3" rx="1" fill="#4a68c8"/>',
  economy: '<circle cx="12" cy="12" r="9.2" fill="#f5b21f"/><circle cx="12" cy="12" r="6.8" fill="#ffd257"/><path d="M8 8.8l2 6.4 2-5.4 2 5.4 2-6.4M7.5 11.8h9" fill="none" stroke="#a86a00" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
  society: '<circle cx="8" cy="8" r="3.2" fill="#22a672"/><circle cx="16.5" cy="9" r="2.7" fill="#6fcf9f"/><path d="M2 20a6 6 0 0 1 12 0z" fill="#22a672"/><path d="M15 20a7.5 7.5 0 0 0-1.9-5A5 5 0 0 1 22 18.2V20z" fill="#6fcf9f"/>',
  world: '<circle cx="12" cy="12" r="9.2" fill="#2f94ff"/><path d="M6.2 6.5c2.6-.8 5 .2 4.6 2.4-.3 1.7-2.6 1.3-2.8 3.1-.2 1.5 1.7 1.9 1.3 3.9-.2 1-.9 1.9-1.7 2.7A9.2 9.2 0 0 1 6.2 6.5zM14.5 4c1.7.5 3.6 1.7 4.8 3.5-1.5 1.2-3.9.9-4.7-.6-.5-1-.5-2.1-.1-2.9zM15 13c1.6-1.2 4.2-.8 5.8.5a9.2 9.2 0 0 1-4.3 5.9c-1.3-1.7-.4-2.6-.9-3.8-.3-.9-1.1-1.4-.6-2.6z" fill="#7be0a0"/>',
  culture: '<path d="M3.5 5.2c3-1.2 6-.9 8.5.8v14c-2.5-1.7-5.5-2-8.5-.8z" fill="#9b6bff"/><path d="M20.5 5.2c-3-1.2-6-.9-8.5.8v14c2.5-1.7 5.5-2 8.5-.8z" fill="#c3a5ff"/><path d="M6 9c1.3-.3 2.6-.2 3.8.3M6 12.3c1.3-.3 2.6-.2 3.8.3" stroke="#fff" stroke-linecap="round" stroke-linejoin="round" fill="none" stroke-width="1.3"/>',
  tech: '<rect x="5" y="5" width="14" height="14" rx="3" fill="#14a8b0"/><rect x="9" y="9" width="6" height="6" rx="1.3" fill="#d3f7f8"/><path d="M9 2.5V5M15 2.5V5M9 19v2.5M15 19v2.5M2.5 9H5M2.5 15H5M19 9h2.5M19 15h2.5" stroke="#7c93a8" stroke-width="1.8" stroke-linecap="round"/>',
  sports: '<circle cx="12" cy="12" r="9.2" fill="#fff" stroke="#44546a" stroke-width="1.2"/><path d="M12 7.4l4.3 3.1-1.6 5h-5.4l-1.6-5z" fill="#44546a"/><path d="M12 7.4V3M16.3 10.5l4.3-1.3M14.7 15.5l2.6 3.9M9.3 15.5l-2.6 3.9M7.7 10.5 3.4 9.2" stroke="#44546a" stroke-width="1.3"/>',
  entertainment: '<path d="M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3.1-5.8 3.1 1.1-6.5L2.6 9.4l6.5-.9z" fill="#ff5fa2"/><path d="M12 6.8l1.6 3.3 3.6.5-2.6 2.5.6 3.6-3.2-1.7z" fill="#ffc0da"/>',
  trends: '<circle cx="10.5" cy="10.5" r="7" fill="#e6f2ff" stroke="#2470e6" stroke-width="2"/><path d="M16 16l4.7 4.7" stroke="#2470e6" stroke-width="3" stroke-linecap="round"/><path d="M7 12.3l2.3-2.4 1.8 1.4L14 8.2" fill="none" stroke="#ff5a36" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
  markets: '<rect x="2.5" y="3.5" width="19" height="17" rx="4" fill="#1e9676"/><path d="M5.5 16.5l4-4 3 2 5.5-6.5" fill="none" stroke="#ffc430" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M14.5 6.4h4.2v4.2z" fill="#ffc430"/>',
  books: '<rect x="3.5" y="4" width="4.6" height="16" rx="1.2" fill="#e5484d"/><rect x="8.8" y="6" width="4.6" height="14" rx="1.2" fill="#2f94ff"/><path d="M14.3 6.7l4.3-1.1 3.2 13.3-4.3 1.1z" fill="#20b060"/>',
  history: '<path d="M5.5 3.5h13M5.5 20.5h13" stroke="#8a5a2b" stroke-width="2.2" stroke-linecap="round"/><path d="M7.5 4.5h9c0 4-3 5.2-3 7.5s3 3.5 3 7.5h-9c0-4 3-5.2 3-7.5s-3-3.5-3-7.5z" fill="#ffe9c4" stroke="#c98a3c" stroke-width="1.1"/><path d="M9 18.5c.6-1.8 2-2.3 3-3.2 1 .9 2.4 1.4 3 3.2z" fill="#e8a020"/>',
  link: '<circle cx="12" cy="12" r="9.2" fill="#2f94ff"/><path d="M9 15l6-6M10 8.7h5.3V14" stroke="#fff" stroke-linecap="round" stroke-linejoin="round" fill="none" stroke-width="2"/>',
  list: '<rect x="3" y="3.5" width="18" height="17" rx="3.5" fill="#14a8b0"/><path d="M7 8.5h10M7 12h10M7 15.5h6" stroke="#fff" stroke-linecap="round" stroke-linejoin="round" fill="none" stroke-width="1.9"/>',
  area: '<rect x="3" y="3" width="8" height="8" rx="2" fill="#2f94ff"/><rect x="13" y="3" width="8" height="8" rx="2" fill="#ff8c24"/><rect x="3" y="13" width="8" height="8" rx="2" fill="#20b060"/><path d="M13.5 17l2.7 2.7L21 14.5" fill="none" stroke="#e5484d" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>',
  sites: '<circle cx="12" cy="12" r="9.2" fill="#7c5cff"/><path d="M3 12h18M12 3c2.3 2.7 3.5 5.7 3.5 9s-1.2 6.3-3.5 9c-2.3-2.7-3.5-5.7-3.5-9S9.7 5.7 12 3z" stroke="#fff" stroke-linecap="round" stroke-linejoin="round" fill="none" stroke-width="1.4"/>',
  refresh: '<circle cx="12" cy="12" r="9" fill="#2f94ff"/><path d="M16.2 8.4a5 5 0 1 0 1.1 4.4" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/><path d="M16.2 5.2v4h-4" fill="none" stroke="#ffd15c" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  undo: '<circle cx="12" cy="12" r="9" fill="#ff8c24"/><path d="M8.2 8H5.4v2.8M6.2 10.6a5 5 0 1 0 1.5-3.5" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  redo: '<circle cx="12" cy="12" r="9" fill="#ff8c24"/><path d="M15.8 8H18.6v2.8M17.8 10.6a5 5 0 1 1-1.5-3.5" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  copy: '<rect x="8" y="7" width="12" height="13" rx="2" fill="#14a8b0"/><rect x="4" y="4" width="12" height="13" rx="2" fill="#fff" stroke="#2f94ff" stroke-width="1.6"/>',
  add: '<rect x="4" y="4" width="16" height="16" rx="5" fill="#20b060"/><path d="M12 7.5v9M7.5 12h9" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/>',
  save: '<rect x="5" y="3" width="14" height="18" rx="2" fill="#2470e6"/><rect x="8" y="3" width="8" height="5" fill="#164eaa"/><rect x="7" y="12" width="10" height="7" rx="1" fill="#fff"/><rect x="9" y="14" width="6" height="2" fill="#7ec8ff"/>',
  print: '<rect x="8" y="3" width="8" height="5" rx="1" fill="#fff" stroke="#2f94ff" stroke-width="1.4"/><rect x="4" y="8" width="16" height="7" rx="2" fill="#2470e6"/><rect x="7" y="13" width="10" height="8" rx="1" fill="#fff" stroke="#2f94ff" stroke-width="1.4"/>',
  close: '<circle cx="12" cy="12" r="9" fill="#e5484d"/><path d="M8.5 8.5l7 7M15.5 8.5l-7 7" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>',
  settings: '<path fill="#ffba30" stroke="none" fill-rule="evenodd" d="M8.2 3.2h7.6L21 12l-5.2 8.8H8.2L3 12zM14.8 12a2.8 2.8 0 1 0-5.6 0 2.8 2.8 0 1 0 5.6 0z"/>',
  about: '<circle cx="12" cy="12" r="9" fill="#2f94ff"/><circle cx="12" cy="8.2" r="1.3" fill="#fff"/><rect x="10.8" y="11" width="2.4" height="6" rx="1" fill="#fff"/>',
  exit: '<rect x="4" y="4" width="9" height="16" rx="1.5" fill="#2470e6"/><path d="M11 12h8M16 8.5 19.5 12 16 15.5" fill="none" stroke="#e5484d" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2" fill="#2f94ff"/><circle cx="8.5" cy="9" r="2" fill="#ffc428"/><path d="M3 15.5 8 11l3.2 2.8L14 11l7 5.2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" fill="#20b060"/>',
  trash: '<path d="M9 3.5h6l1 2.2H8z" fill="#ff8c24"/><rect x="5" y="6.2" width="14" height="2.2" rx="1" fill="#e5484d"/><path d="M7.2 8.8h9.6l-.8 11.2H8z" fill="#e5484d"/>',
  flagKr: '<rect x="2" y="5.5" width="20" height="13" rx="2" fill="#fff" stroke="#d6dde6" stroke-width="0.8"/><circle cx="12" cy="12" r="3.6" fill="#cd2e3a" stroke="none"/><path d="M8.4 12a1.8 1.8 0 0 1 3.6 0 1.8 1.8 0 0 0 3.6 0 3.6 3.6 0 0 1-7.2 0z" fill="#0047a0" stroke="none"/><g stroke="#111" stroke-width="0.7" stroke-linecap="round" fill="none"><path d="M4.3 8.1l1.7 1.7M3.6 8.8l1.7 1.7"/><path d="M18 8.1l-1.7 1.7M18.7 8.8l-1.7 1.7"/><path d="M4.3 15.9l1.7-1.7M3.6 15.2l1.7-1.7"/><path d="M18 15.9l-1.7-1.7M18.7 15.2l-1.7-1.7"/></g>',
  flagGb: '<defs><clipPath id="flag-gb-clip"><rect x="2" y="5.5" width="20" height="13" rx="2"/></clipPath></defs><g clip-path="url(#flag-gb-clip)" fill="none"><rect x="2" y="5.5" width="20" height="13" fill="#012169" stroke="none"/><path d="M2 5.5 22 18.5M22 5.5 2 18.5" stroke="#fff" stroke-width="3.2"/><path d="M2 5.5 22 18.5M22 5.5 2 18.5" stroke="#c8102e" stroke-width="1.6"/><path d="M12 5.5v13M2 12h20" stroke="#fff" stroke-width="5"/><path d="M12 5.5v13M2 12h20" stroke="#c8102e" stroke-width="2.6"/></g><rect x="2" y="5.5" width="20" height="13" rx="2" fill="none" stroke="#d6dde6" stroke-width="0.8"/>',
  window: '<rect x="2.5" y="3.5" width="15" height="13" rx="2.2" fill="#2f94ff"/><path d="M2.5 7.6h15" stroke="#fff" stroke-width="1.8"/><circle cx="17.5" cy="17.5" r="5" fill="#20b060"/><path d="M17.5 15v5M15 17.5h5" stroke="#fff" stroke-width="2" stroke-linecap="round"/>',
  board: '<rect x="2.5" y="3.5" width="19" height="17" rx="3" fill="#7c5cff"/><path d="M2.5 8h19" stroke="#fff" stroke-width="1.8"/><path d="M6 16.5l3.5-3.5 2.5 2 5-5" fill="none" stroke="#ffc430" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  show: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5" fill="#2f94ff"/><path d="M3.5 9h17" stroke="#fff" stroke-width="2"/><rect x="6" y="12" width="8" height="4" rx="1" fill="#fff"/>',
  eye: '<path d="M1.8 12C4.4 7.6 8 5.5 12 5.5s7.6 2.1 10.2 6.5c-2.6 4.4-6.2 6.5-10.2 6.5S4.4 16.4 1.8 12z" fill="#2f94ff"/><circle cx="12" cy="12" r="4" fill="#fff"/><circle cx="12" cy="12" r="2.3" fill="#20b060"/>',
  overview: '<rect x="2.5" y="3.5" width="5.6" height="7.6" rx="1.4" fill="#2f94ff"/><rect x="9.2" y="3.5" width="5.6" height="7.6" rx="1.4" fill="#20b060"/><rect x="15.9" y="3.5" width="5.6" height="7.6" rx="1.4" fill="#ff8c24"/><rect x="2.5" y="12.9" width="5.6" height="7.6" rx="1.4" fill="#7c5cff"/><rect x="9.2" y="12.9" width="5.6" height="7.6" rx="1.4" fill="#e5484d"/><rect x="15.9" y="12.9" width="5.6" height="7.6" rx="1.4" fill="#ffc430"/>',
  popout: '<rect x="2.5" y="6.5" width="14" height="14" rx="2.4" fill="#2f94ff"/><path d="M2.5 10.4h14" stroke="#fff" stroke-width="1.8"/><path d="M13 3.5h7.5V11" fill="none" stroke="#20b060" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M20.2 3.8 11.5 12.5" stroke="#20b060" stroke-width="2.4" stroke-linecap="round"/>',
};

export function icon(name, options = {}) {
  const body = (options.colorful && COLOR[name]) || PATHS[name] || PATHS.dot;
  return `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
}

export function knownIcons() {
  return Object.keys(PATHS);
}
