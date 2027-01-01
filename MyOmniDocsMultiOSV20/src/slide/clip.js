// Playing a slide's sound and video: only the kept part of a trimmed clip, with its captions under it.
import { parseCues, cueAt } from './vtt.js';

const walk = (list, fn) => { for (const el of list ?? []) { fn(el); walk(el.children, fn); } };

/** Holds a <video> or <audio> to the part from `trimStart` to `trimEnd` (0: to the end). */
export function trimPlayer(player, { trimStart = 0, trimEnd = 0, loop = false } = {}) {
  if (!trimStart && !trimEnd) return;
  const end = () => (trimEnd > trimStart ? trimEnd : Infinity);
  const toStart = () => { if (player.readyState > 0 && Math.abs(player.currentTime - trimStart) > 0.05) player.currentTime = trimStart; };
  player.addEventListener('loadedmetadata', toStart);
  toStart();
  player.addEventListener('play', () => { if (player.currentTime < trimStart - 0.25 || player.currentTime >= end() - 0.05) player.currentTime = trimStart; });
  player.addEventListener('timeupdate', () => {
    if (player.currentTime < trimStart - 0.25 && !player.seeking) player.currentTime = trimStart;
    if (player.currentTime < end()) return;
    if (loop) player.currentTime = trimStart;
    else if (!player.paused) { player.pause(); player.currentTime = end(); }
  });
}

/** The track to show first: the one in the language of the page, else the first. */
export const firstTrack = (tracks, lang) => Math.max(0, tracks.findIndex((c) => String(c.lang).toLowerCase().startsWith(String(lang).toLowerCase())));

/**
 * The clips drawn in `root` for `elements`: trimmed, and with a line of captions over each.
 * `choice()` says which track (-1: none). Returns { tracks, redraw }: the labels of the tracks there are.
 */
export function wireClips(root, elements, choice) {
  const labels = [];
  const redraws = [];
  walk(elements, (el) => {
    const m = el.media;
    if (el.type !== 'media' || !m) return;
    const node = root.querySelector(`.sp-media[data-id="${CSS.escape(el.id ?? '')}"]`);
    const player = node?.querySelector('video, audio');
    if (!player) return;
    trimPlayer(player, m);
    const tracks = (m.captions ?? []).map((c) => ({ ...c, cues: parseCues(c.vtt) }));
    if (!tracks.length) return;
    tracks.forEach((c, i) => { labels[i] ??= c.label || c.lang || String(i + 1); });
    const line = document.createElement('div');
    line.className = `show-caption ${m.kind === 'audio' ? 'below' : ''}`;
    line.setAttribute('aria-live', 'polite');
    node.append(line);
    const draw = () => {
      const c = tracks[choice()] ?? null;
      const text = c && (player.currentTime > 0 || !player.paused) ? cueAt(c.cues, player.currentTime) : '';
      if (line.dataset.text === text) return;
      line.dataset.text = text;
      line.replaceChildren(...(text ? [Object.assign(document.createElement('span'), { textContent: text })] : []));
    };
    for (const name of ['timeupdate', 'seeked', 'play']) player.addEventListener(name, draw);
    redraws.push(draw);
  });
  return { tracks: labels, redraw: () => redraws.forEach((f) => f()) };
}
