// Numbers of the canvas at any zoom (0.1 % … 500 000 %): the ruler step and its labels, the dot
// grid spacing, the scale bar length and the zoom shown as a percentage. No DOM: unit tested.

/** The 1-2-5 number (… 0.01, 0.02, 0.05, 0.1 … 100, 200, 500, 1000 …) at or above `value`. */
export function niceStep(value) {
  if (!(value > 0) || !Number.isFinite(value)) return 1;
  const exp = Math.floor(Math.log10(value));
  const base = 10 ** exp;
  for (const m of [1, 2, 5, 10]) if (m * base >= value * (1 - 1e-9)) return m * base;
  return 10 * base;
}

/** Page pixels between labelled ruler ticks: at least 50 screen pixels apart. */
export const rulerStep = (zoom) => niceStep(50 / zoom);

/** A ruler or coordinate number: as many decimals as the step needs, no trailing zeros, no "-0". */
export function formatRulerValue(value, step = 1) {
  const decimals = Math.max(0, Math.min(6, -Math.floor(Math.log10(Math.abs(step) || 1))));
  let text = Number(value).toFixed(decimals);
  if (text.includes('.')) text = text.replace(/0+$/, '').replace(/\.$/, '');
  if (/^-0(\.0*)?$/.test(text)) text = '0';
  return text;
}

/**
 * Dot grid spacing: `size` page pixels, doubled while the dots would be closer than 12 screen
 * pixels and halved (not below 1 page pixel… then 1/2, 1/4 … at extreme zoom) while they would be
 * further apart than 48. Returns { page, screen } or null when it cannot be drawn.
 */
export function gridSpacing(size, zoom) {
  if (!(size > 0) || !(zoom > 0)) return null;
  let page = size;
  for (let i = 0; i < 80 && page * zoom < 12; i += 1) page *= 2;
  for (let i = 0; i < 80 && page * zoom > 48; i += 1) page /= 2;
  return { page, screen: page * zoom };
}

/** The scale bar: a round length in page pixels drawn 60–150 screen pixels long. */
export function scaleBarLength(zoom) {
  const length = niceStep(60 / zoom);
  return { length, screen: length * zoom };
}

/** Zoom as text: "150%", "33.3%", "0.5%", "500,000%" (three significant digits below 100 %). */
export function formatZoomPercent(percent) {
  if (!(percent > 0)) return '0%';
  if (percent >= 100) return `${Math.round(percent).toLocaleString('en-US')}%`;
  return `${Number(percent.toPrecision(3))}%`;
}

/** Zoom percent rounded for display and for the zoom steps (three significant digits). */
export const roundZoomPercent = (percent) => (percent >= 100 ? Math.round(percent) : Number(percent.toPrecision(3)));

/** Whether a CSS colour (#rgb, #rrggbb, rgb()) is dark, so the grid dots turn light on it. */
export function isDarkColor(color) {
  const c = String(color ?? '').trim();
  let r; let g; let b;
  let m = /^#([0-9a-f]{3})$/i.exec(c);
  if (m) [r, g, b] = m[1].split('').map((x) => parseInt(x + x, 16));
  else if ((m = /^#([0-9a-f]{6})/i.exec(c))) [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  else if ((m = /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(c))) [r, g, b] = [m[1], m[2], m[3]].map(Number);
  else return false;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 110;
}
