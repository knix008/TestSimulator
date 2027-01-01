// The document tabs: dragged to another place, closed by groups, shown in their folder, opened in a
// window of their own.
import { H, desktop, invoke } from '../extras/host.js';
import { t } from '../i18n.js';

/** Moves a document's tab before another one (null: to the end). */
export function moveTab(id, before) {
  const docs = H.state.docs;
  const from = docs.findIndex((d) => d.id === id);
  if (from < 0 || id === before) return;
  const [doc] = docs.splice(from, 1);
  const to = before === null ? docs.length : docs.findIndex((d) => d.id === before);
  docs.splice(to < 0 ? docs.length : to, 0, doc);
  H.renderTabs();
}

let dragged = false;
/** Whether the click that just came ended a drag (it does not choose the tab). */
export function wasDragged() { const d = dragged; dragged = false; return d; }

export function watch() {
  H.root.addEventListener('pointerdown', (event) => {
    const tab = event.target.closest('#tabs [data-tab]');
    if (!tab || event.button !== 0 || event.target.closest('[data-tab-close]')) return;
    const id = Number(tab.dataset.tab);
    const startX = event.clientX;
    const startY = event.clientY;
    let on = false;
    let before;
    dragged = false;
    const strip = () => H.root.querySelector('#tabs .tab-strip');
    const move = (e) => {
      if (!on && Math.hypot(e.clientX - startX, e.clientY - startY) < 6) return;
      on = true;
      const others = [...strip().querySelectorAll('[data-tab]')];
      before = null;
      for (const el of others) {
        el.classList.toggle('dragging', Number(el.dataset.tab) === id);
        el.classList.remove('drop-before', 'drop-after');
      }
      for (const el of others) { const r = el.getBoundingClientRect(); if (e.clientX < r.left + r.width / 2) { before = Number(el.dataset.tab); el.classList.add('drop-before'); break; } }
      if (before === null) others.at(-1)?.classList.add('drop-after');
    };
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
      if (!on) return;
      dragged = true;
      setTimeout(() => { dragged = false; }, 0);
      const next = H.state.docs[H.state.docs.findIndex((d) => d.id === id) + 1]?.id ?? null;
      if (before !== id && before !== next) moveTab(id, before); else H.renderTabs();
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  });
}

export async function closeSome(docs) {
  for (const doc of docs) if (H.state.docs.includes(doc) && !(await H.closeDocument(doc))) return false;
  return true;
}
export const closeOthers = (doc = H.activeDoc()) => closeSome(H.state.docs.filter((d) => d !== doc));
export const closeRight = (doc = H.activeDoc()) => closeSome(H.state.docs.slice(H.state.docs.indexOf(doc) + 1));

export const onDisk = (doc = H.activeDoc()) => Boolean(desktop && doc?.path && !doc.web);
export const reveal = (doc = H.activeDoc()) => invoke('share_reveal', { path: doc.path });
export async function copyPath(doc = H.activeDoc()) { await H.copyText(doc.path); H.notify('success', t('tabs.pathCopied')); }

/** Another window of the program: empty, or with a document that has a file (its tab goes there). */
export async function newWindow(doc = null) {
  if (!desktop) { const win = globalThis.open(location.pathname, '_blank'); return Boolean(win); }
  if (doc) {
    if (H.isDirty(doc) && !(await H.saveDocument(doc))) return false;
    const { path } = doc;
    if (!(await H.closeDocument(doc))) return false;
    return invoke('new_window', { path });
  }
  return invoke('new_window', { path: null });
}

/** What a tab's right-click menu has after Save and Print. */
export function items(doc) {
  const at = H.state.docs.indexOf(doc);
  const item = (id, run, disabled = false) => ({ label: t(`cmd.app.${id}`), icon: H.commands[`app.${id}`].icon, disabled, run: () => Promise.resolve(run()).catch(H.showError) });
  return [
    item('closeOthers', () => closeOthers(doc), H.state.docs.length < 2),
    item('closeRight', () => closeRight(doc), at === H.state.docs.length - 1),
    ...(desktop ? ['sep', item('reveal', () => reveal(doc), !onDisk(doc)), item('copyPath', () => copyPath(doc), !onDisk(doc)), item('tabToWindow', () => newWindow(doc), !onDisk(doc))] : []),
  ];
}
