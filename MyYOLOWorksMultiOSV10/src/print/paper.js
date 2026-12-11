// Paper sizes and margins (millimetres) the print window offers, for results and documents alike.

export const PAPER_SIZES = {
  A3: { width: 297, height: 420 }, A4: { width: 210, height: 297 }, A5: { width: 148, height: 210 },
  B4: { width: 250, height: 353 }, B5: { width: 176, height: 250 },
  Letter: { width: 215.9, height: 279.4 }, Legal: { width: 215.9, height: 355.6 }, Tabloid: { width: 279.4, height: 431.8 },
};
export const MARGINS = { none: 0, narrow: 6, normal: 12, wide: 20 };
export const MM = 96 / 25.4;

/** Paper size (mm) for the options, turned for landscape. */
export function paperOf(options) {
  const base = PAPER_SIZES[options?.paper] ?? PAPER_SIZES.A4;
  return options?.orientation === 'landscape' ? { width: base.height, height: base.width } : { ...base };
}

/** The print window's options before anything is chosen. */
export const defaultPrintOptions = () => ({
  paper: 'A4', orientation: 'portrait', margin: 'normal', scale: 100,
  header: true, headerText: '', table: true, footer: true, footerText: '', printer: '', copies: 1,
});
