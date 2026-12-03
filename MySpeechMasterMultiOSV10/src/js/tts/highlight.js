// The sentence being read, highlighted in a notes view (package tts): presenter view notes,
// the notes pane. Uses the CSS Custom Highlight API (no DOM changes, so re-renders and editing
// are not disturbed); `::highlight(msm-tts)` is styled once per document.

/** Range of characters [start, end) of paragraph `para` inside `root`. */
export function paragraphRange(root, para, start, end) {
  const paras = root.querySelectorAll('.tp');
  let host = paras.length ? paras[para] : null;
  if (!host && !paras.length) host = root;   // plain-text notes: one text, lines split by \n
  if (!host) return null;
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  let pos = 0, sNode = null, sOff = 0, eNode = null, eOff = 0;
  let base = 0;
  if (host === root && !paras.length) {
    // plain text: skip to the paragraph's line
    const lines = (root.textContent || '').split('\n');
    for (let i = 0; i < para && i < lines.length; i++) base += lines[i].length + 1;
  }
  const a = base + start, b = base + end;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const len = n.nodeValue.length;
    if (!sNode && a <= pos + len) { sNode = n; sOff = Math.max(0, a - pos); }
    if (sNode && b <= pos + len) { eNode = n; eOff = Math.max(0, b - pos); break; }
    pos += len;
  }
  if (!sNode) return null;
  const r = doc.createRange();
  r.setStart(sNode, Math.min(sOff, sNode.nodeValue.length));
  if (eNode) r.setEnd(eNode, Math.min(eOff, eNode.nodeValue.length));
  else r.setEnd(sNode, sNode.nodeValue.length);
  return r;
}

function ensureStyle(doc) {
  if (doc.getElementById('msm-tts-hl-style')) return;
  const st = doc.createElement('style');
  st.id = 'msm-tts-hl-style';
  st.textContent = '::highlight(msm-tts){background:rgba(250,204,21,.55);color:inherit}';
  doc.head.appendChild(st);
}

/** Highlight `cur` ({ kind: 'notes', para, start, end }) in `root`; null clears. → the range or null. */
export function highlightNotes(root, cur) {
  const doc = root?.ownerDocument;
  const win = doc?.defaultView;
  const reg = win?.CSS?.highlights;
  if (!reg) return null;
  ensureStyle(doc);
  if (!cur || cur.kind !== 'notes') { reg.delete('msm-tts'); root.dataset.ttsPara = ''; return null; }
  const r = paragraphRange(root, cur.para, cur.start, cur.end);
  if (!r) { reg.delete('msm-tts'); return null; }
  reg.set('msm-tts', new win.Highlight(r));
  root.dataset.ttsPara = String(cur.para);
  // keep the sentence in view
  const rect = r.getBoundingClientRect(), box = root.getBoundingClientRect();
  if (rect.height && (rect.top < box.top || rect.bottom > box.bottom)) root.scrollTop += rect.top - box.top - box.height / 3;
  return r;
}
