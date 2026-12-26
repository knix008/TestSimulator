// Drawings to begin with: paper, scale, layers, and the frame with its title block.
import { L } from './i18n.js';

const layer = (name, color, width, line = 'continuous', more = {}) => ({ name, color, width, line, ...more });
const zero = layer('0', '#000000', 0.25);
const FRAME = layer('frame', '#5b6b80', 0.5);
const SIZES = { A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594], Letter: [279.4, 215.9] };
/** A sheet: `scale` paper millimetres become so many of the model, `mm` says how many of them a unit has. */
const sheet = (paper, scale, { tall = false, unit = 'mm', mm = 1, layers = [], use = '0', grid = 10 * scale / mm, isometric = false, dims = {} } = {}) => {
  const [w, h] = tall ? [...SIZES[paper]].reverse() : SIZES[paper];
  const k = scale / mm;
  return {
    use,
    doc: () => ({ unit, layers: [zero, FRAME, ...layers], current: 'frame', paper: { name: paper, width: w, height: h, scale, origin: [0, 0], margins: [10, 10, 10, 10], across: 1, down: 1 }, dims: { scale: k, ...dims }, grid: { x: grid, y: grid, isometric } }),
    lines: () => block(w, h, k, `1 : ${scale}`),
  };
};
/** The frame and the title block below on the right, as a command script. */
export function block(w, h, k, scale, { title = '', origin = [0, 0] } = {}) {
  const p = (x, y) => `${+(origin[0] + x * k).toFixed(6)},${+(origin[1] + y * k).toFixed(6)}`;
  const line = (x, y, a, b) => `line; ${p(x, y)}; ${p(a, b)}\n\nk`;
  const text = (t, x, y, high) => `text\ntext=${t}\nheight=${high * k}\nalong=left\n${p(x, y)}\nk`;
  const [r, b, wide, high] = [w - 10, 10, 120, 32];
  const x = r - wide;
  const cells = [[L('도면 이름', 'Title'), title.replace(/[;\n\r]/g, ' '), x, 16, 84], [L('축척', 'Scale'), scale, x + 84, 16, 36], [L('그린이', 'Drawn by'), '', x, 0, 42], [L('날짜', 'Date'), '', x + 42, 0, 42], [L('번호', 'Number'), '1 / 1', x + 84, 0, 36]];
  return [`rect; ${p(10, 10)}; ${p(r, h - 10)}\nk`, `rect; ${p(x, b)}; ${p(r, b + high)}\nk`, line(x, b + 16, r, b + 16), line(x + 84, b, x + 84, b + high), line(x + 42, b, x + 42, b + 16),
    ...cells.flatMap(([t, v, cx, cy]) => [text(t, cx + 2, b + cy + 12, 2), ...(v ? [text(v, cx + 2, b + cy + 4, 4)] : [])])].join('\n');
}
const PART = [layer('visible', '#1f2937', 0.5), layer('hidden', '#2f6fe0', 0.25, 'dash'), layer('centre', '#cf4336', 0.18, 'center'), layer('dimensions', '#2f8f4a', 0.18), layer('hatch', '#96603a', 0.13)];
const HOUSE = [layer('walls', '#1f2937', 0.7), layer('axes', '#cf4336', 0.13, 'center'), layer('openings', '#2f6fe0', 0.35), layer('furniture', '#96603a', 0.18), layer('text', '#8b4fd0', 0.25), layer('dimensions', '#2f8f4a', 0.18)];
/** id, icon, names, what they are, and the sheet. */
const list = [
  ['blank', 'file', '빈 도면', 'Empty drawing', 'A4 · 1 : 1 · 틀 없음', 'A4 · 1 : 1 · no frame', null],
  ['a4', 'papersheet', 'A4 가로 틀', 'A4 landscape', '1 : 1 · 표제란', '1 : 1 · title block', sheet('A4', 1)],
  ['a4tall', 'sheet', 'A4 세로 틀', 'A4 portrait', '1 : 1 · 표제란', '1 : 1 · title block', sheet('A4', 1, { tall: true })],
  ['a3', 'tool:rect', 'A3 틀', 'A3 frame', '1 : 1 · 표제란', '1 : 1 · title block', sheet('A3', 1)],
  ['part', 'tool:gear', '기계 부품', 'Machine part', 'A3 · 외형, 숨은선, 중심선', 'A3 · outlines, centres', sheet('A3', 1, { layers: PART, use: 'visible' })],
  ['big', 'tool:scale', '작은 부품 5 : 1', 'Small part 5 : 1', 'A4 · 다섯 배 크기', 'A4 · five times as large', sheet('A4', 0.2, { layers: PART, use: 'visible', grid: 1 })],
  ['plan', 'home', '평면도 1 : 100', 'Floor plan 1 : 100', 'A3 · 벽, 축, 창호, 가구', 'A3 · walls, axes, openings', sheet('A3', 100, { layers: HOUSE, use: 'walls', grid: 500, dims: { head: 'tick', decimals: 0 } })],
  ['site', 'site', '배치도 1 : 500', 'Site plan 1 : 500', 'A2 · 미터 · 경계와 도로', 'A2 · metres · roads', sheet('A2', 500, { unit: 'm', mm: 1000, use: 'boundary', grid: 5, layers: [layer('boundary', '#cf4336', 0.7, 'dashdot'), layer('buildings', '#1f2937', 0.5), layer('roads', '#5b6b80', 0.35), layer('trees', '#2f8f4a', 0.18), layer('dimensions', '#2f6fe0', 0.18)] })],
  ['circuit', 'circuitry', '전기 회로도', 'Circuit diagram', 'A4 · 2.5 mm 격자', 'A4 · 2.5 mm grid', sheet('A4', 1, { use: 'wires', grid: 2.5, layers: [layer('wires', '#1a8fc4', 0.25), layer('symbols', '#1f2937', 0.35), layer('text', '#8b4fd0', 0.18)] })],
  ['iso', 'cube', '등각 투상도', 'Isometric drawing', 'A4 · 30° 격자', 'A4 · 30° grid', sheet('A4', 1, { layers: PART, use: 'visible', isometric: true })],
  ['cutter', 'tool:trim', '레이저 재단', 'Laser cutting', 'A2 · 자르기, 접기, 새기기', 'A2 · cut, fold, engrave', sheet('A2', 1, { use: 'cut', layers: [layer('cut', '#ff0000', 0.05), layer('fold', '#0000ff', 0.05, 'dash'), layer('engrave', '#000000', 0.05)] })],
  ['inch', 'units', '인치 도면', 'Inch drawing', 'Letter · 1 : 1', 'Letter · 1 : 1', sheet('Letter', 1, { unit: 'in', mm: 25.4, layers: PART, use: 'visible', grid: 0.25, dims: { decimals: 3 } })],
];
export const TEMPLATES = list.map(([id, icon, ko, en, about, words, s]) => ({ id, icon, ko, en, about, words, ...s }));
