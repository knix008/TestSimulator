// The Movie Clip Editor's graph (how tracks move, or how far the solve is off) and dopesheet (where tracks have markers).
import { activeTrack, clipLength, reprojectTrack, selectedTracks } from '../../core/clipops.js';
import { curvesOf, dopeRows } from '../../core/clipview.js';
import { trackFrames } from '../../core/tracktools.js';
import { t } from '../i18n.js';

export const GRAPH_MODES = ['SPEED', 'POSITION', 'ERROR'];
const RULER = 20;
const ROW = 20;
const LINES = ['#e0574f', '#5fbf55'];

const niceStep = (span, pixels, gap = 60) => { const raw = (span / Math.max(1, pixels)) * gap; const pow = 10 ** Math.floor(Math.log10(Math.max(raw, 1e-9))); return [1, 2, 5, 10].map((m) => m * pow).find((m) => m >= raw) ?? 10 * pow; };
/** The frames in sight: all of them, or the stretch zoomed to. */
export const chartRange = (clip, state) => state.range ?? [-0.5, Math.max(1, clipLength(clip)) - 0.5];

const errorAt = (clip) => (track, f) => { const p = reprojectTrack(clip, track, f); const q = track.points[f]; return p && Math.hypot(p[0] - q[0], p[1] - q[1]); };
export const dopeOrder = (state) => ({ sort: state.dopeSort, invert: state.dopeInvert, selected: state.dopeSelected, hidden: state.dopeHidden });

/** Draws either chart; `colours` are the theme's. Returns what the pointer needs: { left, frameAt(x), trackAt(x, y), rowAt(x, y), toRegion(frame, value) from the lower left corner, range of values, per }. */
export function drawChart(g, { width, height, clip, state, frame, colours, dope }) {
  const { bg, line, text, muted, accent } = colours;
  const left = dope ? Math.min(150, width * 0.3) : 44;
  const [from, to] = chartRange(clip, state);
  const X = (f) => left + ((f - from) / (to - from)) * (width - left);
  const frameAt = (x) => from + ((x - left) / (width - left)) * (to - from);
  const start = clip.start ?? 1;
  g.fillStyle = bg;
  g.fillRect(0, 0, width, height);
  g.font = '10px sans-serif';
  g.textBaseline = 'middle';
  g.save();
  g.beginPath();
  g.rect(left, 0, width - left, height);
  g.clip();
  g.fillStyle = 'rgba(0,0,0,.22)';
  const [x0, x1] = [X(-0.5), X(clipLength(clip) - 0.5)];
  if (x0 > left) g.fillRect(left, 0, x0 - left, height);
  if (x1 < width) g.fillRect(x1, 0, width - x1, height);
  const step = Math.max(1, niceStep(to - from, width - left));
  g.textAlign = 'center';
  for (let f = Math.ceil((from + start) / step) * step; f <= to + start; f += step) {
    const x = X(f - start);
    g.strokeStyle = line;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(x, RULER);
    g.lineTo(x, height);
    g.stroke();
    g.fillStyle = muted;
    g.fillText(String(f), x, RULER / 2);
  }
  g.restore();
  const playhead = () => { g.strokeStyle = accent; g.lineWidth = 1.5; g.beginPath(); g.moveTo(X(frame), 0); g.lineTo(X(frame), height); g.stroke(); };
  if (dope) {
    const rows = dopeRows(clip, dopeOrder(state));
    state.scroll = Math.max(0, Math.min(state.scroll ?? 0, rows.length * ROW - (height - RULER)));
    g.save();
    g.beginPath();
    g.rect(0, RULER, width, height - RULER);
    g.clip();
    rows.forEach((track, i) => {
      const y = RULER + i * ROW - state.scroll;
      if (y < -ROW || y > height) return;
      if (track.sel) { g.fillStyle = accent; g.globalAlpha = 0.18; g.fillRect(0, y, width, ROW); g.globalAlpha = 1; }
      g.fillStyle = text;
      g.textAlign = 'left';
      if (track.color) { g.fillStyle = `rgb(${track.color.map((v) => v * 255).join()})`; g.fillRect(2, y + 4, 3, ROW - 8); g.fillStyle = text; }
      if (track.hide) g.globalAlpha = 0.5;
      g.fillText(track.name, 8, y + ROW / 2, left - 14);
      g.globalAlpha = 1;
      g.save();
      g.beginPath();
      g.rect(left, RULER, width - left, height - RULER);
      g.clip();
      const frames = trackFrames(track);
      for (let a = 0, b; a < frames.length; a = b + 1) {
        const off = Boolean(track.off?.[frames[a]]);
        for (b = a; b + 1 < frames.length && frames[b + 1] === frames[b] + 1 && Boolean(track.off?.[frames[b + 1]]) === off;) b++;
        g.fillStyle = off ? muted : track.lock ? '#8b7fb8' : '#4d8fd1';
        g.globalAlpha = off ? 0.35 : 0.8;
        g.fillRect(X(frames[a] - 0.5) + 0.5, y + 6, Math.max(1, X(frames[b] + 0.5) - X(frames[a] - 0.5) - 1), ROW - 12);
      }
      g.globalAlpha = 1;
      for (const f of Object.keys(track.keys ?? {}).map(Number)) {
        if (!track.points[f]) continue;
        const [x, m] = [X(f), y + ROW / 2];
        g.fillStyle = '#f2c14e';
        g.beginPath();
        g.moveTo(x, m - 5); g.lineTo(x + 4.5, m); g.lineTo(x, m + 5); g.lineTo(x - 4.5, m);
        g.fill();
      }
      g.restore();
    });
    g.restore();
    if (!rows.length) { g.fillStyle = muted; g.textAlign = 'center'; g.fillText(t('No tracks yet', '아직 트랙이 없습니다'), (left + width) / 2, height / 2); }
    playhead();
    const rowAt = (x, y) => { const i = y < RULER ? -1 : Math.floor((y - RULER + state.scroll) / ROW); return rows[i] ? i : -1; };
    return { left, frameAt, rowAt, trackAt: (x, y) => rows[rowAt(x, y)] ?? null, toRegion: (f, row) => [X(f), height - (RULER + (row + 0.5) * ROW - state.scroll)] };
  }
  const chosen = selectedTracks(clip);
  const tracks = chosen.length ? chosen : clip.tracks.filter((x) => !x.hide);
  const curves = tracks.flatMap((track) => curvesOf(track, state.graphMode, errorAt(clip)).map((c) => ({ ...c, track, colour: c.axis < 0 ? '#e0b040' : LINES[c.axis] })));
  if (state.graphMode === 'ERROR' && clip.solve?.frameErrors) curves.push({ track: null, colour: text, width: 2, points: Object.entries(clip.solve.frameErrors).filter(([, e]) => Number.isFinite(e)).map(([f, e]) => [Number(f), e]) });
  const active = chosen.length ? activeTrack(clip) : null;
  let [low, high] = [Infinity, -Infinity];
  for (const c of curves) for (const [f, v] of c.points) if (f >= from && f <= to) { low = Math.min(low, v); high = Math.max(high, v); }
  if (!(low <= high)) [low, high] = [-1, 1];
  if (state.graphMode === 'ERROR') low = 0;
  if (high - low < 1e-3) { low -= 0.5; high += 0.5; }
  let pad = (high - low) * 0.08;
  if (state.values) { [low, high] = state.values; pad = 0; }
  const Y = (v) => RULER + 4 + ((high + pad - v) / (high - low + 2 * pad)) * (height - RULER - 8);
  const rise = niceStep(high - low + 2 * pad, height - RULER, 36);
  for (let v = Math.ceil((low - pad) / rise) * rise; v <= high + pad; v += rise) {
    const y = Y(v);
    g.strokeStyle = line;
    g.lineWidth = Math.abs(v) < rise / 2 ? 1.6 : 0.6;
    g.beginPath();
    g.moveTo(left, y);
    g.lineTo(width, y);
    g.stroke();
    g.fillStyle = muted;
    g.textAlign = 'right';
    g.fillText(String(Math.round(v * 1e4) / 1e4), left - 5, y);
  }
  g.save();
  g.beginPath();
  g.rect(left, RULER, width - left, height - RULER);
  g.clip();
  for (const c of curves) {
    g.strokeStyle = c.colour;
    g.lineWidth = c.width ?? (c.track === active || chosen.length < 4 ? 1.5 : 1);
    g.globalAlpha = !active || !c.track || c.track === active ? 1 : 0.55;
    g.beginPath();
    let last = null;
    for (const [f, v] of c.points) { if (last === f - 1) g.lineTo(X(f), Y(v)); else g.moveTo(X(f), Y(v)); last = f; }
    g.stroke();
    if (c.points.length * 5 < width) { g.fillStyle = c.colour; for (const [f, v] of c.points) g.fillRect(X(f) - 1.5, Y(v) - 1.5, 3, 3); }
    if (c.track && c.track === active && active.knots) { g.fillStyle = '#ffd24d'; g.strokeStyle = '#000'; g.lineWidth = 1; for (const [f, v] of c.points) if ((active.knots[f] ?? 0) & (c.axis < 0 ? 3 : 1 << c.axis)) { g.beginPath(); g.arc(X(f), Y(v), 4, 0, 7); g.fill(); g.stroke(); } }
    g.globalAlpha = 1;
  }
  g.restore();
  if (!curves.some((c) => c.points.length)) { g.fillStyle = muted; g.textAlign = 'center'; g.fillText(state.graphMode === 'ERROR' ? t('Solve the camera to see its error', '카메라를 풀면 오차가 보입니다') : t('Track a marker to see how it moves', '마커를 추적하면 움직임이 보입니다'), (left + width) / 2, height / 2); }
  g.textAlign = 'left';
  g.fillStyle = muted;
  g.fillText(state.graphMode === 'SPEED' ? 'px/f' : 'px', 6, RULER / 2);
  playhead();
  return { left, frameAt, curves, toRegion: (f, v) => [X(f), height - Y(v)], values: [low - pad, high + pad], perValue: (high - low + 2 * pad) / (height - RULER - 8), rowAt: () => -1, trackAt: (x, y) => { let [best, hit] = [12, null]; for (const c of curves) for (const [f, v] of c.points) { const d = Math.hypot(X(f) - x, Y(v) - y); if (d < best) { best = d; hit = c.track; } } return hit; } };
}
