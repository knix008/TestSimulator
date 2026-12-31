// Dialogs drawn like MyUMLMaker's popup windows (.popup, .popup-head, .popup-body, .popup-foot).
// On the desktop every dialog is a window of its own (ui/winbridge.js, dialogwindow.js): the
// question helpers below open one and wait for its answer. In the browser they are layers over the
// page. The head moves the dialog (the window); Esc and × cancel; Enter presses the default button.
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { runInWindow, useWindows } from './winbridge.js';

const open = new Set();
export const GRIP = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="20" cy="20" r="2"/><circle cx="14" cy="20" r="2"/><circle cx="20" cy="14" r="2"/><circle cx="8" cy="20" r="2"/><circle cx="14" cy="14" r="2"/><circle cx="20" cy="8" r="2"/></svg>';
/** The next dialog of the page can be made larger and smaller (windows.js). */
let sized = false;
export function resizableNext(on) { sized = Boolean(on); }
/** Whether a dialog that blocks the page is open (a modeless one, such as the equation editor, does not). */
export const dialogOpen = () => [...open].some((overlay) => !overlay.classList.contains('modeless'));

/**
 * Set by dialogwindow.js: the next dialog fills this window (its head moves the window) and
 * ready(box) gives the window the dialog's size and shows it.
 */
let windowMode = null;
export function drawInWindow(mode) { windowMode = mode; }

/**
 * openDialog({ id, title, icon, body (html), width, buttons: [{ id, label, icon, primary, danger }], onMount(el, close), onButton(id, el) → false keeps it open })
 * Resolves with the id of the button that closed it ('cancel' for Esc / ×).
 * modeless: the page stays usable while it is open (no dim layer; its keys only work inside it).
 */
export function openDialog({ id = 'dialog', title: rawTitle, icon: glyph = 'info', body = '', width = 520, height, buttons = [], onMount, onButton, className = '', modeless = false }) {
  // Menu labels end in … ("Settings…"); the dialog's own title does not.
  const title = String(rawTitle ?? '').replace(/…$/, '');
  return new Promise((resolve) => {
    const mode = windowMode;
    windowMode = null;
    const grip = mode ? mode.resize : sized; sized = false;
    const overlay = document.createElement('div');
    overlay.className = `dialog-overlay ${mode ? 'in-window' : ''} ${modeless ? 'modeless' : ''}`;
    overlay.innerHTML = `<section class="popup ${height ? '' : 'fit'} dialog ${className}" data-dialog="${escapeHtml(id)}" role="dialog" aria-modal="${!modeless}" aria-label="${escapeHtml(title)}" style="width:min(${width}px, calc(100vw - 24px));${height ? `height:min(${height}px, calc(100vh - 24px));` : ''}">
      <header class="popup-head" data-dialog-drag><h2>${icon(glyph)}<span>${escapeHtml(title)}</span></h2>
        <button type="button" class="window-button dialog-close" data-dialog-button="cancel" title="${escapeHtml(t('action.close'))}" aria-label="${escapeHtml(t('action.close'))}">${icon('winClose')}</button></header>
      <div class="popup-body">${body}</div>
      ${buttons.length ? `<footer class="popup-foot"><span class="grow"></span>${buttons.map((b) => `<button type="button" class="button ${b.primary ? 'primary' : ''} ${b.danger ? 'danger' : ''}" data-dialog-button="${escapeHtml(b.id)}" title="${escapeHtml(b.tip ?? b.label)}">${b.icon ? icon(b.icon) : ''}<span>${escapeHtml(b.label)}</span></button>`).join('')}</footer>` : ''}
      ${grip ? `<div class="resize-grip dialog-grip" data-dialog-grip title="${escapeHtml(t('tip.resize'))}">${GRIP}</div>` : ''}
    </section>`;
    document.body.appendChild(overlay);
    const box = overlay.querySelector('.popup');
    const previous = document.activeElement;
    // The caret (or the selected text) of a document: the browser forgets it when a field takes the focus.
    const selection = getSelection();
    const range = previous?.isContentEditable && selection.rangeCount && previous.contains(selection.anchorNode) ? selection.getRangeAt(0).cloneRange() : null;
    open.add(overlay);

    const close = (result) => {
      if (!overlay.isConnected) return;
      overlay.remove();
      open.delete(overlay);
      document.removeEventListener('keydown', onKey, true);
      if (previous?.isConnected) previous.focus?.({ preventScroll: true });
      if (range && previous.isConnected && previous.contains(range.startContainer)) { const s = getSelection(); s.removeAllRanges(); s.addRange(range); }
      resolve(result);
    };
    const press = async (buttonId) => {
      if (onButton && buttonId !== 'cancel' && (await onButton(buttonId, box, close)) === false) return;
      close(buttonId);
    };
    const onKey = (event) => {
      if (modeless ? !box.contains(event.target) : [...open].pop() !== overlay) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close('cancel'); }
      if (event.key === 'Enter' && !event.isComposing && !(event.target instanceof HTMLTextAreaElement) && !event.target.closest?.('.cm-editor')) {
        const primary = buttons.find((b) => b.primary);
        if (primary && !(event.target instanceof HTMLButtonElement)) { event.preventDefault(); press(primary.id); }
      }
    };
    document.addEventListener('keydown', onKey, true);
    overlay.addEventListener('click', (event) => {
      const button = event.target.closest('[data-dialog-button]');
      if (button && box.contains(button)) press(button.dataset.dialogButton);
    });

    // The head moves the dialog (in a window of its own: the window).
    box.querySelector('[data-dialog-drag]').addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || event.target.closest('button')) return;
      if (mode) { mode.drag(); return; }
      const rect = box.getBoundingClientRect();
      const dx = event.clientX - rect.left;
      const dy = event.clientY - rect.top;
      const move = (e) => {
        box.style.position = 'fixed';
        box.style.margin = '0';
        box.style.left = `${Math.max(0, Math.min(window.innerWidth - 60, e.clientX - dx))}px`;
        box.style.top = `${Math.max(0, Math.min(window.innerHeight - 40, e.clientY - dy))}px`;
      };
      const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });

    // The dots in the corner change its size, never below the size it was made for (or the page's).
    box.querySelector('[data-dialog-grip]')?.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return; event.preventDefault(); if (mode) { mode.resize(); return; }
      const r = box.getBoundingClientRect(); const least = [Math.min(width, r.width) * 0.8, Math.min(height ?? 200, r.height) * 0.8]; const dx = r.right - event.clientX; const dy = r.bottom - event.clientY;
      Object.assign(box.style, { position: 'fixed', margin: '0', left: `${r.left}px`, top: `${r.top}px`, maxHeight: 'none' });
      const move = (e) => { box.style.width = `${Math.max(least[0], Math.min(innerWidth - r.left - 8, e.clientX + dx - r.left))}px`; box.style.height = `${Math.max(least[1], Math.min(innerHeight - r.top - 8, e.clientY + dy - r.top))}px`; };
      const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); }; addEventListener('pointermove', move); addEventListener('pointerup', up);
    });
    onMount?.(box, close);
    const first = box.querySelector('[autofocus]') ?? box.querySelector('.popup-body input, .popup-body select, .popup-body textarea') ?? box.querySelector('.button.primary');
    requestAnimationFrame(() => {
      mode?.ready(box, { width, height });
      first?.focus();
      if (first?.select && first.type !== 'checkbox') first.select();
    });
  });
}

export async function renderConfirm({ title, message, detail = '', icon: glyph = 'question', yes = t('action.ok'), no = t('action.cancel'), extra = null, danger = false }) {
  const buttons = [
    ...(extra ? [{ id: 'extra', label: extra.label, icon: extra.icon, danger: extra.danger }] : []),
    { id: 'no', label: no, icon: 'close' },
    { id: 'yes', label: yes, icon: danger ? 'trash' : 'check', primary: true, danger },
  ];
  return openDialog({
    id: 'confirm', title, icon: glyph, width: 470, buttons,
    body: `<div class="confirm-message">${icon(glyph, `icon big ${danger ? 'danger-text' : ''}`)}<div><p><b>${escapeHtml(message)}</b></p>${detail ? `<p class="muted">${escapeHtml(detail)}</p>` : ''}</div></div>`,
  });
}

export async function renderAlert({ title, message, detail = '', icon: glyph = 'info', error = false }) {
  await openDialog({
    id: error ? 'error' : 'alert', title, icon: error ? 'error' : glyph, width: 470, className: error ? 'popup-error' : '',
    buttons: [{ id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
    body: `<div class="confirm-message">${icon(error ? 'error' : glyph, `icon big ${error ? 'danger-text' : ''}`)}<div><p><b>${escapeHtml(message)}</b></p>${detail ? `<p class="muted dialog-detail">${escapeHtml(detail)}</p>` : ''}</div></div>`,
  });
}

/**
 * fields: [{ id, label, icon, type ('text'|'number'|'select'|'checkbox'|'textarea'|'password'|'info'), value, options: [[value, label]], min, max, rows }] → values or null.
 * A { type: 'tab', id, label, icon } puts the fields after it on a tab of its own (tab: the one shown first).
 * An 'info' row shows its value as text (a report line); a 'textarea' takes several lines.
 */
export async function renderForm({ title, icon: glyph = 'edit', fields, ok = t('action.ok'), width = 480, note = '', labelWidth = 150, maxHeight = 0, columns = 1, presets = null, tab = '' }) {
  let values = null;
  // Fields after a 'tab' stand on that tab; all the tabs are as high as the highest.
  const tabs = fields.filter((f) => f.type === 'tab');
  const first = tabs.some((f) => f.id === tab) ? tab : tabs[0]?.id;
  const field = (f) => {
    // A heading over the rows that follow it; a colour that can be left out (its switch off: '').
    if (f.type === 'head') return `<h3 class="form-head">${icon(f.icon ?? 'edit')}<span>${escapeHtml(f.label)}</span></h3>`;
    const control = f.type === 'color'
      ? `<label class="switch-wrap"><input type="checkbox" data-field-use="${f.id}" aria-label="${escapeHtml(f.label)}" ${f.value ? 'checked' : ''}/><span class="switch"></span></label><input type="color" data-field="${f.id}" aria-label="${escapeHtml(f.label)}" value="${escapeHtml(f.value || f.usual || '#000000')}"/>`
      : f.type === 'select'
      ? `<select data-field="${f.id}">${f.options.map(([value, label]) => `<option value="${escapeHtml(value)}" ${String(value) === String(f.value) ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select>`
      : f.type === 'checkbox'
        ? `<label class="switch-wrap"><input type="checkbox" data-field="${f.id}" ${f.value ? 'checked' : ''}/><span class="switch"></span></label>`
        : f.type === 'textarea'
          ? `<textarea data-field="${f.id}" rows="${f.rows ?? 6}" spellcheck="false" placeholder="${escapeHtml(f.placeholder ?? '')}" ${f.autofocus ? 'autofocus' : ''}>${escapeHtml(f.value ?? '')}</textarea>`
        : f.type === 'info'
          ? `<span class="form-info" data-field="${f.id}">${escapeHtml(f.value ?? '')}</span>`
        : `<input data-field="${f.id}" type="${f.type ?? 'text'}" value="${escapeHtml(f.value ?? '')}" ${f.min !== undefined ? `min="${f.min}"` : ''} ${f.max !== undefined ? `max="${f.max}"` : ''} ${f.step !== undefined ? `step="${f.step}"` : (f.type === 'number' ? 'step="any"' : '')} ${f.unit ? `data-unit="${escapeHtml(f.unit)}"` : ''} placeholder="${escapeHtml(f.placeholder ?? '')}" ${f.autofocus ? 'autofocus' : ''}/>`;
    return `<div class="row"><span class="row-label">${icon(f.icon ?? 'edit')}<span>${escapeHtml(f.label)}</span></span><span class="row-control">${control}</span></div>`;
  };
  const rows = (list) => `<div class="form-rows${maxHeight ? ' form-scroll' : ''}${columns > 1 ? ' form-columns' : ''}" style="--label-col: ${labelWidth}px${maxHeight ? `; max-height: ${maxHeight}px` : ''}${columns > 1 ? `; --form-columns: ${columns}` : ''}">${list.map(field).join('')}</div>`;
  const pane = (f, i) => { const from = fields.indexOf(f) + 1; return `<div class="form-pane ${f.id === first ? 'active' : ''}" role="tabpanel" data-form-pane="${f.id}" aria-label="${escapeHtml(f.label)}">${rows(fields.slice(from, tabs[i + 1] ? fields.indexOf(tabs[i + 1]) : undefined))}</div>`; };
  const strip = () => `<div class="form-tabs" role="tablist">${tabs.map((f) => `<button type="button" role="tab" class="form-tab ${f.id === first ? 'active' : ''}" data-form-tab="${f.id}" aria-selected="${f.id === first}" title="${escapeHtml(f.label)}">${icon(f.icon ?? 'edit')}<span>${escapeHtml(f.label)}</span></button>`).join('')}</div><div class="form-panes">${tabs.map(pane).join('')}</div>`;
  const result = await openDialog({
    id: 'form', title, icon: glyph, width,
    body: `${tabs.length ? strip() : rows(fields)}${note ? `<p class="muted form-note">${escapeHtml(note)}</p>` : ''}`,
    buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: ok, icon: 'check', primary: true }],
    onMount: (box) => {
      for (const button of box.querySelectorAll('[data-form-tab]')) {
        const show = () => { for (const b of box.querySelectorAll('[data-form-tab]')) { b.classList.toggle('active', b === button); b.setAttribute('aria-selected', String(b === button)); } for (const p of box.querySelectorAll('[data-form-pane]')) p.classList.toggle('active', p.dataset.formPane === button.dataset.formTab); };
        button.addEventListener('click', show);
        button.addEventListener('keydown', (event) => { const next = { ArrowRight: button.nextElementSibling, ArrowLeft: button.previousElementSibling }[event.key]; if (next) { event.preventDefault(); next.focus(); next.click(); } });
      }
      // A colour chosen is a colour used.
      for (const el of box.querySelectorAll('input[type="color"][data-field]')) el.addEventListener('input', () => { const use = box.querySelector(`[data-field-use="${el.dataset.field}"]`); if (use) use.checked = true; });
      // presets: { field: { value: { other field: its value } } } — one choice fills in others.
      for (const [id, sets] of Object.entries(presets ?? {})) {
        const el = box.querySelector(`[data-field="${id}"]`);
        el?.addEventListener('change', () => {
          for (const [name, value] of Object.entries(sets[el.value] ?? {})) {
            const other = box.querySelector(`[data-field="${name}"]`);
            if (!other) continue;
            if (other.type === 'checkbox') other.checked = Boolean(value); else other.value = String(value);
            other.dispatchEvent(new Event('change', { bubbles: true }));
          }
        });
      }
    },
    onButton: (id, box) => {
      if (id !== 'ok') return true;
      values = {};
      for (const f of fields) {
        if (f.type === 'info' || f.type === 'head' || f.type === 'tab') continue;
        const el = box.querySelector(`[data-field="${f.id}"]`);
        if (f.type === 'color') { values[f.id] = box.querySelector(`[data-field-use="${f.id}"]`).checked ? el.value : ''; continue; }
        values[f.id] = f.type === 'checkbox' ? el.checked : f.type === 'number' ? Number(el.value) : el.value;
      }
      return true;
    },
  });
  return result === 'ok' ? values : null;
}

// ───────────────────────── the questions the app asks: a window of their own on the desktop

/** "Save the changes?" and the like → 'yes' | 'no' | 'extra' | 'cancel'. */
export function confirmDialog(params) {
  return useWindows() ? runInWindow('confirm', params, { title: params.title, width: 470, height: 200 }) : renderConfirm(params);
}

export function alertDialog(params) {
  return useWindows() ? runInWindow('alert', params, { title: params.title, width: 470, height: 200 }) : renderAlert(params);
}

/** A small form (link, table size, go to line …) → its values, or null when cancelled. */
export function formDialog(params) {
  return useWindows() ? runInWindow('form', params, { title: params.title, width: params.width ?? 480, height: 240 }) : renderForm(params);
}
