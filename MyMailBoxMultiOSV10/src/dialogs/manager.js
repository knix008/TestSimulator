// A dialog that keeps a list: the entries on the left (add, delete, move up and down), the chosen
// entry's form on the right. Every change is stored as it is made.
import { api } from '../core.js';
import { attempt, ctx } from '../context.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { openDialog, confirmDialog } from '../ui/dialog.js';
import { escapeHtml as e } from '../ui/dom.js';
import { formHtml, readForm, iconButton, emptyHtml } from '../ui/formkit.js';

/**
 * kind: the engine's list. fields(item, box) → rows for formHtml, or html(item) for an own form.
 * read(values, item) → the item to store. mount(form, item, save) for own controls. blank() → a new entry.
 */
export function managerDialog({ id, kind, title, width, height, glyph, name = (x) => x.name, mark = () => '', blank, fields, html, read = (v, item) => ({ ...item, ...v }), mount, filter = () => true, first, start = null, note = '', ordered = true, checked = null, extra = [] }) {
  let list = [];
  let current = null;
  return openDialog({
    id, title, icon: glyph, width, height, className: 'manager-dialog',
    body: `<div class="manager"><aside class="manager-side"><div class="manager-tools">${iconButton('add', 'plus', L('추가', 'Add'))}${iconButton('remove', 'trash', L('삭제', 'Delete'))}${ordered ? iconButton('up', 'chevronUp', L('위로', 'Move up')) + iconButton('down', 'chevronDown', L('아래로', 'Move down')) : ''}<span class="grow"></span>${extra.map((x) => iconButton(x.id, x.icon, x.label)).join('')}</div><div class="manager-list" role="listbox" tabindex="0"></div></aside><section class="manager-form"></section></div>${note ? `<p class="settings-note">${icon('info')}<span>${e(note)}</span></p>` : ''}`,
    buttons: [{ id: 'close', label: L('닫기', 'Close'), icon: 'check', primary: true }],
    onButton: async (b, box) => { await flush(box); return true; },
    onMount: (box) => {
      const side = box.querySelector('.manager-list');
      const form = box.querySelector('.manager-form');
      const drawList = () => {
        side.innerHTML = list.length ? list.map((x) => `<div class="manager-row ${x.id === current?.id ? 'on' : ''}" role="option" aria-selected="${x.id === current?.id}" data-id="${e(x.id)}">${checked ? `<input type="checkbox" data-check="${e(x.id)}" ${x[checked] !== false ? 'checked' : ''} aria-label="${L('사용', 'On')}"/>` : ''}${mark(x)}<span class="grow">${e(name(x) || L('(이름 없음)', '(no name)'))}</span></div>`).join('') : `<p class="muted manager-none">${L('아직 없습니다', 'Nothing here yet')}</p>`;
        box.querySelector('[data-act="remove"]').disabled = !current;
      };
      const drawForm = () => {
        form.innerHTML = !current ? emptyHtml(glyph, L('왼쪽의 + 로 추가하세요', 'Add one with + on the left')) : html ? html(current) : `<div class="form-rows">${formHtml(fields(current))}</div>`;
        if (current) mount?.(form, current, () => save(false));
      };
      const load = async (pick) => {
        list = (await api('items', { kind })).filter(filter);
        current = list.find((x) => x.id === pick) ?? list[0] ?? null;
        drawList(); drawForm();
      };
      let queue = Promise.resolve();
      const save = (redraw = true) => {
        if (!current) return queue;
        const item = read(readForm(form), current, form);
        Object.assign(current, item);
        drawList();
        const copy = structuredClone(current);
        queue = queue.then(attempt(() => api('putItem', { kind, item: copy })));
        if (redraw && html) drawForm();
        return queue;
      };
      box.flush = () => { if (timer) { clearTimeout(timer); timer = 0; save(false); } return queue; };
      let timer = 0;
      form.addEventListener('change', (event) => { if (event.target.closest('[data-own]')) return; clearTimeout(timer); timer = 0; save(false); });
      form.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { timer = 0; save(false); }, 500); });
      side.addEventListener('click', attempt(async (event) => {
        const check = event.target.closest('[data-check]');
        if (check) { const x = list.find((y) => y.id === check.dataset.check); x[checked] = check.checked; await api('putItem', { kind, item: x }); return; }
        const row = event.target.closest('[data-id]');
        if (!row) return;
        await box.flush();
        current = list.find((x) => x.id === row.dataset.id);
        drawList(); drawForm();
      }));
      side.addEventListener('keydown', (event) => {
        const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
        if (step) { event.preventDefault(); side.querySelector(`[data-id="${CSS.escape(list[list.indexOf(current) + step]?.id ?? '')}"]`)?.click(); }
      });
      const add = async (item) => { await box.flush(); const made = await api('putItem', { kind, item: { position: list.length, ...item } }); await load(made); form.querySelector('input,select')?.focus(); form.querySelector('input[type="text"],input:not([type])')?.select?.(); };
      box.querySelector('.manager-tools').addEventListener('click', attempt(async (event) => {
        const act = event.target.closest('[data-act]')?.dataset.act;
        if (act === 'add') { const item = await blank(); if (item) await add(item); }
        if (act === 'remove' && current) {
          if (await confirmDialog({ title: L('삭제', 'Delete'), message: L(`"${name(current)}"을(를) 삭제할까요?`, `Delete “${name(current)}”?`), yes: L('삭제', 'Delete'), danger: true, icon: 'trash' }) !== 'yes') return;
          const i = list.indexOf(current);
          await api('deleteItem', { id: current.id });
          await load(list[i + 1]?.id ?? list[i - 1]?.id);
        }
        if ((act === 'up' || act === 'down') && current) {
          const i = list.indexOf(current);
          const k = i + (act === 'up' ? -1 : 1);
          if (!list[k]) return;
          [list[i], list[k]] = [list[k], list[i]];
          for (const [position, x] of list.entries()) if (x.position !== position) { x.position = position; await api('putItem', { kind, item: x }); }
          drawList();
        }
        await extra.find((x) => x.id === act)?.run({ current, load, add });
      }));
      load(start).then(() => { if (first) add(first); }).catch((error) => ctx.fail(error));
    },
  }).then(() => null);
}
const flush = (box) => box.flush?.();
