// Form view: build a form from the database's properties (question, description, required), fill it in
// (each answer becomes a new page), share it as a standalone HTML page, and import the answers a shared
// form saved. The view object keeps the form: view.form = { title, description, fields, submitLabel, thanks }.
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { escapeHtml } from './dom.js';
import { COMPUTED_TYPES, createForm, orderedProps } from '../domain/database.js';
import { formHtml, importFormAnswers, submitForm } from '../domain/dbactions.js';
import { L, addProperty, rectOf, typeIcon, typeLabel, typePicker } from './dbcells.js';

const esc = escapeHtml;
const untitled = () => t('common.untitled');

/** Build or fill, per view (fill only in a locked database). */
const modes = new Map();
/** Answers being typed, per view; the last result per view. */
const answers = new Map();
const results = new Map();

export const FORM_API = 'http://127.0.0.1:17650';

const formOf = (dv, view) => view.form ?? createForm(dv.db, L());
const askable = (p) => !COMPUTED_TYPES.has(p.type);

export function formViewHtml(dv, view) {
  const db = dv.db;
  const form = formOf(dv, view);
  const locked = dv.locked();
  const mode = locked ? 'fill' : modes.get(view.id) ?? 'build';
  const seg = (m, glyph, key) => `<button class="db-seg${mode === m ? ' active' : ''}" data-act="form-mode" data-mode="${m}" ${locked && m === 'build' ? 'disabled' : ''}>${icon(glyph, 'icon tiny')}<span>${esc(t(key))}</span></button>`;
  const bar = `<div class="db-form-bar"><span class="db-segs">${seg('build', 'formBuild', 'form.build')}${seg('fill', 'formPreview', 'form.fill')}</span><span class="grow"></span>
    <button class="button small" data-act="form-share" title="${esc(t('form.shareTip'))}">${icon('formShare')}<span>${esc(t('form.share'))}</span></button>
    <button class="button small" data-act="form-import" title="${esc(t('form.importTip'))}" ${locked ? 'disabled' : ''}>${icon('formImport')}<span>${esc(t('form.import'))}</span></button></div>`;
  return `<div class="db-form-view" data-form-view="${esc(view.id)}">${bar}<div class="db-form-card">${mode === 'build' ? buildHtml(dv, db, form) : fillHtml(dv, db, view, form)}</div></div>`;
}

function buildHtml(dv, db, form) {
  const fields = form.fields.filter((f) => db.database.properties[f.prop]);
  const items = fields.map((f, i) => {
    const prop = db.database.properties[f.prop];
    return `<div class="db-form-q" data-form-q="${i}">
      <div class="db-form-q-head"><span class="db-form-prop" title="${esc(typeLabel(prop.type))}">${icon(typeIcon(prop.type), 'icon tiny')}<span>${esc(prop.name)}</span></span><span class="grow"></span>
        <label class="pop-toggle inline"><span>${icon('formRequired', 'icon tiny')}${esc(t('form.required'))}</span><input type="checkbox" data-form-field="required" data-i="${i}" ${f.required ? 'checked' : ''} ${prop.type === 'checkbox' ? 'disabled' : ''} /></label>
        <button class="icon-button tiny" data-act="form-up" data-i="${i}" title="${esc(t('form.moveUp'))}" ${i === 0 ? 'disabled' : ''}>${icon('moveUpRow', 'icon tiny')}</button>
        <button class="icon-button tiny" data-act="form-down" data-i="${i}" title="${esc(t('form.moveDown'))}" ${i === fields.length - 1 ? 'disabled' : ''}>${icon('moveDownRow', 'icon tiny')}</button>
        <button class="icon-button tiny" data-act="form-remove" data-i="${i}" title="${esc(t('form.remove'))}" ${prop.type === 'title' ? 'disabled' : ''}>${icon('trash', 'icon tiny')}</button></div>
      <input type="text" class="db-input db-form-question" data-form-field="question" data-i="${i}" value="${esc(f.question)}" placeholder="${esc(t('form.question'))}" />
      <input type="text" class="db-input db-form-desc" data-form-field="description" data-i="${i}" value="${esc(f.description ?? '')}" placeholder="${esc(t('form.questionDesc'))}" />
      <div class="db-form-sample">${sampleInput(dv, prop)}</div></div>`;
  }).join('');
  return `<input type="text" class="db-form-title-input" data-form-set="title" value="${esc(form.title)}" placeholder="${esc(t('form.titlePlaceholder'))}" />
    <textarea class="db-input db-form-description" data-form-set="description" rows="2" placeholder="${esc(t('form.descPlaceholder'))}">${esc(form.description ?? '')}</textarea>
    <div class="db-form-qs">${items}</div>
    <button class="db-new-row" data-act="form-add">${icon('plus', 'icon tiny')}<span>${esc(t('form.addQuestion'))}</span></button>
    <div class="pop-row"><span>${icon('formSubmit', 'icon tiny')}${esc(t('form.submitLabel'))}</span><input type="text" class="db-input" data-form-set="submitLabel" value="${esc(form.submitLabel ?? '')}" /></div>
    <div class="pop-row"><span>${icon('confirmStep', 'icon tiny')}${esc(t('form.thanks'))}</span><input type="text" class="db-input" data-form-set="thanks" value="${esc(form.thanks ?? '')}" /></div>`;
}

/** A disabled control that shows what the person filling the form sees. */
function sampleInput(dv, prop) {
  switch (prop.type) {
    case 'select': case 'status': return `<select disabled><option>${esc(prop.options.map((o) => o.name).slice(0, 4).join(' · ') || t('form.choose'))}</option></select>`;
    case 'multi_select': return prop.options.slice(0, 4).map((o) => `<label class="db-form-choice"><input type="checkbox" disabled /> ${esc(o.name)}</label>`).join('') || `<span class="db-muted">${esc(t('form.noOptions'))}</span>`;
    case 'checkbox': return '<input type="checkbox" disabled />';
    case 'date': return '<input type="date" class="db-input" disabled />';
    case 'text': return `<textarea class="db-input" rows="2" disabled placeholder="${esc(t('form.longAnswer'))}"></textarea>`;
    default: return `<input type="text" class="db-input" disabled placeholder="${esc(t('form.shortAnswer'))}" />`;
  }
}

function fillHtml(dv, db, view, form) {
  const done = results.get(view.id);
  if (done?.ok) {
    return `<div class="db-form-done">${icon('confirmStep')}<h2>${esc(form.thanks || t('form.thanksDefault'))}</h2>
      <button class="button small" data-act="form-again">${icon('plus')}<span>${esc(t('form.again'))}</span></button>
      <button class="button small" data-act="form-open-answer" data-id="${esc(done.rowId)}">${icon('peekSide')}<span>${esc(t('form.openAnswer'))}</span></button></div>`;
  }
  const values = answers.get(view.id) ?? {};
  const missing = new Set(done?.missing ?? []);
  const fields = form.fields.filter((f) => db.database.properties[f.prop]);
  const items = fields.map((f) => {
    const prop = db.database.properties[f.prop];
    return `<div class="db-form-q fill${missing.has(prop.id) ? ' missing' : ''}"><label class="db-form-qt">${esc(f.question || prop.name)}${f.required ? ' <b class="db-form-req">*</b>' : ''}</label>
      ${f.description ? `<p class="db-muted small">${esc(f.description)}</p>` : ''}${answerInput(dv, prop, values[prop.id])}
      ${missing.has(prop.id) ? `<div class="db-form-error">${icon('warning', 'icon tiny')}${esc(t('form.requiredMissing'))}</div>` : ''}</div>`;
  }).join('');
  return `<h1 class="db-form-title">${esc(form.title || untitled())}</h1>${form.description ? `<p class="db-form-lead">${esc(form.description)}</p>` : ''}
    <div class="db-form-qs">${items}</div>
    <button class="button primary" data-act="form-submit">${icon('formSubmit')}<span>${esc(form.submitLabel || t('form.submit'))}</span></button>`;
}

function answerInput(dv, prop, value) {
  const attr = `data-form-answer="${esc(prop.id)}"`;
  const v = value ?? '';
  switch (prop.type) {
    case 'select': case 'status': return `<select ${attr}><option value=""></option>${prop.options.map((o) => `<option value="${esc(o.name)}" ${v === o.name ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select>`;
    case 'multi_select': { const chosen = new Set(String(v).split(/\s*,\s*/).filter(Boolean)); return prop.options.map((o) => `<label class="db-form-choice"><input type="checkbox" ${attr} data-multi value="${esc(o.name)}" ${chosen.has(o.name) ? 'checked' : ''} /> ${esc(o.name)}</label>`).join('') || `<span class="db-muted">${esc(t('form.noOptions'))}</span>`; }
    case 'checkbox': return `<label class="db-form-choice"><input type="checkbox" ${attr} ${v ? 'checked' : ''} /> ${esc(t('form.yes'))}</label>`;
    case 'date': return `<input type="date" class="db-input" ${attr} value="${esc(v)}" />`;
    case 'number': return `<input type="number" step="any" class="db-input" ${attr} value="${esc(v)}" />`;
    case 'person': return `<select ${attr}><option value=""></option>${dv.ws.data.members.map((m) => `<option value="${esc(m.name)}" ${v === m.name ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>`;
    case 'relation': { const target = dv.ws.page(prop.databaseId); return `<select ${attr}><option value=""></option>${target ? dv.ws.rows(target.id).slice(0, 500).map((r) => `<option value="${esc(r.id)}" ${v === r.id ? 'selected' : ''}>${esc(r.title || untitled())}</option>`).join('') : ''}</select>`; }
    case 'text': return `<textarea class="db-input" rows="3" ${attr}>${esc(v)}</textarea>`;
    case 'files': return `<input type="url" class="db-input" ${attr} value="${esc(v)}" placeholder="${esc(t('form.fileLink'))}" />`;
    default: return `<input type="${prop.type === 'email' ? 'email' : prop.type === 'url' ? 'url' : prop.type === 'phone' ? 'tel' : 'text'}" class="db-input" ${attr} value="${esc(v)}" />`;
  }
}

/** input / change events inside the form view. Returns true when handled. */
export function formEvent(dv, target, type) {
  const view = dv.view();
  if (!view || view.type !== 'form' || !target.closest?.('.db-form-view')) return false;
  if (target.dataset.formAnswer) {
    const list = { ...(answers.get(view.id) ?? {}) };
    const id = target.dataset.formAnswer;
    if ('multi' in target.dataset) list[id] = [...dv.host.querySelectorAll(`[data-form-answer="${CSS.escape(id)}"][data-multi]:checked`)].map((x) => x.value).join(', ');
    else if (target.type === 'checkbox') list[id] = target.checked;
    else list[id] = target.value;
    answers.set(view.id, list);
    return true;
  }
  if (type !== 'change') return Boolean(target.dataset.formSet || target.dataset.formField);
  if (target.dataset.formSet) {
    const key = target.dataset.formSet;
    dv.mutateView('db.op.editForm', (v) => { v.form ??= createForm(dv.db, L()); v.form[key] = target.value; });
    return true;
  }
  if (target.dataset.formField) {
    const i = Number(target.dataset.i);
    const key = target.dataset.formField;
    dv.mutateView('db.op.editForm', (v) => {
      v.form ??= createForm(dv.db, L());
      const field = visibleFields(dv, v.form)[i];
      if (field) field[key] = key === 'required' ? target.checked : target.value;
    });
    return true;
  }
  return false;
}

const visibleFields = (dv, form) => form.fields.filter((f) => dv.db.database.properties[f.prop]);

/** data-act="form-*" buttons. */
export async function formAction(dv, act, el) {
  const view = dv.view();
  const db = dv.db;
  switch (act) {
    case 'form-mode': modes.set(view.id, el.dataset.mode); results.delete(view.id); dv.renderBody(); return true;
    case 'form-up': case 'form-down': case 'form-remove': {
      const i = Number(el.dataset.i);
      dv.mutateView('db.op.editForm', (v) => {
        v.form ??= createForm(db, L());
        const shown = visibleFields(dv, v.form);
        const field = shown[i];
        if (!field) return;
        const at = v.form.fields.indexOf(field);
        if (act === 'form-remove') { v.form.fields.splice(at, 1); return; }
        const other = shown[i + (act === 'form-up' ? -1 : 1)];
        if (!other) return;
        const bt = v.form.fields.indexOf(other);
        [v.form.fields[at], v.form.fields[bt]] = [v.form.fields[bt], v.form.fields[at]];
      });
      return true;
    }
    case 'form-add': addQuestionMenu(dv, el); return true;
    case 'form-submit': {
      const form = formOf(dv, view);
      const values = {};
      for (const [id, value] of Object.entries(answers.get(view.id) ?? {})) {
        const prop = db.database.properties[id];
        if (!prop) continue;
        values[id] = prop.type === 'relation' ? (value ? [value] : []) : prop.type === 'files' ? (value ? [{ name: value.split('/').pop() || value, url: value }] : []) : value;
      }
      const result = submitForm(dv.ws, db.id, form, values, { language: L() });
      results.set(view.id, { ok: result.ok, missing: result.missing, rowId: result.row?.id });
      if (result.ok) { answers.delete(view.id); dv.app.notify('success', t('form.submitted')); }
      dv.renderBody();
      return true;
    }
    case 'form-again': results.delete(view.id); dv.renderBody(); return true;
    case 'form-open-answer': dv.openRow(el.dataset.id); return true;
    case 'form-share': {
      const html = formHtml(dv.ws, db, { ...view, form: formOf(dv, view) }, { endpoint: dv.app.settings?.formEndpoint || FORM_API, language: L() });
      await dv.app.saveText(`${(formOf(dv, view).title || untitled()).replace(/[\\/:*?"<>|]+/g, '_')}.html`, html, 'text/html');
      return true;
    }
    case 'form-import': {
      const files = await dv.app.chooseFiles({ accept: '.json,application/json', multiple: true });
      if (!files?.length) return true;
      const texts = files.map((file) => { try { return new TextDecoder('utf-8').decode(Uint8Array.from(atob(String(file.data).split(',')[1] ?? ''), (c) => c.charCodeAt(0))); } catch { return ''; } });
      const added = importFormAnswers(dv.ws, db.id, texts, { language: L(), form: formOf(dv, view) });
      dv.app.notify(added ? 'success' : 'warn', t('form.imported', { count: added }));
      return true;
    }
    default: return false;
  }
}

function addQuestionMenu(dv, anchor) {
  const db = dv.db;
  const view = dv.view();
  const used = new Set(visibleFields(dv, formOf(dv, view)).map((f) => f.prop));
  const add = (propId) => dv.mutateView('db.op.editForm', (v) => {
    v.form ??= createForm(db, L());
    const prop = dv.db.database.properties[propId];
    if (prop) v.form.fields.push({ prop: propId, question: prop.name, description: '', required: false });
  });
  const items = orderedProps(db).filter((p) => askable(p) && !used.has(p.id)).map((p) => ({ label: p.name, icon: typeIcon(p.type), run: () => add(p.id) }));
  if (items.length) items.push({ separator: true });
  items.push({
    label: t('form.newProperty'), icon: 'addProperty', disabled: dv.locked(), run: () => typePicker(rectOf(anchor), (type) => {
      if (COMPUTED_TYPES.has(type)) return;
      const id = addProperty(dv.app, db.id, type);
      add(id);
    }, { title: 'prop.add' }),
  });
  dv.app.menu(anchor, items, { title: t('form.addQuestion'), icon: 'formQuestion' });
}
