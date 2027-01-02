// A document divided into pages: headings stay with what follows them, lists and tables go on over the page.
import { L } from './i18n.js';
import { esc } from './ui.js';

const isHead = (el) => /^H[1-6]$/.test(el.tagName);

/** Every picture knows its size before the pages are measured. */
async function loaded(box) {
  await Promise.all([...box.querySelectorAll('img')].map((i) => new Promise((done) => {
    i.removeAttribute('loading');
    const end = () => { if (i.naturalWidth) { i.width = i.naturalWidth; i.height = i.naturalHeight; } done(); };
    if (i.complete && i.src) end(); else { i.onload = end; i.onerror = done; }
  })));
}

/** `html`, `heads`: the document. `room`: [width, height] of the text in millimetres. `size`: 1 is the
 *  usual size. Answers with elements of the class "text", one a page. */
export async function paginate({ html, heads }, { room: [w, h], size, pictures = true, contents = true }) {
  const box = document.createElement('div');
  box.innerHTML = html;
  if (!pictures) for (const i of box.querySelectorAll('img')) i.remove();
  await loaded(box);
  const bench = document.createElement('div');
  bench.className = 'bench';
  document.body.append(bench);
  const pages = [];
  let page = null;
  const next = () => {
    page = document.createElement('div');
    page.className = 'text';
    page.style.cssText = `width: ${w}mm; height: ${h}mm; --large: ${size}; --tall: ${Math.round(h * 0.46)}mm`;
    pages.push(page);
    bench.replaceChildren(page);
  };
  const full = () => page.scrollHeight > page.clientHeight + 1 || page.scrollWidth > page.clientWidth + 1;
  /** One paragraph, one entry of a list or one row of a table. `shell` makes the list or table around it. */
  const put = (el, shell, nth = 0) => {
    const add = () => {
      if (!shell) { page.append(el); return el; }
      if (page.lastElementChild?.of !== shell) { const s = shell.make(nth); s.of = shell; page.append(s); }
      (page.lastElementChild.tBodies?.[0] ?? page.lastElementChild).append(el);
      return page.lastElementChild;
    };
    const had = page.children.length;
    let block = add();
    if (page.scrollHeight <= page.clientHeight + 1) { if (full()) shrink(block); return; }
    if (had && ![...page.children].slice(0, had).every(isHead)) {
      el.remove();
      if (page.children.length > had) block.remove();
      const along = [];
      while (page.lastElementChild && isHead(page.lastElementChild)) { along.unshift(page.lastElementChild); page.lastElementChild.remove(); }
      next();
      page.append(...along);
      block = add();
    }
    // Alone on its page and still too much: it is made smaller.
    if (full()) shrink(block);
  };
  const shrink = (block) => { for (let k = 0.94; full() && k > 0.2; k *= 0.94) block.style.zoom = k; };
  const divide = (el) => {
    if (/^[UO]L$/.test(el.tagName)) {
      const shell = { make: (n) => { const l = document.createElement(el.tagName); if (l.tagName === 'OL') l.start = n + 1; return l; } };
      [...el.children].forEach((x, i) => put(x, shell, i));
    } else if (el.tagName === 'TABLE') {
      const shell = { make: () => { const t = document.createElement('table'); t.append(el.tHead.cloneNode(true), document.createElement('tbody')); return t; } };
      for (const r of [...el.tBodies[0].rows]) put(r, shell);
    } else put(el);
  };
  next();
  const list = heads.filter((x) => x[0] === 2 || x[0] === 3);
  const all = [...box.children];
  const entries = [];
  if (contents && list.length > 2) {
    if (all[0]?.tagName === 'H1') put(all.shift());
    const t = document.createElement('h4');
    t.className = 'contents'; t.textContent = L('차례', 'Contents');
    put(t);
    for (const [n, name] of list) { const p = document.createElement('p'); p.className = `entry ${n === 3 ? 'sub' : ''}`; p.innerHTML = `<span>${esc(name)}</span><i></i><b>000</b>`; entries.push(p); put(p); }
    next();
  }
  all.forEach(divide);
  bench.remove();
  // The numbers are known now.
  const at = new Map();
  let i = 0;
  pages.forEach((p, n) => { for (const x of p.querySelectorAll('h2, h3')) at.set(i++, n + 1); });
  entries.forEach((p, k) => { p.lastElementChild.textContent = at.get(k) ?? ''; });
  return pages.filter((p) => p.children.length);
}
