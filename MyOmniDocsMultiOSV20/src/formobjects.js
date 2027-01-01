// Form objects in the word processor: push buttons (that run a macro of the document or a command of the
// program), check boxes, radio buttons in groups, combo boxes, list boxes and edit boxes. Each is a drawn
// shape whose data-ix holds `obj.form` (crates/docscore/src/drawx.rs FormX), the same the HWP readers
// make of the form objects of HWP and HWPX files and the writers write back; a click works it on the page.
//
// Also the older form fields of DOCX files (a text field, a check box and a drop-down with their form
// data): content controls (editor/controls.js) marked `legacy`, written back as such fields.
import * as fmt from './editor/format.js';
import { objectX, setObjectX, moreOf } from './editor/picturelook.js';
import { paintShape, paintShapes } from './editor/shapes.js';
import { setText, linesOf } from './editor/drawnlook.js';
import { ctlOf, ctlData, setCtl, makeControl } from './editor/controls.js';
import { formDialog } from './ui/dialog.js';
import { showMenu } from './ui/menu.js';
import { escapeHtml } from './ui/dom.js';
import { t } from './i18n.js';

export const FORM_KINDS = ['button', 'check', 'radio', 'combo', 'list', 'edit'];
const SIZES = { button: [72, 22], check: [90, 16], radio: [90, 16], combo: [110, 18], list: [110, 56], edit: [110, 18] };
const TEXT_TYPES = ['', 'number', 'date', 'currentDate', 'currentTime', 'calculated'];
const isPlain = (v) => v && typeof v === 'object' && !(v instanceof Element) && !(v instanceof Event);

/** The words a form object shows (crates/docscore/src/import/hwp_form.rs words). */
export function formWords(f) {
  switch (f.kind) {
    case 'check': return `${f.on ? '☑' : '☐'} ${f.label ?? ''}`.trim();
    case 'radio': return `${f.on ? '◉' : '○'} ${f.label ?? ''}`.trim();
    case 'combo': return `${f.text ?? ''} ▾`.trim();
    case 'list': { const chosen = String(f.text ?? '').split('\n'); return (f.items ?? []).map((i) => `${chosen.includes(i) ? '▸' : '▹'} ${i}`).join('\n'); }
    case 'edit': return String(f.text ?? '').trim();
    default: return String(f.label ?? '').trim();
  }
}

/** The form a shape holds, or null. */
export const formOf = (el) => (el?.matches?.('.shape.drawn, .shape') ? objectX(el).obj?.form ?? null : null);
export const isFormObject = (el) => Boolean(formOf(el));
/** The radio group a form object is in ('' : none named). */
export const groupOf = (f) => f?.more?.ButtonSet?.RadioGroupName ?? '';
/** What a push button does: a macro's name or a command of the program. */
export const actionOf = (f) => f?.more?.CommonSet?.Command ?? '';

/** A copy of a form without what is empty. */
function tidyForm(f) {
  const out = {};
  for (const [k, v] of Object.entries(f)) {
    if (v === undefined || v === null || v === '' || v === false || (Array.isArray(v) && !v.length)) continue;
    if (k === 'more') {
      const sets = {};
      for (const [set, props] of Object.entries(v ?? {})) {
        const kept = Object.fromEntries(Object.entries(props ?? {}).filter(([, p]) => p !== undefined && p !== null && p !== ''));
        if (Object.keys(kept).length) sets[set] = kept;
      }
      if (Object.keys(sets).length) out.more = sets;
      continue;
    }
    out[k] = v;
  }
  out.kind ??= 'edit';
  return out;
}

/** Shows the form's words and colours in its shape. */
function showForm(el, f) {
  setText(el, formWords(f));
  const size = Math.max(6, Math.min(10, (Number(el.dataset.h) || 16) * 0.62));
  for (const p of linesOf(el)?.querySelectorAll('p') ?? []) {
    p.style.textAlign = f.kind === 'button' ? 'center' : '';
    p.style.color = f.ink && f.ink !== '#000000' ? f.ink : '';
    p.style.fontSize = `${Math.round(size * 100) / 100}pt`;
    p.style.margin = '0';
    p.style.lineHeight = '1';
  }
  const fill = f.paper || (f.kind === 'button' ? '#e6e6e6' : '');
  if (el.dataset.fill !== fill) { el.dataset.fill = fill; paintShape(el); }
  el.title = f.kind === 'button' && actionOf(f) ? `${f.label ?? ''} — ${actionOf(f)}` : f.name ?? '';
}

/** Gives a form object another form (its words follow). */
export function setForm(el, patch) {
  const next = tidyForm({ ...formOf(el), ...patch });
  setObjectX(el, { obj: { ...moreOf(el), form: next } });
  showForm(el, next);
  return next;
}

/** The markup of a new form object of `kind`. */
function formHtml(form, [w, h]) {
  const boxed = !['check', 'radio'].includes(form.kind);
  const x = { obj: { pad: [0, 2, 0, 2], valign: form.kind === 'list' ? 'top' : 'middle', geo: { kind: 'rect' }, form } };
  const fill = form.paper || (form.kind === 'button' ? '#e6e6e6' : '');
  return `<span class="shape" data-shape="textbox" data-w="${w}" data-h="${h}" data-fill="${fill}" data-stroke="${boxed ? '#808080' : ''}" data-sw="${boxed ? 0.5 : 0}" data-float="" data-ix="${escapeHtml(JSON.stringify(x))}" data-new-form="1" style="display:inline-block;width:${w}pt;height:${h}pt">${escapeHtml(formWords(form).split('\n')[0])}</span>`;
}

const itemsOf = (text) => [...new Set(String(text ?? '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean))].slice(0, 200);

export function formObjects(ctx) {
  const { C } = ctx;
  const view = () => ctx.view();
  const has = () => Boolean(view());
  const selected = () => { const el = ctx.selectedObject?.() ?? view()?.object; return isFormObject(el) ? el : null; };
  const ask = (params) => ctx.keeping(() => formDialog(params));
  const given = (arg) => (isPlain(arg) ? arg : null);

  /** Names no form object of the document has: Button1, Button2 … */
  function freshName(kind) {
    const used = new Set([...(view()?.body.querySelectorAll('.shape[data-ix*=\'"form"\']') ?? [])].map((el) => formOf(el)?.name));
    const base = { button: 'Button', check: 'CheckBox', radio: 'Radio', combo: 'ComboBox', list: 'ListBox', edit: 'Edit' }[kind];
    let n = 1;
    while (used.has(`${base}${n}`)) n += 1;
    return `${base}${n}`;
  }

  /** Insert → Form object → …: values (the form's fields, see props) skip the dialog. */
  async function insertForm(kind, arg) {
    if (!has()) return null;
    let values = given(arg);
    if (!values) {
      values = await propsDialog({ kind, name: freshName(kind), label: kind === 'button' ? t('wo.form.button') : ['check', 'radio'].includes(kind) ? t('wo.form.option') : '' }, true);
      if (!values) return null;
    }
    const form = formFrom({ kind, name: values.name ?? freshName(kind) }, values);
    let made = null;
    ctx.edit('formNew', () => {
      fmt.insertHtml(`${formHtml(form, values.size ?? SIZES[kind])}&nbsp;`);
      made = view().body.querySelector('[data-new-form]');
      if (!made) return false;
      delete made.dataset.newForm;
      paintShapes(view().el);
      showForm(made, form);
      return true;
    });
    if (!made?.isConnected) return null;
    if (form.kind === 'radio' && form.on) clearGroup(made, form);
    view().selectObject(made);
    return made;
  }

  /** A form from the properties dialog's values. */
  function formFrom(old, v) {
    const f = { ...old };
    if ('name' in v) f.name = String(v.name ?? '').trim();
    if ('label' in v) f.label = String(v.label ?? '');
    if ('text' in v) f.text = String(v.text ?? '');
    if ('items' in v) f.items = Array.isArray(v.items) ? v.items : itemsOf(v.items);
    if ('on' in v) f.on = Boolean(v.on);
    if ('multi' in v) f.multi = Boolean(v.multi);
    if ('off' in v) f.off = Boolean(v.off);
    if ('ink' in v) f.ink = v.ink || '';
    if ('paper' in v) f.paper = v.paper || '';
    const more = JSON.parse(JSON.stringify(f.more ?? {}));
    if ('group' in v) more.ButtonSet = { ...(more.ButtonSet ?? {}), RadioGroupName: String(v.group ?? '').trim() };
    if ('action' in v) more.CommonSet = { ...(more.CommonSet ?? {}), Command: String(v.action ?? '').trim() };
    f.more = more;
    if (f.kind === 'combo' && f.items?.length && !f.text) f.text = f.items[0];
    if (f.kind === 'list' && !f.multi) f.text = String(f.text ?? '').split('\n')[0];
    return tidyForm(f);
  }

  /** The properties dialog of a form object (`fresh`: one about to be made) → its values. */
  function propsDialog(f, fresh = false) {
    const k = f.kind;
    return ask({
      title: t(fresh ? `cmd.${{ button: 'formButton', check: 'formCheckBox', radio: 'formRadio', combo: 'formCombo', list: 'formListBox', edit: 'formEdit' }[k]}` : 'cmd.formProps'), icon: 'formProps', labelWidth: 170, width: 520,
      fields: [
        { id: 'name', label: t('wo.form.name'), icon: 'tag', type: 'text', value: f.name ?? '', autofocus: true },
        ...(['button', 'check', 'radio'].includes(k) ? [{ id: 'label', label: t('wo.form.caption'), icon: 'textTool', type: 'text', value: f.label ?? '' }] : []),
        ...(['check', 'radio'].includes(k) ? [{ id: 'on', label: t('wo.form.on'), icon: 'formCheckBox', type: 'checkbox', value: Boolean(f.on) }] : []),
        ...(k === 'radio' ? [{ id: 'group', label: t('wo.form.group'), icon: 'formRadio', type: 'text', value: groupOf(f), placeholder: t('wo.form.groupHint') }] : []),
        ...(k === 'button' ? [{ id: 'action', label: t('wo.form.action'), icon: 'formRun', type: 'text', value: actionOf(f), placeholder: t('wo.form.actionHint') }] : []),
        ...(['combo', 'list'].includes(k) ? [{ id: 'items', label: t('wo.form.items'), icon: 'formListBox', type: 'textarea', rows: 5, value: (f.items ?? []).join('\n'), placeholder: t('control.itemsHint') }] : []),
        ...(k === 'list' ? [{ id: 'multi', label: t('wo.form.multi'), icon: 'selectSimilar', type: 'checkbox', value: Boolean(f.multi) }] : []),
        ...(['combo', 'list', 'edit'].includes(k) ? [{ id: 'text', label: t(k === 'edit' ? 'wo.form.text' : 'wo.form.chosen'), icon: 'formEdit', type: k === 'list' ? 'textarea' : 'text', rows: 2, value: f.text ?? '' }] : []),
        { id: 'ink', label: t('wo.form.ink'), icon: 'textColor', type: 'color', value: f.ink && f.ink !== '#000000' ? f.ink : '', usual: '#000000' },
        { id: 'paper', label: t('wo.form.paper'), icon: 'fillColor', type: 'color', value: f.paper ?? '', usual: '#ffffff' },
        { id: 'off', label: t('wo.form.off'), icon: 'lock', type: 'checkbox', value: Boolean(f.off) },
      ],
    });
  }

  /** Format → Form object properties…: values (as the dialog's) skip it. */
  async function formProps(arg, el = selected()) {
    if (!el) { ctx.notify('info', t('wo.form.select')); return false; }
    const old = formOf(el);
    const values = given(arg) ?? await propsDialog(old);
    if (!values) return false;
    const next = formFrom(old, values);
    // An emptied set (no action any more) must replace the old one: setForm merges a patch.
    const ok = ctx.edit('formProps', () => { setForm(el, { ...next, more: next.more ?? {} }); return true; });
    if (next.kind === 'radio' && next.on) clearGroup(el, next);
    return ok;
  }

  /** The other radio buttons of the group go off. */
  function clearGroup(el, f = formOf(el)) {
    const name = groupOf(f);
    const block = el.closest('p, li, td, th, h1, h2, h3, h4, h5, h6');
    const others = [...view().body.querySelectorAll('.shape[data-ix*=\'"radio"\']')].filter((o) => o !== el && formOf(o)?.kind === 'radio' && formOf(o)?.on && (name ? groupOf(formOf(o)) === name : !groupOf(formOf(o)) && o.closest('p, li, td, th, h1, h2, h3, h4, h5, h6') === block));
    if (others.length) ctx.edit('formRadio', () => { for (const o of others) setForm(o, { on: false }); return true; });
  }

  /** A form object worked on the page: `where` the press (for a list box's item). */
  async function work(el, where = null) {
    const f = formOf(el);
    if (!f || f.off) return false;
    switch (f.kind) {
      case 'check': return ctx.edit('formCheck', () => { setForm(el, { on: !f.on }); return true; });
      case 'radio':
        if (!f.on) ctx.edit('formRadio', () => { setForm(el, { on: true }); return true; });
        clearGroup(el);
        return true;
      case 'combo': {
        if (!f.items?.length) return false;
        const pick = (item) => ctx.edit('formCombo', () => { setForm(el, { text: item }); return true; });
        if (where?.item !== undefined) return pick(where.item);
        showMenu(f.items.map((item) => ({ label: item, icon: 'formCombo', checked: item === f.text ? true : undefined, run: () => pick(item) })), el);
        return true;
      }
      case 'list': {
        const lines = [...(linesOf(el)?.querySelectorAll('p') ?? [])];
        const at = where?.item !== undefined ? f.items.indexOf(where.item) : lines.findIndex((p) => where?.target && p.contains(where.target));
        const item = f.items?.[at];
        if (item === undefined) return false;
        const chosen = String(f.text ?? '').split('\n').filter(Boolean);
        const text = f.multi ? (chosen.includes(item) ? chosen.filter((c) => c !== item) : f.items.filter((i) => i === item || chosen.includes(i))).join('\n') : item;
        return ctx.edit('formList', () => { setForm(el, { text }); return true; });
      }
      case 'button': return press(el);
      default: return false;
    }
  }

  /** A push button pressed: its macro, or the program's command of that name. */
  function press(el = selected()) {
    const f = formOf(el);
    if (!f || f.kind !== 'button') { ctx.notify('info', t('wo.form.selectButton')); return false; }
    const action = actionOf(f);
    if (!action) { ctx.notify('info', t('wo.form.noAction')); return false; }
    if (ctx.commandsOf?.()[action]) { ctx.run(action); return true; }
    document.dispatchEvent(new CustomEvent('show-macro', { detail: action }));
    return true;
  }

  // ───────────────────────── older form fields

  /** Insert → Older form field → text, check box or drop-down: values ({ title, items, maxLen … }) skip the dialog. */
  async function insertLegacy(kind, arg) {
    if (!has()) return null;
    let values = given(arg);
    if (!values && kind === 'dropdown') {
      const v = await ask({ title: t('cmd.legacyDrop'), icon: 'legacyDrop', fields: [
        { id: 'title', label: t('control.title'), icon: 'tag', type: 'text', value: '' },
        { id: 'items', label: t('control.items'), icon: 'legacyDrop', type: 'textarea', rows: 6, value: '', placeholder: t('control.itemsHint'), autofocus: true },
      ] });
      if (!v) return null;
      values = v;
    }
    values ??= {};
    const control = { kind, legacy: true, title: values.title ?? '', ...(kind === 'dropdown' ? { items: itemsOf(values.items) } : {}), ...(kind === 'checkbox' ? { checked: Boolean(values.checked) } : {}), ...(kind === 'text' ? { maxLen: Number(values.maxLen) || undefined, textType: values.textType || undefined, defaultText: values.defaultText || undefined, prompt: t('wo.legacy.prompt') } : {}) };
    let made = null;
    const ok = ctx.edit('legacyNew', (root) => {
      if (ctlOf(getSelection().focusNode)) { ctx.notify('info', t('control.notInside')); return false; }
      made = makeControl(root, control, kind === 'dropdown' ? control.items[0] ?? '' : values.defaultText ?? '');
      return fmt.insertNode(made);
    });
    return ok && made?.isConnected ? made : null;
  }

  const currentLegacy = () => {
    const sel = getSelection();
    const el = (sel.rangeCount && view()?.flow.contains(sel.focusNode) ? ctlOf(sel.focusNode) : null) ?? view()?.flow.querySelector('.ctl.ctl-focus');
    return el && ctlData(el).legacy ? el : null;
  };

  /** Format → Older form field options…: what may be typed, how long, the text at first, a check box's size. */
  async function legacyProps(arg, el = currentLegacy()) {
    if (!el) { ctx.notify('info', t('wo.legacy.select')); return false; }
    const c = ctlData(el);
    let values = given(arg);
    if (!values) {
      const fields = [
        { id: 'title', label: t('wo.legacy.name'), icon: 'tag', type: 'text', value: c.title ?? '', autofocus: true },
        { id: 'prompt', label: t('wo.legacy.help'), icon: 'info', type: 'text', value: c.kind === 'checkbox' ? c.prompt ?? '' : c.prompt ?? '' },
      ];
      if (c.kind === 'text' || c.kind === 'date') {
        fields.push(
          { id: 'textType', label: t('wo.legacy.type'), icon: 'legacyText', type: 'select', value: c.kind === 'date' ? 'date' : c.textType ?? '', options: TEXT_TYPES.map((k) => [k, t(`wo.legacy.type.${k || 'regular'}`)]) },
          { id: 'maxLen', label: t('wo.legacy.maxLen'), icon: 'wordCount', type: 'number', value: c.maxLen ?? 0, min: 0, max: 32767, step: 1 },
          { id: 'defaultText', label: t('wo.legacy.default'), icon: 'textTool', type: 'text', value: c.defaultText ?? '' },
          { id: 'format', label: t('wo.legacy.format'), icon: 'calendar', type: 'text', value: c.format ?? '' },
        );
      } else if (c.kind === 'checkbox') {
        fields.push(
          { id: 'size', label: t('wo.legacy.size'), icon: 'fontUp', type: 'number', value: c.size ?? 0, min: 0, max: 72, step: 0.5, unit: 'pt' },
          { id: 'defaultChecked', label: t('wo.legacy.defaultChecked'), icon: 'legacyCheck', type: 'checkbox', value: Boolean(c.defaultChecked) },
        );
      } else fields.push({ id: 'items', label: t('control.items'), icon: 'legacyDrop', type: 'textarea', rows: 5, value: (c.items ?? []).join('\n') });
      values = await ask({ title: t('cmd.legacyProps'), icon: 'legacyProps', labelWidth: 180, fields });
      if (!values) return false;
    }
    const patch = { ...values };
    if ('items' in patch) patch.items = itemsOf(patch.items);
    if ('maxLen' in patch) patch.maxLen = Math.max(0, Math.round(Number(patch.maxLen) || 0));
    if ('size' in patch) patch.size = Math.max(0, Number(patch.size) || 0);
    if ('textType' in patch) {
      if (patch.textType === 'date') { patch.kind = 'date'; patch.textType = ''; } else if (c.kind === 'date' || c.kind === 'text') patch.kind = 'text';
    }
    return ctx.edit('legacyProps', () => {
      const next = setCtl(el, patch);
      // (Longer than now allowed: cut.)
      if (next.maxLen && !next.empty && el.textContent.length > next.maxLen) el.textContent = el.textContent.slice(0, next.maxLen);
      return true;
    });
  }

  // ───────────────────────── the page

  function wireView(v) {
    let down = null;
    v.stack.addEventListener('pointerdown', (event) => { down = { x: event.clientX, y: event.clientY }; }, true);
    v.stack.addEventListener('click', (event) => {
      if (event.button !== 0 || event.ctrlKey || event.shiftKey || event.altKey || !down) return;
      if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 4) return;
      const el = event.target.closest?.('.shape[data-ix*=\'"form"\']') ?? document.elementsFromPoint(event.clientX, event.clientY).find((e) => e.matches?.('.shape[data-ix*=\'"form"\']'));
      if (!el || !v.body.contains(el) || formOf(el)?.kind === 'edit') return;
      work(el, { target: event.target }).catch?.(ctx.showError);
    });
    // Older text fields: no more letters than they may have, a number field only numbers.
    v.body.addEventListener('beforeinput', (event) => {
      if (!event.inputType?.startsWith('insert') || event.inputType === 'insertParagraph') return;
      const el = ctlOf(getSelection().focusNode);
      const c = el ? ctlData(el) : null;
      if (!c?.legacy || c.kind !== 'text') return;
      const add = event.data ?? event.dataTransfer?.getData('text/plain') ?? '';
      const now = c.empty ? 0 : el.textContent.replaceAll('\u200B', '').length - (getSelection().toString().length);
      if ((c.maxLen && now + add.length > c.maxLen) || (c.textType === 'number' && /[^\d.,\-+ ]/.test(add))) { event.preventDefault(); ctx.notify('info', t(c.maxLen && now + add.length > c.maxLen ? 'wo.legacy.tooLong' : 'wo.legacy.numbersOnly', { n: c.maxLen })); }
    }, true);
  }

  const L = (label, glyph, run, extra = {}) => C(label, glyph, run, { enabled: has, ...extra });
  const commands = {
    formButton: L('cmd.formButton', 'formButton', (arg) => insertForm('button', arg)),
    formCheckBox: L('cmd.formCheckBox', 'formCheckBox', (arg) => insertForm('check', arg)),
    formRadio: L('cmd.formRadio', 'formRadio', (arg) => insertForm('radio', arg)),
    formCombo: L('cmd.formCombo', 'formCombo', (arg) => insertForm('combo', arg)),
    formListBox: L('cmd.formListBox', 'formListBox', (arg) => insertForm('list', arg)),
    formEdit: L('cmd.formEdit', 'formEdit', (arg) => insertForm('edit', arg)),
    formProps: L('cmd.formProps', 'formProps', (arg) => formProps(arg), { enabled: () => Boolean(selected()) }),
    formRun: L('cmd.formRun', 'formRun', () => press(), { enabled: () => formOf(selected())?.kind === 'button' }),
    legacyText: L('cmd.legacyText', 'legacyText', (arg) => insertLegacy('text', arg)),
    legacyCheck: L('cmd.legacyCheck', 'legacyCheck', (arg) => insertLegacy('checkbox', arg)),
    legacyDrop: L('cmd.legacyDrop', 'legacyDrop', (arg) => insertLegacy('dropdown', arg)),
    legacyProps: L('cmd.legacyProps', 'legacyProps', (arg) => legacyProps(arg)),
  };
  const menus = { form: ['formButton', 'formCheckBox', 'formRadio', 'formCombo', 'formListBox', 'formEdit', 'sep', 'formProps', 'formRun', 'sep', 'legacyText', 'legacyCheck', 'legacyDrop', 'legacyProps'] };
  const item = (id) => ({ label: t(`cmd.${id}`), icon: commands[id].icon, run: () => Promise.resolve(commands[id].run()).catch(ctx.showError) });

  /** The right-click menu of a form object (or an older form field): only what it can do. */
  function contextItems(target) {
    const el = target.closest?.('.doc-body .shape[data-ix*=\'"form"\']');
    if (el && isFormObject(el)) return [{ label: t('submenu.formObject'), icon: 'formProps', inline: true, items: [item('formProps'), ...(formOf(el).kind === 'button' && actionOf(formOf(el)) ? [item('formRun')] : [])] }];
    const ctl = ctlOf(target);
    if (ctl && ctlData(ctl).legacy) return [item('legacyProps')];
    return [];
  }

  return { commands, menus, wireView, contextItems, api: { formOf, setForm, workForm: work, insertForm, formProps, insertLegacy, legacyProps } };
}
