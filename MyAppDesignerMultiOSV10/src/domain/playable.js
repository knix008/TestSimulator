// Makes every sample something to play, not only to look at: the parts a person would press — buttons,
// cards and list rows, tab bar items, back / close icons — get prototype interactions, and the screens of
// a page can be swiped through. The interactions a sample made itself stay as they are; only layers
// without one (and not inside one) are wired.
//
// - A page with several screens: buttons, cards and rows go to the next screen (the last one back to the
//   first), back-like layers go back, a tab item goes to the screen named like it, a swipe to the left /
//   right goes to the next screen / back.
// - A page with one screen: a small notice frame is added beside it; buttons, cards and rows open it as an
//   overlay (a press outside or its Close button closes it).
// - A screen without anything to press (a poster, a social post): a press anywhere goes to the next one.
// - An instance of a "State=Default" variant shows its "State=Hover" sibling while the pointer is on it.
import { childrenOf, FRAME_LIKE } from '../design/model.js';
import { changeTargets, createInteraction, topFrames } from '../design/prototype.js';
import { C, button, frame, text } from './build.js';

const BACK_NAME = /^(back|cancel|close|dismiss|뒤로|취소|닫기|이전)\b|[‹←]$|^[‹←]/i;
const CONTAINERS = new Set(['FRAME', 'INSTANCE', 'GROUP']);

const move = (direction) => ({ type: 'moveIn', direction, easing: 'easeOut', duration: 300 });
const push = (direction) => ({ type: 'push', direction, easing: 'easeOut', duration: 300 });
const dissolve = () => ({ type: 'dissolve', direction: 'left', easing: 'easeOut', duration: 200 });

const hasSolid = (paints) => (paints ?? []).some((p) => p && p.visible !== false && (p.type === 'solid' || p.type?.startsWith?.('gradient') || p.stops));
const textsIn = (n) => { let count = 0; const visit = (c) => { if (c.type === 'TEXT') count += 1; childrenOf(c).forEach(visit); }; childrenOf(n).forEach(visit); return count; };
const words = (n) => { const out = []; const visit = (c) => { if (c.type === 'TEXT') out.push(String(c.characters ?? c.name ?? '')); childrenOf(c).forEach(visit); }; visit(n); return out.join(' ').toLowerCase(); };

/** A pressable look: a filled or outlined box no taller than a button, with a label or an icon. */
function isButtonLike(n) {
  if (!CONTAINERS.has(n.type) || n.type === 'GROUP') return false;
  const h = n.height ?? 0; const w = n.width ?? 0;
  if (h < 20 || h > 72 || w < 20 || w > 420) return false;
  if (!hasSolid(n.fills) && !(n.strokes ?? []).length) return false;
  const kids = childrenOf(n);
  return kids.length > 0 && kids.length <= 4 && textsIn(n) <= 2;
}

/** A card or list row: a repeated part (an instance) or a box with a few things in it. */
function isCardLike(n, screen) {
  if (n.type === 'INSTANCE') return (n.height ?? 0) >= 32 && (n.width ?? 0) >= 60 && (n.height ?? 0) < (screen.height ?? 0) * 0.8;
  if (n.type !== 'FRAME') return false;
  const h = n.height ?? 0; const w = n.width ?? 0;
  if (h < 48 || w < 80 || h > (screen.height ?? 0) * 0.6 || w > (screen.width ?? 0) * 0.95) return false;
  return childrenOf(n).length >= 2 && textsIn(n) >= 1 && (hasSolid(n.fills) || (n.strokes ?? []).length > 0 || (n.effects ?? []).length > 0);
}

const isBackLike = (n) => BACK_NAME.test(String(n.name ?? '').trim());

/** The layers of a screen worth pressing, outermost first; nothing inside a control, a component or a wired layer. */
function pressables(screen) {
  const found = [];
  const visit = (n) => {
    for (const c of childrenOf(n)) {
      if (c.visible === false || c.locked) continue;
      if (c.interactions?.length || c.control) continue;
      if (c.type === 'COMPONENT' || c.type === 'COMPONENT_SET') continue;
      if (isBackLike(c) && CONTAINERS.has(c.type)) { found.push({ node: c, kind: 'back' }); continue; }
      if (isButtonLike(c)) { found.push({ node: c, kind: 'button' }); continue; }
      if (isCardLike(c, screen)) { found.push({ node: c, kind: 'card' }); }
      if (c.type !== 'INSTANCE' && FRAME_LIKE.has(c.type)) visit(c);
      else if (c.type === 'GROUP') visit(c);
    }
  };
  visit(screen);
  return found;
}

/** Tab bars (control kind "tabs") anywhere on the page, components included (their instances follow). */
function tabBars(root) {
  const bars = [];
  const visit = (n) => { for (const c of childrenOf(n)) { if (c.control?.kind === 'tabs') bars.push(c); else if (c.type !== 'INSTANCE') visit(c); } };
  visit(root);
  return bars;
}

/** The screen a tab label points to: the one whose name or texts share a word with it; else the first / last. */
function screenForTab(label, index, count, screens) {
  const key = String(label ?? '').toLowerCase().replace(/^tab\s*/, '').trim();
  if (key) {
    const named = screens.find((s) => String(s.name ?? '').toLowerCase().includes(key));
    if (named) return named;
  }
  if (index === 0) return screens[0];
  if (index === count - 1 && screens.length > 1) return screens[screens.length - 1];
  return null;
}

function add(node, trigger, action) {
  node.interactions = [...(node.interactions ?? []), createInteraction(trigger, action)];
}

/** Wires the screens of every page of a sample document (see the top of this file). `L(ko, en)` picks the words. */
export function makePlayable(doc, L) {
  for (const page of doc.pages ?? []) {
    const screens = topFrames(page).filter((s) => s.type === 'FRAME' && s.visible !== false);
    if (!screens.length) continue;
    for (const screen of screens) wireHover(doc, screen);
    if (screens.length === 1) wireSingle(page, screens[0], L);
    else wireMany(page, screens);
  }
  return doc;
}

/** Instances of a variant "State=Default" whose set has a "State=Hover" show it while the pointer is on them. */
function wireHover(doc, screen) {
  const visit = (n) => {
    for (const c of childrenOf(n)) {
      if (c.type === 'INSTANCE' && c.mainId && !(c.interactions ?? []).some((it) => it.trigger?.type === 'hover')) {
        const variants = changeTargets(doc, c.mainId);
        const main = variants.find((v) => v.id === c.mainId);
        const hover = main && /state\s*=\s*default/i.test(main.name) ? variants.find((v) => v.name === main.name.replace(/(state\s*=\s*)default/i, '$1Hover')) : null;
        if (hover) add(c, 'hover', { type: 'changeTo', destinationId: hover.id, transition: dissolve() });
      } else if (c.type !== 'INSTANCE') visit(c);
    }
  };
  visit(screen);
}

function wireMany(page, screens) {
  screens.forEach((screen, i) => {
    const next = screens[(i + 1) % screens.length];
    const found = pressables(screen);
    for (const { node, kind } of found) {
      if (kind === 'back') add(node, 'click', { type: 'back', transition: move('right') });
      else add(node, 'click', { type: 'navigate', destinationId: next.id, transition: kind === 'card' ? move('left') : dissolve() });
    }
    // Nothing to press on it (a poster, a social post): a press anywhere goes on, like a slide show.
    let clickable = false;
    const visit = (n) => { if (n.interactions?.some((it) => it.trigger?.type === 'click')) clickable = true; childrenOf(n).forEach(visit); };
    visit(screen);
    if (!clickable) add(screen, 'click', { type: 'navigate', destinationId: next.id, transition: push('left') });
    const swipes = new Set((screen.interactions ?? []).map((it) => it.trigger?.type));
    if (!swipes.has('swipeLeft') && i < screens.length - 1) add(screen, 'swipeLeft', { type: 'navigate', destinationId: screens[i + 1].id, transition: push('left') });
    if (!swipes.has('swipeRight') && i > 0) add(screen, 'swipeRight', { type: 'back', transition: push('right') });
  });
  for (const bar of tabBars(page)) {
    const items = childrenOf(bar);
    items.forEach((item, index) => {
      if (item.interactions?.length) return;
      const target = screenForTab(words(item) || item.name, index, items.length, screens);
      if (target) add(item, 'click', { type: 'navigate', destinationId: target.id, transition: dissolve() });
    });
  }
}

function wireSingle(page, screen, L) {
  const found = pressables(screen);
  if (!found.length) return;
  const right = Math.max(...topFrames(page).map((s) => (s.x ?? 0) + (s.width ?? 0)));
  const close = button(L('닫기', 'Close'), 0, 0, { fill: C.blue, name: L('닫기', 'Close') });
  const notice = frame(L('알림 (프로토타입)', 'Notice (prototype)'), right + 120, screen.y ?? 0, 340, 200, {
    fill: C.white, radius: 16, shadow: true, layout: 'vertical', gap: 12, pad: 24, layoutSizingV: 'hug',
  }, [
    text(L('눌렀습니다', 'Pressed'), 0, 0, { size: 20, weight: 700, name: L('제목', 'Title') }),
    text(L('이 부분에 연결된 오버레이입니다. 바깥을 누르거나 닫기를 누르면 닫힙니다.', 'An overlay linked to this part. Press outside it or Close to close it.'), 0, 0, { size: 14, color: C.dim, w: 292, lineHeight: 140, name: L('설명', 'Text') }),
    close,
  ]);
  add(close, 'click', { type: 'closeOverlay', transition: dissolve() });
  page.children.push(notice);
  for (const { node, kind } of found) {
    if (kind === 'back') continue;
    add(node, 'click', { type: 'openOverlay', destinationId: notice.id, overlay: { position: 'center', closeOnOutside: true, background: '#00000066' }, transition: { type: 'moveIn', direction: 'bottom', easing: 'easeOut', duration: 250 } });
  }
}
