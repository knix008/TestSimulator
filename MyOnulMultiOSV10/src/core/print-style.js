/**
 * How the briefing looks on paper. The preview and the printed page share this sheet so
 * what is on screen is what comes out of the printer. Everything is scoped under
 * `.print-doc` so it can sit inside a dark window without taking its colours. Line
 * heights match LINE_MM and HEADING_MM in print-model.js.
 */
export const PRINT_CSS = `
.print-doc { background: #fff; color: #10212f; font-family: "Segoe UI", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif; }
.print-doc .sheet-head { display: flex; align-items: baseline; gap: 10px; border-bottom: 2px solid #10212f; padding-bottom: 6px; margin-bottom: 6px; }
.print-doc .sheet-title { font-size: 1.54em; font-weight: 800; letter-spacing: -0.2px; }
.print-doc .sheet-when { margin-left: auto; font-size: 0.92em; color: #5b6b7a; font-weight: 600; }
.print-doc .empty { font-size: 0.92em; color: #5b6b7a; }
.print-doc h2 { box-sizing: border-box; height: 3.4em; margin: 0; padding: 1.5em 0 0; font-size: 1.02em; font-weight: 800; line-height: 1.5; color: #b3402a; }
.print-doc .line { box-sizing: border-box; height: 2em; display: flex; align-items: center; gap: 0.6em; border-bottom: 1px solid #dfe7ee; line-height: 1.3; white-space: nowrap; }
.print-doc .lead { flex: 0 0 auto; min-width: 1.6em; color: #5b6b7a; font-variant-numeric: tabular-nums; }
.print-doc .lead:empty { display: none; }
.print-doc .text { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; font-weight: 600; }
.print-doc .text a { color: inherit; text-decoration: none; }
.print-doc .note { flex: 0 1 auto; max-width: 38%; overflow: hidden; text-overflow: ellipsis; font-size: 0.85em; color: #5b6b7a; }
.print-doc .sheet { display: flex; flex-direction: column; }
.print-doc .sheet-body { flex: 1 1 auto; min-height: 0; overflow: hidden; }
.print-doc .sheet-foot { flex: 0 0 auto; margin-top: 6px; border-top: 1px solid #d7e1ea; padding-top: 4px; font-size: 0.77em; color: #5b6b7a; display: flex; }
.print-doc .sheet-foot[data-at="left"] { justify-content: flex-start; }
.print-doc .sheet-foot[data-at="center"] { justify-content: center; }
.print-doc .sheet-foot[data-at="right"] { justify-content: flex-end; }
`;

/** The same sheet plus the page rules, for the document that goes to the printer or to a file. */
export function printDocumentCss(setup) {
  return `${PRINT_CSS}
@page { size: ${setup.paper} ${setup.orientation}; margin: ${setup.margin}mm; }
html, body { margin: 0; padding: 0; }
/* The preview draws at 13px times the scale; paper uses the same measure. */
body { font-size: ${(13 * setup.scale) / 100}px; }
@media print { .print-doc .sheet { break-after: page; min-height: 99vh; } .print-doc .sheet:last-child { break-after: auto; } }
@media screen { body.print-doc { max-width: 860px; margin: 24px auto; padding: 0 16px; } .print-doc .sheet { margin-bottom: 28px; } }
`;
}
