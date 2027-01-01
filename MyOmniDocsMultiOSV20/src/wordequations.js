// The word processor's equation commands: an equation shown in its linear form (UnicodeMath) or built
// up, one at a time or all of them, and numbered display equations: the equation centred on its line
// with "(n)" at the right margin, a SEQ field the document numbers (1), (2) … in order, which a
// cross-reference can point to (the paragraph is a bookmark eq_…).
import { setMore } from './editor/picturelook.js';
import { PT } from './editor/docview.js';
import { setTabsOf } from './editor/tabs.js';
import { equationLook, isLinear } from './ui/mathedit.js';
import { t } from './i18n.js';

const BLOCK = 'p, li, h1, h2, h3, h4, h5, h6, td, th';
const TAB = '<span class="tab" data-tab="1">\t</span>';

export function wordEquations(ctx) {
  const { C } = ctx;
  const view = () => ctx.view();
  const body = () => view()?.body ?? null;
  /** The equation the commands are for: the selected one, or the one the caret or selection is in or beside. */
  function current() {
    const chosen = ctx.selectedObject();
    if (chosen?.matches?.('.math') && chosen.isConnected) return chosen;
    const range = ctx.lastRange?.();
    const node = range?.startContainer;
    const el = node?.nodeType === 1 ? node : node?.parentElement;
    if (!el || !body()?.contains(el)) return null;
    const inside = el.closest('.math');
    if (inside) return inside;
    const block = el.closest(BLOCK);
    const all = block ? [...block.querySelectorAll('.math')] : [];
    return all.length === 1 ? all[0] : null;
  }
  const all = () => [...(body()?.querySelectorAll('.math') ?? [])];
  const label = () => t('caption.equation');
  /** The paragraph of a numbered equation, if `math` is in one. */
  const numberedBlock = (math) => {
    const block = math?.closest(BLOCK);
    return block?.querySelector(':scope > .field[data-field^="seq:"]') && block.querySelectorAll('.math').length === 1 ? block : null;
  };

  /** Shows equations linear (or built up), as one step to undo. */
  async function setLinear(list, linear) {
    if (!list.length) { ctx.notify('info', t('woeq.noEquations')); return false; }
    ctx.flushTyping?.();
    const looks = [];
    for (const el of list) {
      const was = el.dataset.ix;
      setMore(el, { eq: { linear } });
      looks.push(await equationLook(el, el.dataset.tex ?? ''));
      if (was === undefined) delete el.dataset.ix; else el.dataset.ix = was;
    }
    ctx.edit(linear ? 'equationLinear' : 'equationProfessional', () => {
      list.forEach((el, i) => { setMore(el, { eq: { linear } }); el.innerHTML = looks[i]; });
    });
    view()?.layout?.();
    ctx.renderRightPanel?.();
    return true;
  }

  /** Numbers the equation's paragraph (or takes its number away). */
  function toggleNumber() {
    const math = current();
    if (!math) { ctx.notify('info', t('woeq.noEquation')); return false; }
    ctx.flushTyping?.();
    ctx.edit('equationNumber', () => { numberIt(math); renumber(); return true; });
    view()?.layout?.();
    ctx.renderRightPanel?.();
    return true;
  }
  /** Numbers the paragraph of `math` (or takes its number away). */
  function numberIt(math) {
    const numbered = numberedBlock(math);
    if (numbered) {
      // Back to an equation on its own: the tabs, "(", the number and ")" go.
      const field = numbered.querySelector(':scope > .field[data-field^="seq:"]');
      for (const side of [field.previousSibling, field.nextSibling]) {
        if (side?.nodeType === 3) side.textContent = side.textContent.replace(field.previousSibling === side ? /\(\s*$/ : /^\s*\)/, '');
      }
      field.remove();
      for (const tab of numbered.querySelectorAll(':scope > .tab')) tab.remove();
      setTabsOf(numbered, []);
      if (numbered.id.startsWith('eq_')) numbered.removeAttribute('id');
      numbered.style.textAlign = 'center';
      return true;
    }
    let block = math.closest(BLOCK);
    if (!block || block.textContent.replace(/\u200b/g, '').trim() !== math.textContent.trim()) {
      // Text around it: the equation gets a paragraph of its own.
      const p = document.createElement('p');
      (block ?? math.parentElement).after(p);
      p.append(math);
      block = p;
    }
    for (const n of [...block.childNodes]) if (n !== math && (n.nodeType === 3 || n.nodeName === 'BR')) n.remove();
    const width = (view()?.textWidth?.(block) ?? 624) / PT;
    setTabsOf(block, [{ pos: Math.round(width / 2), kind: 'center', leader: '' }, { pos: Math.round(width), kind: 'right', leader: '' }]);
    block.style.textAlign = '';
    if (!block.id) block.id = `eq_${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
    math.insertAdjacentHTML('beforebegin', TAB);
    math.insertAdjacentHTML('afterend', `${TAB}(<span class="field" data-field="seq:${label()}">1</span>)`);
    return true;
  }
  /** (1), (2) … in the order of the document; the references to them follow. */
  function renumber() {
    const root = body();
    if (!root) return;
    const counts = new Map();
    for (const field of root.querySelectorAll('.field[data-field^="seq:"]')) {
      const name = field.dataset.field.split(':')[1];
      const n = (counts.get(name) ?? 0) + 1;
      counts.set(name, n);
      if (field.textContent !== String(n)) field.textContent = String(n);
    }
    for (const link of root.querySelectorAll('a[href^="#eq_"]')) {
      const number = root.querySelector(`[id="${CSS.escape(link.getAttribute('href').slice(1))}"] .field[data-field^="seq:"]`);
      if (number) link.textContent = `(${number.textContent})`;
    }
  }

  const onDoc = () => Boolean(body());
  const commands = {
    equationLinear: C('cmd.equationLinear', 'woeqToggleLinear', () => { const el = current(); return el ? setLinear([el], !isLinear(el)) : (ctx.notify('info', t('woeq.noEquation')), false); }, { enabled: () => Boolean(current()), checked: () => isLinear(current()) }),
    equationsLinear: C('cmd.equationsLinear', 'woeqAllLinear', () => setLinear(all(), true), { enabled: () => onDoc() && all().length > 0 }),
    equationsProfessional: C('cmd.equationsProfessional', 'woeqAllProfessional', () => setLinear(all(), false), { enabled: () => onDoc() && all().length > 0 }),
    equationNumber: C('cmd.equationNumber', 'woeqNumber', () => toggleNumber(), { enabled: () => Boolean(current()), checked: () => Boolean(numberedBlock(current())) }),
  };
  const item = (id) => ({ id, label: t(commands[id].label), icon: commands[id].icon, checked: commands[id].checked ? Boolean(commands[id].checked()) : undefined, run: () => ctx.run(id) });

  return {
    commands,
    menus: { equation: ['equationLinear', 'equationNumber', 'sep', 'equationsLinear', 'equationsProfessional'] },
    api: { equationRenumber: renumber },
    // Right-clicked on an equation: its own commands (Edit equation… is app.js's).
    contextItems: (target) => (target?.closest?.('.doc-body .math, .doc-notes .math') ? ['equationLinear', 'equationNumber', 'equationsLinear', 'equationsProfessional'].map(item) : []),
  };
}
