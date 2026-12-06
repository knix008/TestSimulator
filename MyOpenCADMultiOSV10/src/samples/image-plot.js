// Samples of the Image and Plot workbenches: a drawing of a plate as a picture plane with a sketch traced over it,
// and a chart of measured values from a spreadsheet range next to a formula line.
import { createSketchGeometry, addCircle, addLine } from '../cad/sketch.js';
import { setCells } from '../wb/spreadsheet.js';
import { addSeries } from '../wb/plot-lib.js';
import { imageSize, dataUrlOf } from '../wb/image-lib.js';

const at = (x, y, z) => ({ base: [x, y, z], axis: [0, 0, 1], angle: 0 });

/** A drawing of a plate with four holes (480 × 320 px), as SVG text: the picture the image sample traces over. */
export function plateDrawingSvg() {
  const hole = (cx, cy) => `<circle cx="${cx}" cy="${cy}" r="16" fill="none" stroke="#1d3f8f" stroke-width="3"/>`
    + `<path d="M${cx - 24} ${cy}H${cx + 24}M${cx} ${cy - 24}V${cy + 24}" stroke="#c0392b" stroke-width="1" stroke-dasharray="6 3"/>`;
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="320" viewBox="0 0 480 320">',
    '<rect width="480" height="320" fill="#f4f1e8"/>',
    '<path d="M0 0H480V320H0Z" fill="none" stroke="#9aa7b8" stroke-width="2"/>',
    '<g stroke="#dfe5ee" stroke-width="1">',
    ...Array.from({ length: 11 }, (_, i) => `<path d="M${(i + 1) * 40} 0V320"/>`),
    ...Array.from({ length: 7 }, (_, i) => `<path d="M0 ${(i + 1) * 40}H480"/>`),
    '</g>',
    '<rect x="40" y="40" width="400" height="240" rx="12" fill="#ffffff" stroke="#1d3f8f" stroke-width="4"/>',
    hole(100, 100), hole(380, 100), hole(100, 220), hole(380, 220),
    '<path d="M40 300H440M40 292V308M440 292V308" stroke="#333" stroke-width="2"/>',
    '<text x="240" y="314" font-family="sans-serif" font-size="14" text-anchor="middle" fill="#333">100</text>',
    '</svg>',
  ].join('');
}

/** Pixels → millimetres on a 120 mm wide picture centred on the origin (0.25 mm a pixel). */
const MM = 0.25;
const mm = (px, py) => [(px - 240) * MM, (160 - py) * MM];

export const IMAGE_PLOT_SAMPLES = [
  {
    id: 'image-trace', group: 'draft', icon: 'imagePlane', workbench: 'image', view: 'top',
    ko: ['그림 따라 그리기', '판 도면 그림을 실제 크기로 놓고 그 위에 윤곽과 구멍을 스케치'],
    en: ['Trace a picture', 'A drawing of a plate placed at real size, with its outline and holes sketched over it'],
    build(doc) {
      const text = plateDrawingSvg();
      const bytes = new TextEncoder().encode(text);
      const { width, height } = imageSize(bytes);
      doc.addObject('image.plane', {
        label: 'Plate drawing',
        props: {
          ImageFile: 'plate.svg', ImageData: dataUrlOf(bytes, 'image/svg+xml'), PixelWidth: width, PixelHeight: height,
          Width: width * MM, Height: height * MM, LastSize: [width * MM, height * MM], Transparency: 10, Placement: at(0, 0, 0),
        },
      });
      const g = createSketchGeometry();
      const corners = [mm(40, 40), mm(440, 40), mm(440, 280), mm(40, 280)];
      for (let i = 0; i < 4; i++) addLine(g, ...corners[i], ...corners[(i + 1) % 4]);
      for (const [px, py] of [[100, 100], [380, 100], [100, 220], [380, 220]]) addCircle(g, ...mm(px, py), 16 * MM);
      const s = doc.addObject('sketch', { label: 'Traced outline', props: { MapMode: 'XY', AttachmentOffset: at(0, 0, 0.05), Geometry: g } }).name;
      doc.setView(s, 'LineColor', '#e0a96d');
    },
  },
  {
    id: 'plot-measurements', group: 'other', icon: 'plotChart', workbench: 'plot', openChart: true,
    ko: ['측정값 그래프', '스프레드시트의 하중·처짐 측정값과 이론 직선을 한 그래프에'],
    en: ['Measurement chart', 'Load and deflection readings from a spreadsheet next to the straight line of theory'],
    build(doc) {
      const k = doc.language === 'ko';
      const w = { readings: k ? '측정값' : 'Readings', load: k ? '하중 (N)' : 'Load (N)', defl: k ? '처짐 (mm)' : 'Deflection (mm)', title: k ? '하중과 처짐' : 'Load and deflection', measured: k ? '측정' : 'Measured', theory: k ? '이론' : 'Theory' };
      const sheet = doc.addObject('spreadsheet.sheet', { label: w.readings }).name;
      const loads = [0, 100, 200, 300, 400, 500, 600, 700];
      const readings = [0, 1.3, 2.3, 3.7, 4.6, 6.1, 7.4, 8.9];
      const cells = { A1: w.load, B1: w.defl };
      loads.forEach((v, i) => { cells[`A${i + 2}`] = String(v); cells[`B${i + 2}`] = String(readings[i]); });
      setCells(doc, sheet, cells);
      const chart = doc.addObject('plot.chart', {
        label: w.title,
        props: { Title: w.title, XLabel: w.load, YLabel: w.defl, Grid: true, Legend: true },
      }).name;
      addSeries(doc, chart, { name: w.measured, kind: 'line', marker: 'circle', sheet, xRange: 'A2:A9', yRange: 'B2:B9' });
      addSeries(doc, chart, { name: w.theory, kind: 'line', style: 'dashed', formula: '0.0125 * x', from: 0, to: 700, points: 30 });
    },
  },
];
