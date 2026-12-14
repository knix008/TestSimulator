import { describe, it, expect } from 'vitest';
import {
  normalizePrintSetup, printSetupOf, settingsForPrintSetup, paperMm, sheetMm, gridFor, sheetLandscape,
  chunkSheets, layoutSheet, DEFAULT_PRINT_SETUP, MM_PER_PT, CELL_GAP_MM,
} from '../src/lib/print-setup.js';
import { buildPrintHtml } from '../src/lib/print-html.js';
import { DEFAULT_SETTINGS, normalize } from '../src/lib/settings.js';

const A4_PT = [595.28, 841.89];
const close = (a, b, eps = 0.05) => Math.abs(a - b) < eps;

describe('page setup values', () => {
  it('keeps good values and replaces bad ones', () => {
    expect(normalizePrintSetup({})).toEqual(DEFAULT_PRINT_SETUP);
    const s = normalizePrintSetup({
      paper: 'Tabloid', margin: 999, scaleMode: 'zoom', scale: 3, perSheet: 3, color: 'sepia', duplex: 'both', reverse: 'yes',
    });
    expect(s).toEqual({ ...DEFAULT_PRINT_SETUP, margin: 50, scale: 10 });
    expect(normalizePrintSetup({ paper: 'A5', perSheet: '4', duplex: 'short', color: 'gray', reverse: true }))
      .toMatchObject({ paper: 'A5', perSheet: 4, duplex: 'short', color: 'gray', reverse: true });
  });

  it('round-trips through the settings, which validate it too', () => {
    const setup = { ...DEFAULT_PRINT_SETUP, paper: 'Letter', margin: 5, perSheet: 2 };
    expect(printSetupOf(settingsForPrintSetup(setup))).toEqual(setup);
    expect(DEFAULT_SETTINGS.printPaper).toBe('default');
    const s = normalize({ printPaper: 'Nope', printMargin: -4, printPerSheet: 9, printDuplex: 'long' });
    expect(s).toMatchObject({ printPaper: 'default', printMargin: 0, printPerSheet: 1, printDuplex: 'long' });
  });
});

describe('paper and sheets', () => {
  it("uses the chosen paper, else the printer's, else A4 — always portrait", () => {
    expect(paperMm({ paper: 'A5' }, { width: 216, height: 279 })).toEqual([148, 210]);
    expect(paperMm({ paper: 'default' }, { width: 279.4, height: 215.9 })).toEqual([215.9, 279.4]);
    expect(paperMm({ paper: 'default' }, null)).toEqual([210, 297]);
    expect(sheetMm([210, 297], true)).toEqual([297, 210]);
  });

  it('turns the sheet for wide pages, and for two portrait pages side by side', () => {
    const tall = [[100, 200], [100, 200]];
    const wide = [[200, 100], [200, 100], [100, 200]];
    expect(sheetLandscape('auto', tall, 1)).toBe(false);
    expect(sheetLandscape('auto', wide, 1)).toBe(true);
    expect(sheetLandscape('auto', tall, 2)).toBe(true);
    expect(sheetLandscape('auto', wide, 2)).toBe(false);
    expect(sheetLandscape('portrait', wide, 1)).toBe(false);
    expect(gridFor(2, true)).toEqual({ cols: 2, rows: 1 });
    expect(gridFor(2, false)).toEqual({ cols: 1, rows: 2 });
    expect(gridFor(4, false)).toEqual({ cols: 2, rows: 2 });
  });

  it('groups pages into sheets, last sheet first when reversed', () => {
    expect(chunkSheets([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunkSheets([1, 2, 3, 4, 5], 4, true)).toEqual([[5], [1, 2, 3, 4]]);
    expect(chunkSheets([1, 2], 3)).toEqual([[1], [2]]);
  });
});

describe('where pages go on a sheet', () => {
  it('fits a page inside the margins, centred', () => {
    const [p] = layoutSheet({ sheet: [210, 297], setup: { margin: 10 }, pagesPt: [A4_PT] });
    expect(close(p.w, 190)).toBe(true);
    expect(close(p.x, 10)).toBe(true);
    expect(close(p.y + p.h / 2, 297 / 2)).toBe(true);
  });

  it('prints at actual size, or a custom percentage, cut at the margins', () => {
    const [a] = layoutSheet({ sheet: [210, 297], setup: { margin: 10, scaleMode: 'actual' }, pagesPt: [[72, 72]] });
    expect(close(a.w, 25.4)).toBe(true);
    expect(a.scale).toBe(1);
    const [c] = layoutSheet({ sheet: [210, 297], setup: { margin: 10, scaleMode: 'custom', scale: 200 }, pagesPt: [A4_PT] });
    expect(close(c.w, 420, 0.2)).toBe(true);
    expect(c.cell).toEqual({ x: 10, y: 10, w: 190, h: 277 });
  });

  it('places two pages side by side on a landscape sheet with a gutter', () => {
    const cells = layoutSheet({ sheet: [297, 210], setup: { margin: 10, perSheet: 2 }, pagesPt: [A4_PT, A4_PT, A4_PT] });
    expect(cells).toHaveLength(2);
    const cw = (297 - 20 - CELL_GAP_MM) / 2;
    expect(close(cells[0].cell.w, cw)).toBe(true);
    expect(close(cells[1].cell.x, 10 + cw + CELL_GAP_MM)).toBe(true);
    expect(close(cells[0].h, 190)).toBe(true);
    expect(cells[0].x + cells[0].w <= cells[1].x).toBe(true);
  });

  it('never lets margins eat the whole paper', () => {
    const [p] = layoutSheet({ sheet: [60, 60], setup: { margin: 50 }, pagesPt: [[72, 72]] });
    expect(p.cell.w).toBeGreaterThan(0);
    expect(MM_PER_PT * 72).toBeCloseTo(25.4);
  });
});

describe('print page for composed sheets', () => {
  it('sizes the page box to the paper with no margin of its own', () => {
    const html = buildPrintHtml([{ src: 'a.jpg' }], 'T', { paperMm: [297, 210] });
    expect(html).toContain('@page { size: 297mm 210mm; margin: 0; }');
    expect(buildPrintHtml([{ src: 'a.jpg' }], 'T')).toContain('@page { size: auto; margin: 8mm; }');
  });
});
