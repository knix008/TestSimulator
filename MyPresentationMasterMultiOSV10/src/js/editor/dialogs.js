// Dialogs: .dialog-overlay elements built on demand. On the desktop dialogWindow.js lifts
// each one into an OS window of its own (MyImageViewer style); in the browser it stays a
// popup over the page. Message popups are 420 px (dlg-s), forms 480 px (dlg-m).
import { icon } from './uiIcons.js';
import { t } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';

let _n = 0;
const stack = [];

/**
 * openDialog({ id, title, icon, size, body, buttons, onClose, className, bodyClass, closeValue })
 *  buttons: [{ label, icon, primary, danger, left, value, action(ctx) → false keeps it open }]
 * returns ctx { el, box, body, footer, close(value), result: Promise }
 */
export function openDialog(opts) {
  const id = `${opts.id || `dlg${++_n}`}-overlay`;
  document.getElementById(id)?.remove();
  const ov = document.createElement('div');
  ov.className = 'dialog-overlay';
  ov.id = id;
  const box = document.createElement('div');
  box.className = `dialog-box dlg-${opts.size || 'm'} ${opts.className || ''}`;
  box.setAttribute('role', 'dialog');
  const head = document.createElement('div');
  head.className = 'dialog-header';
  head.innerHTML = `<span class="dialog-title"><span class="dialog-title-icon">${icon(opts.icon || 'info')}</span><span class="dlg-title-text">${escapeHtml(opts.title || '')}</span></span>`
    + `<button type="button" class="dialog-close-btn" title="${escapeHtml(t('btn.close'))}">${icon('close')}</button>`;
  const body = document.createElement('div');
  body.className = `dialog-body ${opts.bodyClass || ''}`;
  if (typeof opts.body === 'string') body.innerHTML = opts.body;
  else if (opts.body) body.appendChild(opts.body);
  box.append(head, body);
  let footer = null;
  if (opts.buttons && opts.buttons.length) {
    footer = document.createElement('div');
    footer.className = 'dialog-footer';
    const left = opts.buttons.filter((b) => b.left), right = opts.buttons.filter((b) => !b.left);
    for (const b of left) footer.appendChild(mkButton(b));
    if (left.length) { const sp = document.createElement('span'); sp.className = 'spacer'; footer.appendChild(sp); }
    for (const b of right) footer.appendChild(mkButton(b));
    box.appendChild(footer);
  }
  ov.appendChild(box);
  let resolve;
  const result = new Promise((r) => { resolve = r; });
  let closed = false;
  const ctx = {
    el: ov, box, body, footer, result,
    close(value) {
      if (closed) return;
      closed = true;
      ov.classList.remove('visible');
      const i = stack.indexOf(ctx);
      if (i >= 0) stack.splice(i, 1);
      setTimeout(() => ov.remove(), 50);
      try { opts.onClose?.(value); } catch (e) { console.error(e); }
      resolve(value);
    },
    setTitle(s) { const el = ov.querySelector('.dlg-title-text'); if (el) el.textContent = s; },
    q: (sel) => ov.querySelector(sel),
    qa: (sel) => [...ov.querySelectorAll(sel)],
  };
  function mkButton(b) {
    const btn = document.createElement('button');
    btn.type = 'button';
    if (b.primary) btn.classList.add('primary');
    if (b.danger) btn.classList.add('danger');
    if (b.id) btn.id = b.id;
    btn.innerHTML = `<span class="btn-ico">${icon(b.icon || (b.primary ? 'check' : 'close'))}</span><span>${escapeHtml(b.label)}</span>`;
    btn.addEventListener('click', async () => {
      if (b.action) {
        const r = await b.action(ctx, btn);
        if (r === false) return;
        ctx.close(r === undefined ? b.value : r);
      } else ctx.close(b.value);
    });
    return btn;
  }
  head.querySelector('.dialog-close-btn').addEventListener('click', () => ctx.close(opts.closeValue ?? null));
  ctx.onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); ctx.close(opts.closeValue ?? null); }
    if (e.key === 'Enter' && !e.shiftKey && opts.enterSubmits !== false && !(e.target instanceof HTMLTextAreaElement) && !e.target.isContentEditable) {
      const primary = footer?.querySelector('button.primary');
      if (primary) { e.preventDefault(); primary.click(); }
    }
  };
  ov.addEventListener('keydown', ctx.onKey);
  stack.push(ctx);
  (document.getElementById('dialog-root') || document.body).appendChild(ov);
  // shown on the next frame: the dialog window module sees a fully built dialog
  requestAnimationFrame(() => {
    ov.classList.add('visible');
    setTimeout(() => {
      const f = opts.focus ? ov.querySelector(opts.focus) : ov.querySelector('input:not([type=checkbox]):not([type=radio]), textarea, select, .dialog-footer button.primary');
      try { f?.focus(); f?.select?.(); } catch { /* */ }
    }, 60);
  });
  return ctx;
}

/** Esc pressed in the main page closes the topmost dialog (dialog windows forward Esc here). */
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !stack.length) return;
  const top = stack[stack.length - 1];
  if (top.el.ownerDocument === document && !top.el.contains(e.target) && e.target !== document.body) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  top.onKey({ key: 'Escape', preventDefault() {} });
}, true);
export const dialogOpen = () => stack.length > 0;

export function alertBox(msg, { title, kind = 'info', detail = '' } = {}) {
  const body = `<div class="dlg-msg-row"><span class="dlg-msg-icon">${icon(kind === 'error' ? 'error' : kind === 'warn' ? 'warning' : 'info')}</span><div><div class="dlg-msg">${escapeHtml(msg)}</div>${detail ? `<div class="dlg-hint" style="margin-top:6px">${escapeHtml(detail)}</div>` : ''}</div></div>`;
  return openDialog({ title: title || t(kind === 'error' ? 'dlg.errorTitle' : 'dlg.infoTitle'), icon: kind === 'error' ? 'error' : kind === 'warn' ? 'warning' : 'info', size: 's', body, buttons: [{ label: t('btn.ok'), primary: true, value: true }] }).result;
}

/** buttons default: Cancel / OK. Resolves to the clicked button's value (null when closed). */
export function confirmBox(msg, { title, kind = 'warn', buttons, detail = '' } = {}) {
  const body = `<div class="dlg-msg-row"><span class="dlg-msg-icon">${icon(kind === 'error' ? 'error' : kind === 'info' ? 'info' : 'warning')}</span><div><div class="dlg-msg">${escapeHtml(msg)}</div>${detail ? `<div class="dlg-hint" style="margin-top:6px">${escapeHtml(detail)}</div>` : ''}</div></div>`;
  return openDialog({ title: title || t('dlg.confirmTitle'), icon: 'warning', size: 's', body, buttons: buttons || [{ label: t('btn.cancel'), value: false }, { label: t('btn.ok'), primary: true, value: true }], closeValue: null }).result;
}

export function promptBox(label, value = '', { title, multiline = false, icon: ic = 'pen', hint = '' } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'dlg-form';
  wrap.innerHTML = `<div class="dlg-row${multiline ? ' top' : ''}"><label class="dlg-label">${escapeHtml(label)}</label><div class="dlg-ctl">${multiline ? '<textarea class="dlg-text"></textarea>' : '<input type="text">'}</div></div>${hint ? `<div class="dlg-hint">${escapeHtml(hint)}</div>` : ''}`;
  const inp = wrap.querySelector('input, textarea');
  inp.value = value;
  return openDialog({ title: title || label, icon: ic, size: 'm', body: wrap, buttons: [{ label: t('btn.cancel'), value: null }, { label: t('btn.ok'), primary: true, action: () => inp.value }] }).result;
}

/** Progress popup: { set(fraction 0..1 | null, message), close(), signal (abort on Stop) } */
export function progressBox(title, { cancellable = true } = {}) {
  const ctl = new AbortController();
  const body = document.createElement('div');
  body.innerHTML = `<div class="dlg-msg pg-msg" style="margin-bottom:8px">…</div><div class="progress-track"><div class="progress-fill"></div></div><div class="dlg-hint pg-pct" style="margin-top:6px;text-align:right">0%</div>`;
  const ctx = openDialog({ id: 'progress', title, icon: 'refresh', size: 's', body, buttons: cancellable ? [{ label: t('btn.stop'), icon: 'stop', action: () => { ctl.abort(); } }] : [] });
  let indet = null;
  return {
    signal: ctl.signal,
    set(frac, msg) {
      const fill = body.querySelector('.progress-fill');
      if (msg != null) body.querySelector('.pg-msg').textContent = msg;
      if (frac == null) {
        if (!indet) { let x = 0; indet = setInterval(() => { x = (x + 7) % 100; fill.style.width = `${30}%`; fill.style.marginLeft = `${x * 0.7}%`; }, 80); }
        body.querySelector('.pg-pct').textContent = '';
      } else {
        if (indet) { clearInterval(indet); indet = null; fill.style.marginLeft = '0'; }
        fill.style.width = `${Math.round(frac * 100)}%`;
        body.querySelector('.pg-pct').textContent = `${Math.round(frac * 100)}%`;
      }
    },
    close() { if (indet) clearInterval(indet); ctx.close(); },
  };
}

export function toast(msg, { kind = 'info', ms = 2600 } = {}) {
  const host = document.getElementById('toast-host');
  if (!host) return;
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.innerHTML = `${icon(kind === 'error' ? 'error' : kind === 'ok' ? 'check' : 'info')}<span>${escapeHtml(msg)}</span>`;
  host.appendChild(el);
  setTimeout(() => el.remove(), ms);
}

/** Popover in the anchor's own document (works inside dialog windows). */
export function popover(anchor, content, { onClose } = {}) {
  const doc = anchor.ownerDocument;
  doc.querySelectorAll('.msm-popover').forEach((p) => p._close?.());
  const pop = doc.createElement('div');
  pop.className = 'msm-popover ctx-menu-like';
  pop.style.cssText = 'position:fixed;z-index:60010;background:var(--context-bg);border:1px solid var(--context-border);border-radius:6px;box-shadow:0 8px 24px var(--shadow);';
  pop.appendChild(content);
  doc.body.appendChild(pop);
  const r = anchor.getBoundingClientRect();
  const view = doc.defaultView;
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  let x = r.left, y = r.bottom + 3;
  if (x + pw > view.innerWidth - 4) x = Math.max(4, view.innerWidth - pw - 4);
  if (y + ph > view.innerHeight - 4) y = Math.max(4, r.top - ph - 3);
  pop.style.left = `${x}px`; pop.style.top = `${y}px`;
  const away = (e) => { if (!pop.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) close(); };
  const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  function close() { pop.remove(); doc.removeEventListener('mousedown', away, true); doc.removeEventListener('keydown', key, true); onClose?.(); }
  pop._close = close;
  setTimeout(() => { doc.addEventListener('mousedown', away, true); doc.addEventListener('keydown', key, true); }, 0);
  return { el: pop, close };
}
