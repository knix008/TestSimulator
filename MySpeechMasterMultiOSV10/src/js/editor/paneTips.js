// Task Pane (package start): no instruction lines or empty-state sentences in the pane — their
// text becomes the tooltip of the control or heading it belongs to. Data stays: counts, times,
// sizes and statistics (anything with a digit), warnings and errors, field labels and values.
const isData = (t) => /\d/.test(t) && t.length <= 40;   // a count / time / size, not a sentence

/** Where a hint's text goes: the control or heading just before it, else its section heading. */
function tipTarget(el) {
  for (let n = el.previousElementSibling; n; n = n.previousElementSibling) {
    if (n.matches('.pane-tip-src') || !n.getClientRects().length) continue;
    if (n.matches('h4, h3, summary, button, .ibtn, .insp-row, .ibtn-row, input, select, .seg, .num-field, .color-btn, label')) {
      return n.matches('.insp-row') ? (n.querySelector(':scope > label') || n) : n;
    }
    break;
  }
  const sec = el.closest('.insp-sec, details, section');
  return sec?.querySelector(':scope > h4, :scope > summary, :scope > h3')
    || document.querySelector('#right-tabs .panel-tab.active') || el.parentElement;
}

function addTip(target, text) {
  if (!target || !text) return;
  const cur = target.getAttribute('title') || '';
  if (!cur.includes(text)) target.setAttribute('title', cur ? `${cur}\n${text}` : text);
}

/** Converts the hints inside `root` (idempotent). */
export function hintsToTips(root) {
  for (const el of root.querySelectorAll('.dlg-hint, .insp-hint, .pane-hint, .empty-hint, .hint')) {
    if (el.classList.contains('pane-tip-src') || el.closest('.ai-log, .warn, .error, .danger') || el.matches('.ip-count, .ip-data, .ip-multi')) continue;
    const text = el.textContent.trim();
    if (!text || isData(text)) continue;
    addTip(tipTarget(el), text);
    el.classList.add('pane-tip-src');
  }
  // the "select an object" message: only its icon, the sentence as tooltip
  for (const el of root.querySelectorAll('.insp-empty')) {
    const text = el.textContent.trim();
    if (!text) continue;
    addTip(el, text);
    for (const n of [...el.childNodes]) if (!(n.nodeType === 1 && (n.nodeName.toLowerCase() === 'svg' || n.querySelector?.('svg')))) n.remove();
  }
  // review notes that only inform ("done, no problems", "how it checks"): an icon with a tooltip
  for (const el of root.querySelectorAll('.proof-note.ok, .proof-note.info')) {
    const tx = el.querySelector('.pn-text');
    if (!tx || el.classList.contains('tip-only')) continue;
    addTip(el, tx.textContent.trim());
    el.classList.add('tip-only');
  }
}
