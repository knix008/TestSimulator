// Package extras — online video elements in every render mode, and the slide show side:
// the poster frame (fetched thumbnail) in the editor, thumbnails, export and print; in the show a
// play button that swaps in the provider's embedded player (or plays at once with "Automatically"),
// and an "offline" notice with the poster when there is no connection. Also marks followed
// hyperlinks in the show (theme followed-hyperlink colour).
import { escapeHtml as esc } from '../core/util.js';
import { embedSrc, linkHref } from './extrasModel.js';

const PROVIDER = { youtube: 'YouTube', vimeo: 'Vimeo', dailymotion: 'Dailymotion', other: '' };
const MSG = {
  offline: ['오프라인 상태입니다. 온라인 비디오를 재생하려면 인터넷에 연결하세요.', 'You are offline. Connect to the Internet to play this online video.'],
  play: ['온라인 비디오 재생', 'Play online video'],
};
const msg = (k) => MSG[k][(globalThis.document?.documentElement?.lang || 'ko').startsWith('en') ? 1 : 0];

const PLAY = '<svg viewBox="0 0 68 48" width="68" height="48" aria-hidden="true"><path d="M66.5 7.7a8.5 8.5 0 0 0-6-6C55.2.3 34 .3 34 .3s-21.2 0-26.5 1.4a8.5 8.5 0 0 0-6 6C.1 13 .1 24 .1 24s0 11 1.4 16.3a8.5 8.5 0 0 0 6 6C12.8 47.7 34 47.7 34 47.7s21.2 0 26.5-1.4a8.5 8.5 0 0 0 6-6C67.9 35 67.9 24 67.9 24s0-11-1.4-16.3z" fill="#e11d48" fill-opacity=".92"/><path d="M27 34.2 45 24 27 13.8z" fill="#fff"/></svg>';

/** Inner HTML of an online video element. */
export function onlineVideoHtml(e, ctx) {
  const poster = e.poster ? ctx.mediaUrl(e.poster) : '';
  const still = poster
    ? `<img class="ov-poster" src="${esc(poster)}" alt="${esc(e.title || '')}" draggable="false" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block">`
    : `<div class="ov-poster ov-blank" style="position:absolute;inset:0;background:linear-gradient(135deg,#1f2937,#111827)"></div>`;
  const label = [PROVIDER[e.provider] || '', e.title || ''].filter(Boolean).join(' · ') || (e.url || '');
  const caption = !poster || ctx.mode === 'edit' ? `<div class="ov-caption" style="position:absolute;left:0;right:0;bottom:0;padding:6px 10px;background:linear-gradient(transparent,#000a);color:#fff;font:600 13px/1.3 'Segoe UI',sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:none">${esc(label)}</div>` : '';
  const play = ctx.mode === 'print' || ctx.mode === 'thumb' && poster ? '' : `<button type="button" class="ov-play" title="${esc(msg('play'))}" style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);border:0;background:none;padding:0;cursor:pointer;${ctx.mode === 'show' ? '' : 'pointer-events:none;'}">${PLAY}</button>`;
  const info = ctx.mode === 'show' ? ` data-ov="${esc(JSON.stringify({ src: embedSrc(e, { autoplay: true }), auto: e.startMode === 'auto' }))}"` : '';
  return `<div class="ov-frame"${info} style="position:absolute;inset:0;overflow:hidden;background:#000;border-radius:2px">${still}${caption}${play}</div>`;
}

/** Swap the poster for the embedded player (show). Returns true when a player was started. */
export function activateOnlineVideo(node) {
  const frame = node?.querySelector?.('.ov-frame[data-ov]');
  if (!frame || frame.querySelector('iframe')) return false;
  let info;
  try { info = JSON.parse(frame.dataset.ov); } catch { return false; }
  if (globalThis.navigator && navigator.onLine === false) {
    if (!frame.querySelector('.ov-offline')) frame.insertAdjacentHTML('beforeend', `<div class="ov-offline" style="position:absolute;left:8%;right:8%;bottom:10%;padding:10px 14px;border-radius:8px;background:#000c;color:#fff;font:600 15px/1.4 'Segoe UI',sans-serif;text-align:center">${esc(msg('offline'))}</div>`);
    return false;
  }
  const ifr = document.createElement('iframe');
  ifr.className = 'ov-player';
  ifr.src = info.src;
  ifr.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
  ifr.allowFullscreen = true;
  ifr.referrerPolicy = 'strict-origin-when-cross-origin';
  ifr.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;background:#000';
  frame.querySelector('.ov-play')?.remove();
  frame.appendChild(ifr);
  return true;
}

/**
 * Slide show wiring for one rendered layer (called from ShowEngine.bindHover):
 * play buttons, "Automatically" players, offline notices and followed-hyperlink colours.
 */
export function bindShowLayer(engine, layer) {
  for (const frame of layer.querySelectorAll('.ov-frame[data-ov]')) {
    const node = frame.closest('.el');
    const btn = frame.querySelector('.ov-play');
    const go = (ev) => { ev.stopPropagation(); ev.preventDefault(); activateOnlineVideo(node); };
    btn?.addEventListener('pointerdown', go);
    frame.addEventListener('pointerdown', (ev) => { if (!frame.querySelector('iframe')) go(ev); });
    let info = {};
    try { info = JSON.parse(frame.dataset.ov); } catch { /* */ }
    if (info.auto && !engine.opts?.export) setTimeout(() => { if (node.isConnected) activateOnlineVideo(node); }, 60);
    else if (!engine.opts?.export && globalThis.navigator && navigator.onLine === false) activateOnlineVideo(node);
  }
  const visited = engine.visitedLinks || (engine.visitedLinks = new Set());
  for (const a of layer.querySelectorAll('a.tl[data-href]')) if (visited.has(a.dataset.href) && a.dataset.fol) a.style.color = a.dataset.fol;
}

/** A hyperlink was followed in the show: remember it and recolour every anchor with the same target. */
export function markVisited(engine, link, root) {
  const href = typeof link === 'string' ? link : linkHref(link);
  if (!href) return;
  (engine.visitedLinks || (engine.visitedLinks = new Set())).add(href);
  for (const a of (root || document).querySelectorAll('a.tl[data-href]')) if (a.dataset.href === href && a.dataset.fol) a.style.color = a.dataset.fol;
}
