// Icons of the word processor's woview commands: 24×24 strokes like icons.js, which merges them.
export const WOVIEW_ICONS = {
  // Draft: lines of text and a dotted break across them.
  woDraftView: '<path d="M4 5h16M4 9h12"/><path d="M3 12.5h18" stroke-dasharray="1.6 2"/><path d="M4 16h16M4 20h10"/>',
  // The style area: a column of names beside the lines.
  woStyleArea: '<path d="M8.5 3v18"/><path d="M3 6h3.5M3 12h3.5M3 18h3.5" stroke-width="2.2"/><path d="M11 6h10M11 9h7M11 12h10M11 15h8M11 18h10"/>',
  // Two pages side by side with an arrow under them.
  woSidePages: '<rect x="2.5" y="3" width="8.5" height="12" rx="1"/><rect x="13" y="3" width="8.5" height="12" rx="1"/><path d="M6 19.5h12M15.5 17l2.5 2.5-2.5 2.5"/>',
  // Headings folded: closed triangles with a line beside each.
  woCollapseAll: '<path d="M4 4.5l4 3-4 3z" fill="currentColor"/><path d="M11 7.5h10"/><path d="M4 13.5l4 3-4 3z" fill="currentColor"/><path d="M11 16.5h10"/>',
  // Headings unfolded: open triangles with lines under them.
  woExpandAll: '<path d="M3.5 4l3 4 3-4z" fill="currentColor"/><path d="M11 5.5h10M11 9h7"/><path d="M3.5 14l3 4 3-4z" fill="currentColor"/><path d="M11 15.5h10M11 19h7"/>',
  // A heading folded by default: a triangle and a pin.
  woCollapsedDefault: '<path d="M3.5 6l4.5 3.5-4.5 3.5z" fill="currentColor"/><path d="M11 9.5h5"/><circle cx="17.5" cy="15.5" r="2.5"/><path d="M17.5 18v3.5"/>',
  // Folded when opened: a folder-like opening with a closed triangle.
  woCollapseOnOpen: '<path d="M3 7.5V18a1.5 1.5 0 0 0 1.5 1.5h15A1.5 1.5 0 0 0 21 18V9.5A1.5 1.5 0 0 0 19.5 8H12l-2-2.5H4.5A1.5 1.5 0 0 0 3 7"/><path d="M10 11l4 2.75-4 2.75z" fill="currentColor"/>',
  // A heading's part moved up: a block with an arrow.
  woSectionUp: '<rect x="9" y="11" width="12" height="9" rx="1"/><path d="M11.5 14.5h7M11.5 17h5"/><path d="M5 20V5M2 8l3-3 3 3"/>',
  woSectionDown: '<rect x="9" y="4" width="12" height="9" rx="1"/><path d="M11.5 7.5h7M11.5 10h5"/><path d="M5 4v15M2 16l3 3 3-3"/>',
  // Promoted: the heading goes left; demoted: right.
  woSectionPromote: '<path d="M11 5h10M11 10h10M14 15h7M14 20h7"/><path d="M8 12.5H2.5M5 10l-2.5 2.5L5 15"/>',
  woSectionDemote: '<path d="M11 5h10M11 10h10M14 15h7M14 20h7"/><path d="M2.5 12.5H8M5.5 10L8 12.5 5.5 15"/>',
};
