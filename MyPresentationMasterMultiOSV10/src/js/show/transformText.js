// Transform by words / characters (Transform › Words / Characters): the text of a matched
// object is cut into word or letter runs on both slides, equal runs are paired (nearest in
// reading order) and each one flies from its old place, size and colour to the new one; only
// runs without a partner fade out / in. The object's shape transforms from the old box.
import { splitText } from './effects.js';

const textRoot = (node) => node.querySelector('.el-text-inner') || node;
function rectIn(el, stageRect, k) {
  const r = el.getBoundingClientRect();
  return { x: (r.left - stageRect.left) / k, y: (r.top - stageRect.top) / k, w: r.width / k, h: r.height / k };
}
const shapeParts = (node) => [...node.querySelectorAll(':scope > svg.el-svg, :scope > .el-bg, :scope > .el-fx > svg.el-svg, :scope > .el-fx > .el-bg, :scope > .el-img')];

/** Pair tokens with the same text, each new token taking the nearest unused old one. */
export function pairTokens(oldTexts, newTexts) {
  const used = new Set();
  const pairs = new Array(newTexts.length).fill(-1);
  const scaleIdx = oldTexts.length / Math.max(1, newTexts.length);
  newTexts.forEach((t, i) => {
    let best = -1, bestD = Infinity;
    oldTexts.forEach((o, j) => {
      if (used.has(j) || o !== t) return;
      const d = Math.abs(j - i * scaleIdx);
      if (d < bestD) { bestD = d; best = j; }
    });
    if (best >= 0) { used.add(best); pairs[i] = best; }
  });
  return pairs;
}

/**
 * Animations for one matched text object.
 * @param o / e  old / new element models   @param oldNode / newNode their DOM nodes (same stage)
 * @param by 'word' | 'letter'   @param stage the show stage   @param scale stage scale
 */
export function transformTextAnims(o, e, oldNode, newNode, by, stage, scale, dur, ease) {
  const anims = [];
  const opt = { duration: dur, easing: ease, fill: 'both' };
  const sr = stage.getBoundingClientRect();
  const oldToks = splitText(textRoot(oldNode), by);
  const newToks = splitText(textRoot(newNode), by);
  const oR = oldToks.map((t) => rectIn(t, sr, scale)), nR = newToks.map((t) => rectIn(t, sr, scale));
  const oC = oldToks.map((t) => getComputedStyle(t).color), nC = newToks.map((t) => getComputedStyle(t).color);
  const pairs = pairTokens(oldToks.map((t) => t.textContent), newToks.map((t) => t.textContent));
  const matchedOld = new Set(pairs.filter((j) => j >= 0));
  newToks.forEach((tok, i) => {
    const j = pairs[i];
    tok.style.transformOrigin = '0 0';
    if (j < 0) { anims.push(tok.animate([{ opacity: 0 }, { opacity: 0, offset: 0.4 }, { opacity: 1 }], opt)); return; }
    const a = oR[j], b = nR[i];
    const s = b.h > 0 ? a.h / b.h : 1;
    anims.push(tok.animate([{ transform: `translate(${a.x - b.x}px, ${a.y - b.y}px) scale(${s})`, color: oC[j] }, { transform: 'translate(0px, 0px) scale(1)', color: nC[i] }], opt));
  });
  oldToks.forEach((tok, j) => {
    if (matchedOld.has(j)) tok.style.visibility = 'hidden';
    else anims.push(tok.animate([{ opacity: 1 }, { opacity: 0, offset: 0.6 }, { opacity: 0 }], opt));
  });
  // the shape itself grows from the old box; the old one hides
  for (const p of shapeParts(oldNode)) p.style.visibility = 'hidden';
  const box = `translate(${o.x - e.x}px, ${o.y - e.y}px) scale(${o.w / (e.w || 1)}, ${o.h / (e.h || 1)})`;
  for (const p of shapeParts(newNode)) { p.style.transformOrigin = '0 0'; anims.push(p.animate([{ transform: box }, { transform: 'translate(0px, 0px) scale(1, 1)' }], opt)); }
  oldNode.style.visibility = '';
  return anims;
}
