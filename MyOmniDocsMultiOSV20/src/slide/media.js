// Sound and video on a slide in the show: loudness, coming up and going down, playing over the next slides,
// hidden while still, back to the start at the end, the whole screen, and animations that start at a bookmark.
import { wireClips } from './clip.js';

const each = (list, fn) => { for (const el of list ?? []) { fn(el); each(el.children, fn); } };

/**
 * Wires the clips drawn in `root`. opts: { track() → the caption track, onMark(id, name), muted }.
 * Returns { langs, tracks, redraw, start(), act(id, what), leave(stage) }.
 */
export function wireMedia(root, slide, { track, onMark }) {
  const elements = slide.elements ?? [];
  const wired = wireClips(root, elements, track);
  const clips = new Map();
  each(elements, (el) => {
    if (el.type !== 'media') return;
    const node = root.querySelector(`.sp-media[data-id="${CSS.escape(el.id ?? '')}"]`);
    const player = node?.querySelector('video, audio');
    if (!player) return;
    const m = el.media ?? {};
    const loud = Math.max(0, Math.min(1, m.volume ?? 1));
    const item = { el, m, node, player, at: -1 };
    clips.set(el.id, item);
    player.volume = loud;
    const end = () => (m.trimEnd > 0 ? m.trimEnd : Number.isFinite(player.duration) ? player.duration : 0);
    const level = () => {
      const t = player.currentTime - (m.trimStart ?? 0); const left = end() - player.currentTime;
      const up = m.fadeIn > 0 ? Math.min(1, t / m.fadeIn) : 1; const down = m.fadeOut > 0 && end() > 0 && !player.loop ? Math.min(1, left / m.fadeOut) : 1;
      player.volume = Math.max(0, Math.min(1, loud * Math.max(0, Math.min(up, down))));
    };
    if (m.fadeIn > 0 || m.fadeOut > 0) { const tick = () => { if (!player.isConnected) return; level(); if (!player.paused) requestAnimationFrame(tick); }; player.addEventListener('play', tick); }
    const still = () => { if (m.hide) node.style.opacity = player.paused ? '0' : ''; };
    still();
    player.addEventListener('play', still);
    player.addEventListener('pause', still);
    const ended = () => {
      if (m.rewind) player.currentTime = m.trimStart ?? 0;
      node.classList.remove('whole-screen');
      still();
    };
    player.addEventListener('ended', ended);
    player.addEventListener('pause', () => { if (end() > 0 && player.currentTime >= end() - 0.06) ended(); });
    if (m.fullScreen && m.kind !== 'audio') player.addEventListener('play', () => node.classList.add('whole-screen'));
    if (m.bookmarks?.length) {
      player.addEventListener('timeupdate', () => {
        const now = player.currentTime;
        for (const b of m.bookmarks) if (b.time > item.at && b.time <= now && now - b.time < 2) onMark?.(el.id, b.name);
        item.at = now;
      });
      player.addEventListener('seeking', () => { item.at = player.currentTime; });
    }
  });
  const play = (c) => { if (c.m.trimStart > 0 && c.player.currentTime < c.m.trimStart) c.player.currentTime = c.m.trimStart; c.player.play?.()?.catch?.(() => {}); };
  return {
    ...wired,
    langs: elements.find((x) => x.media?.captions?.length)?.media.captions ?? [],
    /** Clips that start by themselves. */
    start() { for (const c of clips.values()) if (c.m.autoplay) play(c); },
    /** An animation plays, pauses or stops a clip. */
    act(id, what) {
      const c = clips.get(id);
      if (!c) return;
      if (what === 'pause') { if (c.player.paused) play(c); else c.player.pause(); } else if (what === 'stop') { c.player.pause(); c.player.currentTime = c.m.trimStart ?? 0; } else play(c);
    },
    /** Click on a clip without buttons of its own: plays or pauses; true when it was one. */
    click(target) {
      const c = [...clips.values()].find((x) => x.node.contains(target));
      if (!c) return false;
      if (!c.player.controls) { if (c.player.paused) play(c); else c.player.pause(); }
      return true;
    },
    /** Leaving the slide: clips stop, those that play over more slides go on in `keep` (a box outside the slide). */
    leave(keep) {
      for (const c of clips.values()) {
        if (c.m.across > 0 && !c.player.paused && keep) {
          c.player.dataset.left = String(c.m.across);
          const at = c.player.currentTime;
          keep.append(c.player);
          c.player.currentTime = at;
          c.player.play?.()?.catch?.(() => {});
        } else { try { c.player.pause(); } catch { /* gone */ } }
      }
    },
  };
}
