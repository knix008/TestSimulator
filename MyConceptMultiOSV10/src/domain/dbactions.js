// Database behaviour beyond views: sub-items, dependencies, actions (button properties and
// automations), repeating templates and forms. Pure workspace logic (no DOM): the database views
// (src/ui/dbview*.js) call it, and the automation runner (src/ui/dbautomation.js) drives it.
//
//   db.database.subItems      = { parent: propId, children: propId }       self two-way relation
//   db.database.dependencies  = { blockedBy: propId, blocking: propId, shift: 'none' | 'shift' }
//   db.database.automations   = [{ id, name, enabled, trigger, actions, lastRun }]
//   db.database.repeats       = { [templateId]: { every, weekday, day, time, lastRun } }
//   prop (type 'button')      = { label, actions }
//   view.form                 = { title, description, fields: [{ prop, question, description, required }], submitLabel, thanks }
import { cloneBlocks } from './blocks.js';
import { addDays, daysBetween, isoDate, parseDate } from './dates.js';
import { createProperty, findProp, getValue, optionOf, orderedProps, parseValue, rowSpan, setRelation, setValue } from './database.js';
import { newId } from './ids.js';
import { escapeHtml } from './richtext.js';

const clone = (value) => JSON.parse(JSON.stringify(value ?? null));

// ───────────────────────── self relations (sub-items, dependencies)

/** Adds a two-way relation of a database with itself: returns [propA, propB]. Inside ws.change. */
function selfRelation(ws, dbId, nameA, nameB, { limitA = null } = {}) {
  const db = ws.touch(dbId);
  const a = createProperty('relation', nameA);
  const b = createProperty('relation', nameB);
  Object.assign(a, { databaseId: dbId, twoWay: true, relatedPropId: b.id, limit: limitA });
  Object.assign(b, { databaseId: dbId, twoWay: true, relatedPropId: a.id, limit: null });
  db.database.properties[a.id] = a;
  db.database.properties[b.id] = b;
  db.database.propertyOrder.push(a.id, b.id);
  return [a, b];
}

const ko = (language) => language === 'ko';

/** Turns sub-items on: "Parent item" (one page) and "Sub-items" relations of the database with itself. */
export function enableSubItems(ws, dbId, language = 'ko') {
  return ws.change('db.op.subItems', () => {
    const db = ws.page(dbId);
    const current = subItemProps(db);
    if (current) return current;
    const [parent, children] = selfRelation(ws, dbId, ko(language) ? '상위 항목' : 'Parent item', ko(language) ? '하위 항목' : 'Sub-items', { limitA: 1 });
    ws.touch(dbId).database.subItems = { parent: parent.id, children: children.id };
    return { parent, children };
  });
}

/** Turns sub-items off; the relations stay as ordinary properties (Notion keeps them too). */
export function disableSubItems(ws, dbId) {
  ws.change('db.op.subItems', () => { delete ws.touch(dbId).database.subItems; });
}

export function subItemProps(db) {
  const conf = db?.database?.subItems;
  const parent = conf && db.database.properties[conf.parent];
  const children = conf && db.database.properties[conf.children];
  return parent && children ? { parent, children } : null;
}

/** The parent row id of a row (sub-items on), or null. */
export const parentOf = (db, row) => { const sp = subItemProps(db); return sp ? (row.props?.[sp.parent.id] ?? [])[0] ?? null : null; };

/**
 * Rows as the table/list show them with sub-items: [{ row, depth, hasChildren, open }].
 * mode 'nested': children under their parent (only when the parent is open); a row whose parent is
 * not among `rows` (filtered out) shows at the top. 'flattened': every row at depth 0.
 * 'hidden': only rows that have no parent.
 */
export function nestRows(ws, db, rows, mode = 'nested', expanded = new Set()) {
  const sp = subItemProps(db);
  if (!sp || mode === 'flattened') return rows.map((row) => ({ row, depth: 0, hasChildren: false, open: false }));
  const visible = new Set(rows.map((r) => r.id));
  const parentId = (row) => (row.props?.[sp.parent.id] ?? []).find((id) => visible.has(id)) ?? null;
  if (mode === 'hidden') return rows.filter((row) => !(row.props?.[sp.parent.id] ?? []).length).map((row) => ({ row, depth: 0, hasChildren: false, open: false }));
  const kids = new Map();
  const roots = [];
  for (const row of rows) {
    const p = parentId(row);
    if (p && p !== row.id) { if (!kids.has(p)) kids.set(p, []); kids.get(p).push(row); } else roots.push(row);
  }
  const out = [];
  const seen = new Set();
  const visit = (row, depth) => {
    if (seen.has(row.id)) return;
    seen.add(row.id);
    const children = kids.get(row.id) ?? [];
    const open = expanded.has(row.id);
    out.push({ row, depth, hasChildren: children.length > 0, open });
    if (open) for (const child of children) visit(child, depth + 1);
  };
  for (const row of roots) visit(row, 0);
  // A cycle (a row that is its own ancestor) still shows once.
  for (const row of rows) if (!seen.has(row.id) && !kids.has(parentId(row) ?? '')) visit(row, 0);
  return out;
}

/** A new sub-item under `parentId`. Inside or outside a change. */
export function addSubItem(ws, dbId, parentId, fields = {}) {
  return ws.change('db.op.newRow', () => {
    const db = ws.page(dbId);
    const sp = subItemProps(db);
    const row = ws.createPage({ parent: { type: 'database', id: dbId }, afterPageId: parentId, ...fields });
    if (sp) setRelation(ws, row, sp.parent, [parentId]);
    return row;
  });
}

/** Turns dependencies on: "Blocked by" and "Blocking" relations of the database with itself. */
export function enableDependencies(ws, dbId, language = 'ko') {
  return ws.change('db.op.dependencies', () => {
    const db = ws.page(dbId);
    const current = dependencyProps(db);
    if (current) return current;
    const [blockedBy, blocking] = selfRelation(ws, dbId, ko(language) ? '선행 작업' : 'Blocked by', ko(language) ? '후행 작업' : 'Blocking');
    ws.touch(dbId).database.dependencies = { blockedBy: blockedBy.id, blocking: blocking.id, shift: 'shift' };
    return { blockedBy, blocking };
  });
}

export function disableDependencies(ws, dbId) {
  ws.change('db.op.dependencies', () => { delete ws.touch(dbId).database.dependencies; });
}

export function dependencyProps(db) {
  const conf = db?.database?.dependencies;
  const blockedBy = conf && db.database.properties[conf.blockedBy];
  const blocking = conf && db.database.properties[conf.blocking];
  return blockedBy && blocking ? { blockedBy, blocking, shift: conf.shift ?? 'shift' } : null;
}

/** Arrows of the timeline: [{ from: blockingRowId, to: blockedRowId }]. */
export function dependencyEdges(ws, db, rows = ws.rows(db.id)) {
  const dp = dependencyProps(db);
  if (!dp) return [];
  const ids = new Set(rows.map((r) => r.id));
  const out = [];
  for (const row of rows) for (const from of row.props?.[dp.blockedBy.id] ?? []) if (ids.has(from) && from !== row.id) out.push({ from, to: row.id });
  return out;
}

/** Makes `fromId` block `toId` (drag between bars). Inside or outside a change. */
export function addDependency(ws, dbId, fromId, toId) {
  if (fromId === toId) return false;
  const dp = dependencyProps(ws.page(dbId));
  if (!dp) return false;
  ws.change('db.op.dependency', () => {
    const row = ws.touch(toId);
    setRelation(ws, row, dp.blockedBy, [...new Set([...(row.props[dp.blockedBy.id] ?? []), fromId])]);
  });
  return true;
}

export function removeDependency(ws, dbId, fromId, toId) {
  const dp = dependencyProps(ws.page(dbId));
  if (!dp) return;
  ws.change('db.op.dependency', () => {
    const row = ws.touch(toId);
    setRelation(ws, row, dp.blockedBy, (row.props[dp.blockedBy.id] ?? []).filter((id) => id !== fromId));
  });
}

const shiftIso = (iso, days) => (iso ? isoDate(addDays(String(iso).slice(0, 10), days)) + String(iso).slice(10) : iso);

/** Moves a row's dates by `days` (start and end; the end property too when the view has one). Inside a change. */
export function shiftRowDates(ws, db, view, rowId, days) {
  const prop = db.database.properties[view?.dateProp];
  if (!prop || prop.type !== 'date' || !days) return;
  const row = ws.touch(rowId);
  const value = row.props[prop.id];
  if (!value?.start) return;
  row.props[prop.id] = { ...value, start: shiftIso(value.start, days), ...(value.end ? { end: shiftIso(value.end, days) } : {}) };
  const endProp = db.database.properties[view?.endProp];
  if (endProp?.type === 'date' && row.props[endProp.id]?.start) row.props[endProp.id] = { ...row.props[endProp.id], start: shiftIso(row.props[endProp.id].start, days) };
}

/**
 * After `rowId` moved: every page it blocks that now starts on or before its end moves later (and the
 * pages those block, and so on), keeping their length. Inside a change. Returns the moved ids.
 */
export function shiftDependents(ws, db, view, rowId) {
  const dp = dependencyProps(db);
  if (!dp || dp.shift !== 'shift') return [];
  const moved = [];
  const seen = new Set([rowId]);
  const queue = [rowId];
  while (queue.length) {
    const id = queue.shift();
    const span = rowSpan(ws, ws.page(id), db, view);
    if (!span) continue;
    for (const depId of ws.page(id).props?.[dp.blocking.id] ?? []) {
      if (seen.has(depId)) continue;
      const dep = ws.page(depId);
      const depSpan = dep && rowSpan(ws, dep, db, view);
      if (!depSpan) continue;
      if (depSpan.start <= span.end) {
        shiftRowDates(ws, db, view, depId, daysBetween(depSpan.start, span.end) + 1);
        moved.push(depId);
      }
      seen.add(depId);
      queue.push(depId);
    }
  }
  return moved;
}

// ───────────────────────── actions (buttons and automations)

export const ACTION_TYPES = ['set', 'add', 'editRelated', 'notify', 'open', 'confirm'];
export const TRIGGER_TYPES = ['added', 'edited', 'schedule'];
export const SCHEDULES = ['day', 'week', 'month'];

/**
 * The value an action writes. Special values: 'today' / 'now' / '+3' / '-1' (days from today) for dates,
 * 'me' for people, 'toggle' for check boxes, '+1' / '-1' increments for numbers (written as { add: n }).
 */
export function resolveActionValue(ws, prop, value, current) {
  if (!prop) return undefined;
  switch (prop.type) {
    case 'date': {
      if (value == null || value === '') return null;
      if (value === 'today') return { start: isoDate(new Date()) };
      if (value === 'now') { const d = new Date(); return { start: `${isoDate(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }; }
      if (/^[+-]\d+$/.test(String(value))) return { start: isoDate(addDays(new Date(), Number(value))) };
      return typeof value === 'object' ? value : { start: String(value) };
    }
    case 'person': return value === 'me' ? [ws.me] : Array.isArray(value) ? value.map((v) => (v === 'me' ? ws.me : v)) : value ? [value] : [];
    case 'checkbox': return value === 'toggle' ? !current : value === true || value === 'true';
    case 'number': {
      if (value && typeof value === 'object' && 'add' in value) return (Number(current) || 0) + Number(value.add);
      return value === '' || value == null ? null : Number(value);
    }
    case 'multi_select': return Array.isArray(value) ? value : value ? [value] : [];
    case 'relation': return Array.isArray(value) ? value : value ? [value] : [];
    default: return value;
  }
}

/** A notification for the inbox (ws.data.notifications). Inside a change. */
export function notify(ws, { pageId = null, text = '', kind = 'automation' } = {}) {
  ws.touchMeta();
  const list = Array.isArray(ws.data.notifications) ? ws.data.notifications : [];
  list.unshift({ id: newId(), at: Date.now(), kind, pageId, text: String(text), read: false });
  ws.data.notifications = list.slice(0, 500);
}

function writeProp(ws, db, row, propId, raw) {
  const prop = db.database.properties[propId];
  if (!prop || ['formula', 'rollup', 'created_time', 'created_by', 'last_edited_time', 'last_edited_by', 'unique_id', 'button'].includes(prop.type)) return;
  ws.touch(row.id);
  const value = resolveActionValue(ws, prop, raw, getValue(ws, row, prop));
  if (prop.type === 'relation') setRelation(ws, row, prop, value ?? []);
  else setValue(ws, row, prop, value);
}

/** Fills {title} {date} placeholders of notification and page-title texts. */
const fill = (ws, text, row) => String(text ?? '').replace(/\{title\}/g, row ? ws.title(row.id, '') : '').replace(/\{date\}/g, isoDate(new Date()));

/**
 * Runs actions for a row of `db` (row may be null for scheduled automations). Must run inside a
 * ws.change. UI-only steps (open, confirm) come back in `ui` for the caller.
 */
export function runActions(ws, db, row, actions, { source = '' } = {}) {
  const ui = [];
  const created = [];
  for (const action of actions ?? []) {
    switch (action.type) {
      case 'set': if (row) writeProp(ws, db, row, action.prop, action.value); break;
      case 'add': {
        const target = ws.page(action.dbId) ?? db;
        if (!target?.database) break;
        const page = ws.createPage({ parent: { type: 'database', id: target.id }, title: fill(ws, action.title, row) });
        for (const [propId, value] of Object.entries(action.values ?? {})) writeProp(ws, target, page, propId, value);
        // "Relate to this page": a relation of the new page pointing back.
        if (row && action.relateProp && target.database.properties[action.relateProp]?.type === 'relation') setRelation(ws, page, target.database.properties[action.relateProp], [row.id]);
        created.push(page.id);
        break;
      }
      case 'editRelated': {
        if (!row) break;
        const rel = db.database.properties[action.relationProp];
        const target = rel ? ws.page(rel.databaseId) : null;
        if (!target?.database) break;
        for (const id of row.props?.[rel.id] ?? []) { const other = ws.page(id); if (other && !other.deletedAt) writeProp(ws, target, other, action.prop, action.value); }
        break;
      }
      case 'notify': notify(ws, { pageId: row?.id ?? db.id, text: fill(ws, action.text, row) || source, kind: 'automation' }); break;
      default: ui.push(action);
    }
  }
  return { ui, created };
}

/** Does an automation's trigger fire for this change of a row? before/after: props objects (before null = new page). */
export function triggerFires(auto, { before, after, isNew }) {
  if (!auto?.enabled) return false;
  const trigger = auto.trigger ?? {};
  if (trigger.type === 'added') return isNew;
  if (trigger.type !== 'edited' || isNew) return false;
  const key = trigger.prop;
  if (!key) return false;
  const a = JSON.stringify(before?.[key] ?? null);
  const b = JSON.stringify(after?.[key] ?? null);
  if (a === b) return false;
  if (!trigger.value || trigger.cond === 'any') return true;
  const now = after?.[key];
  const want = trigger.value;
  if (Array.isArray(now)) return now.includes(want) && !(before?.[key] ?? []).includes(want);
  if (typeof now === 'boolean') return String(now) === String(want);
  if (now && typeof now === 'object' && 'start' in now) return now.start?.slice(0, 10) === String(want).slice(0, 10);
  return String(now) === String(want);
}

/** The last moment a schedule should have fired at or before `now` (a Date), or null. */
export function lastScheduled(schedule, now = new Date()) {
  const [h, m] = String(schedule.time ?? '09:00').split(':').map(Number);
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h || 0, m || 0);
  if (schedule.every === 'week') {
    const want = Number(schedule.weekday ?? 1);
    let back = (at.getDay() - want + 7) % 7;
    if (back === 0 && at > now) back = 7;
    at.setDate(at.getDate() - back);
  } else if (schedule.every === 'month') {
    at.setDate(Math.min(Number(schedule.day ?? 1), 28));
    if (at > now) at.setMonth(at.getMonth() - 1);
  } else if (at > now) at.setDate(at.getDate() - 1);
  return at;
}

/** Is a scheduled job (automation trigger or repeating template) due? */
export function isDue(schedule, lastRun, now = new Date()) {
  const at = lastScheduled(schedule, now);
  if (!at) return false;
  // A job created after its last time does not fire for that time.
  return (lastRun ?? schedule.created ?? 0) < at.getTime() && at.getTime() <= now.getTime();
}

export const newAutomation = (language = 'ko') => ({
  id: newId(8), name: ko(language) ? '새 자동화' : 'New automation', enabled: true,
  trigger: { type: 'added', prop: null, cond: 'any', value: null, every: 'day', weekday: 1, day: 1, time: '09:00', created: Date.now() },
  actions: [{ type: 'notify', text: ko(language) ? '“{title}” 페이지가 추가되었습니다' : 'Page “{title}” was added' }],
  lastRun: null,
});

// ───────────────────────── templates

/** A new row from a database template (its icon, cover, properties and blocks). Inside or outside a change. */
export function instantiateTemplate(ws, dbId, templateId, props = {}) {
  return ws.change('db.op.newRow', () => {
    const tpl = templateId ? ws.page(templateId) : null;
    return ws.createPage({
      parent: { type: 'database', id: dbId }, title: tpl?.title ?? '', icon: tpl?.icon ?? null, cover: clone(tpl?.cover ?? null),
      blocks: tpl ? cloneBlocks(tpl.blocks) : [], props: { ...(tpl ? clone(tpl.props) : {}), ...props },
    });
  });
}

/** Templates whose repeat schedule is due: [templateId]. */
export function dueRepeats(db, now = new Date()) {
  return Object.entries(db?.database?.repeats ?? {}).filter(([, r]) => r && r.every && isDue(r, r.lastRun, now)).map(([id]) => id);
}

// ───────────────────────── forms

/**
 * Answers (by property id: values, or text to parse) → a new row. `viewOrForm`: the form view's id in
 * the database, or the form itself (a linked view keeps its form in the block). Returns { ok, row, missing }.
 */
export function submitForm(ws, dbId, viewOrForm, answers, { language = 'ko' } = {}) {
  const db = ws.page(dbId);
  const form = viewOrForm && typeof viewOrForm === 'object' ? viewOrForm : db?.database?.views.find((v) => v.id === viewOrForm)?.form;
  if (!db?.database || !form) return { ok: false, missing: [], error: 'form.notFound' };
  const view = { form };
  const missing = view.form.fields.filter((f) => f.required && db.database.properties[f.prop] && isBlank(answers?.[f.prop])).map((f) => f.prop);
  if (missing.length) return { ok: false, missing };
  const row = ws.change('db.op.formAnswer', () => {
    const page = ws.createPage({ parent: { type: 'database', id: dbId } });
    for (const field of view.form.fields) {
      const prop = db.database.properties[field.prop];
      const answer = answers?.[field.prop];
      if (!prop || isBlank(answer)) continue;
      ws.touch(page.id);
      if (typeof answer === 'string' && !['title', 'url', 'email', 'phone'].includes(prop.type)) {
        const schema = ws.touch(dbId).database.properties[prop.id];
        const { value } = parseValue(ws, schema, answer, { language });
        if (prop.type === 'relation') setRelation(ws, page, prop, value ?? []); else setValue(ws, page, schema, value);
      } else if (prop.type === 'relation') setRelation(ws, page, prop, Array.isArray(answer) ? answer : [answer]);
      else setValue(ws, page, prop, answer);
    }
    return page;
  });
  return { ok: true, row, missing: [] };
}

const isBlank = (v) => v == null || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && 'start' in v && !v.start);

/**
 * A standalone HTML page of a form (Share form). Filled in a browser it posts the answers as JSON to
 * `${endpoint}/v1/forms/<db>/<view>` (MyConcept's local API) and, when that is not reachable, offers
 * the answers as a .json file to import (Database ⋯ › Import form answers).
 */
export function formHtml(ws, db, view, { endpoint = 'http://127.0.0.1:17650', language = 'ko' } = {}) {
  const esc = escapeHtml;
  const form = view.form;
  const k = ko(language);
  const input = (field) => {
    const prop = db.database.properties[field.prop];
    if (!prop) return '';
    const name = `f_${prop.id}`;
    const req = field.required ? 'required' : '';
    switch (prop.type) {
      case 'select': case 'status': return `<select name="${name}" ${req}><option value=""></option>${prop.options.map((o) => `<option value="${esc(o.name)}">${esc(o.name)}</option>`).join('')}</select>`;
      case 'multi_select': return `<div class="choices">${prop.options.map((o) => `<label><input type="checkbox" name="${name}" value="${esc(o.name)}"> ${esc(o.name)}</label>`).join('')}</div>`;
      case 'checkbox': return `<label><input type="checkbox" name="${name}" value="true"> ${esc(field.question)}</label>`;
      case 'date': return `<input type="date" name="${name}" ${req}>`;
      case 'number': return `<input type="number" step="any" name="${name}" ${req}>`;
      case 'email': return `<input type="email" name="${name}" ${req}>`;
      case 'url': return `<input type="url" name="${name}" ${req}>`;
      case 'phone': return `<input type="tel" name="${name}" ${req}>`;
      case 'person': return `<select name="${name}" ${req}><option value=""></option>${ws.data.members.map((m) => `<option value="${esc(m.name)}">${esc(m.name)}</option>`).join('')}</select>`;
      case 'text': return `<textarea name="${name}" rows="4" ${req}></textarea>`;
      default: return `<input type="text" name="${name}" ${req}>`;
    }
  };
  const fields = form.fields.filter((f) => db.database.properties[f.prop]).map((f) => `<div class="q"><label class="qt">${esc(f.question)}${f.required ? ' <b>*</b>' : ''}</label>${f.description ? `<p class="qd">${esc(f.description)}</p>` : ''}${input(f)}</div>`).join('');
  const meta = JSON.stringify({ db: db.id, view: view.id, endpoint, props: Object.fromEntries(form.fields.map((f) => [`f_${f.prop}`, f.prop])) }).replace(/</g, '\\u003c');
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(form.title)}</title>
<style>body{margin:0;background:#f7f6f3;font:16px/1.5 system-ui,"Segoe UI","Malgun Gothic",sans-serif;color:#37352f}main{max-width:640px;margin:40px auto;padding:32px;background:#fff;border-radius:12px;box-shadow:0 2px 12px rgba(0,0,0,.08)}
h1{margin:0 0 8px}.desc{color:#787774;margin:0 0 24px}.q{margin:0 0 20px}.qt{display:block;font-weight:600;margin-bottom:6px}.qt b{color:#d44c47}.qd{margin:0 0 6px;color:#787774;font-size:14px}
input[type=text],input[type=number],input[type=email],input[type=url],input[type=tel],input[type=date],select,textarea{width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid #d3d1cb;border-radius:6px;font:inherit}
.choices label{display:block}button{padding:10px 18px;border:0;border-radius:6px;background:#2383e2;color:#fff;font:inherit;font-weight:600;cursor:pointer}.done{padding:20px;text-align:center}.note{color:#787774;font-size:13px}</style></head>
<body><main id="m"><h1>${esc(form.title)}</h1>${form.description ? `<p class="desc">${esc(form.description)}</p>` : ''}
<form id="f">${fields}<button type="submit">${esc(form.submitLabel || (k ? '제출' : 'Submit'))}</button></form></main>
<script>const META=${meta};const THANKS=${JSON.stringify(form.thanks || (k ? '감사합니다!' : 'Thank you!'))};const SAVE=${JSON.stringify(k ? '앱이 실행 중이 아니어서 답변을 파일로 저장합니다. MyConcept에서 데이터베이스 ⋯ › 폼 응답 가져오기로 불러오세요.' : 'MyConcept is not running, so the answer is saved as a file. Import it with Database ⋯ › Import form answers.')};
document.getElementById('f').addEventListener('submit',async(e)=>{e.preventDefault();const fd=new FormData(e.target);const answers={};for(const [name,prop] of Object.entries(META.props)){const all=fd.getAll(name).filter(v=>v!=='');if(!all.length)continue;const el=e.target.elements[name];answers[prop]=el&&el.length&&el[0]&&el[0].type==='checkbox'?all.join(', '):all.length>1?all.join(', '):all[0];}
const body={format:'myconcept-form-answer',db:META.db,view:META.view,at:new Date().toISOString(),answers};let sent=false;try{const r=await fetch(META.endpoint+'/v1/forms/'+META.db+'/'+META.view,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});sent=r.ok;}catch(err){}
const m=document.getElementById('m');if(!sent){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(body,null,1)],{type:'application/json'}));a.download='form-answer-'+Date.now()+'.json';a.click();m.innerHTML='<div class="done"><h2>'+THANKS+'</h2><p class="note">'+SAVE+'</p></div>';}else m.innerHTML='<div class="done"><h2>'+THANKS+'</h2></div>';});</script></body></html>`;
}

/** Rows from form answer files (the JSON a shared form saved). Returns the number of rows added. */
export function importFormAnswers(ws, dbId, files, { language = 'ko', form = null } = {}) {
  let added = 0;
  ws.change('db.op.formAnswer', () => {
    for (const text of files) {
      let data;
      try { data = JSON.parse(text); } catch { continue; }
      const list = Array.isArray(data) ? data : [data];
      for (const answer of list) {
        if (answer?.format !== 'myconcept-form-answer') continue;
        const db = ws.page(dbId);
        const view = db.database.views.find((v) => v.id === answer.view && v.form) ?? (form ? { form } : db.database.views.find((v) => v.form));
        if (!view) continue;
        const result = submitForm(ws, dbId, view.form, answer.answers ?? {}, { language });
        if (result.ok) added++;
      }
    }
  });
  return added;
}

// ───────────────────────── relations after deletes

/** Drops links to pages that no longer exist (deleted for good) from every relation. Inside a change. */
export function pruneRelations(ws) {
  let changed = 0;
  for (const db of ws.databases()) {
    const relations = orderedProps(db).filter((p) => p.type === 'relation');
    if (!relations.length) continue;
    for (const row of ws.rows(db.id, { includeDeleted: true })) {
      for (const prop of relations) {
        const list = row.props?.[prop.id];
        if (!Array.isArray(list)) continue;
        const kept = list.filter((id) => ws.page(id));
        if (kept.length !== list.length) { ws.touch(row.id).props[prop.id] = kept; changed++; }
      }
    }
  }
  return changed;
}

export { findProp, optionOf, parseDate };
