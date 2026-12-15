// One popup for the small questions a command asks before it starts: "form". The caller gives the
// fields and gets their values back (or null).
//
//   app.popups.open('form', { title, icon, note, ok, okIcon, fields: [
//     { key, type, label, icon, value, show: { otherKey: [values] }, … } ] })
//
// Types: text · password · area (several lines) · number (min, max, step, unit) · select and segments
// (options: [[value, label, icon?]]) · list (options: [[value, title, detail?]], one is chosen) ·
// layouts (options: [[value, label, cells]], drawn) · link (opens `value` outside) · toggle · color · info (label only). `required: true` keeps the button off while the field is empty.
const asText = (value) => String(value ?? '');

function values(h) {
  if (!h.state.draft) h.state.draft = Object.fromEntries((h.P().fields ?? []).filter((f) => f.type !== 'info').map((f) => [f.key, f.value ?? (f.options ? f.options[0]?.[0] : f.type === 'toggle' ? false : f.type === 'number' ? 0 : '')]));
  return h.state.draft;
}
const shown = (f, d) => !f.show || Object.entries(f.show).every(([key, list]) => [].concat(list).some((v) => asText(v) === asText(d[key])));
const complete = (h, d) => (h.P().fields ?? []).every((f) => !f.required || !shown(f, d) || asText(d[f.key]).trim() !== '');
/** A value of an option list keeps its type (numbers stay numbers). */
const optionValue = (f, raw) => { const found = f.options.find(([v]) => asText(v) === raw); return found ? found[0] : raw; };

function control(h, f, d) {
  const e = h.escapeHtml;
  const value = d[f.key];
  switch (f.type) {
    case 'number': return h.numberField(`form:${f.key}`, value, f.min ?? 0, f.max ?? 100, f.step ?? 1, f.unit ?? '', f.label);
    case 'select': return `<select data-video-field="${f.key}" data-icon="${f.icon ?? 'edit'}" aria-label="${e(f.label)}" title="${e(f.label)}">${f.options.map(([v, label, glyph]) => `<option value="${e(v)}" ${glyph ? `data-icon="${glyph}"` : ''} ${asText(v) === asText(value) ? 'selected' : ''}>${e(label)}</option>`).join('')}</select>`;
    case 'segments': return `<span class="segmented" role="radiogroup">${f.options.map(([v, label, glyph, off]) => `<button class="segment ${asText(v) === asText(value) ? 'active' : ''}" role="radio" aria-checked="${asText(v) === asText(value)}" data-video="pick" data-field="${f.key}" data-value="${e(v)}" title="${e(label)}" ${off ? 'disabled' : ''}>${glyph ? h.icon(glyph) : ''}${e(label)}</button>`).join('')}</span>`;
    case 'layouts': return `<span class="form-layouts" role="radiogroup">${f.options.map(([v, label, cells]) => `<button class="form-layout ${asText(v) === asText(value) ? 'active' : ''}" role="radio" aria-checked="${asText(v) === asText(value)}" data-video="pick" data-field="${f.key}" data-value="${e(v)}" title="${e(label)}" aria-label="${e(label)}"><svg viewBox="0 0 48 27" aria-hidden="true">${cells.map(([x, y, w, H]) => `<rect x="${x * 46 + 1.6}" y="${y * 25 + 1.6}" width="${w * 46 - 1.2}" height="${H * 25 - 1.2}" rx="1.5"/>`).join('')}</svg></button>`).join('')}</span>`;
    case 'link': return `<button class="button" data-video="open" data-value="${e(value)}" title="${e(value)}">${h.icon('readerExternal')}${e(f.text ?? new URL(value).host)}</button>`;
    case 'toggle': return `<label class="switch-wrap"><input type="checkbox" data-video-field="${f.key}" ${value ? 'checked' : ''} aria-label="${e(f.label)}" /><span class="switch" aria-hidden="true"></span></label>`;
    case 'color': return `<input type="color" data-video-field="${f.key}" value="${e(value || '#000000')}" aria-label="${e(f.label)}" />`;
    default: return `<input type="${f.type === 'password' ? 'password' : 'text'}" data-video-field="${f.key}" value="${e(value)}" placeholder="${e(f.placeholder)}" aria-label="${e(f.label)}" ${f.type === 'password' ? 'autocomplete="off"' : ''} />`;
  }
}

function field(h, f, d) {
  const e = h.escapeHtml;
  if (f.type === 'info') return `<div class="row muted form-note">${h.icon(f.icon ?? 'info')}<span>${e(f.label)}</span></div>`;
  if (f.type === 'area') return `<textarea class="form-area" rows="${f.rows ?? 5}" data-video-field="${f.key}" placeholder="${e(f.placeholder ?? f.label)}" aria-label="${e(f.label)}">${e(d[f.key])}</textarea>`;
  if (f.type === 'list') return `<div class="form-list" role="radiogroup" aria-label="${e(f.label)}">${f.options.map(([v, title, detail]) => `<button class="form-item ${asText(v) === asText(d[f.key]) ? 'active' : ''}" role="radio" aria-checked="${asText(v) === asText(d[f.key])}" data-video="pick" data-field="${f.key}" data-value="${e(v)}" title="${e(title)}">${h.icon(f.icon ?? 'file')}<span><b>${e(title)}</b>${detail ? `<small>${e(detail)}</small>` : ''}</span></button>`).join('')}</div>`;
  return h.row(f.icon ?? 'edit', f.label, control(h, f, d));
}

const formPopup = {
  primary: 'form-go',
  render(h) {
    const p = h.P();
    const d = values(h);
    const at = h.root.querySelector('.form-list')?.scrollTop ?? 0;
    h.root.innerHTML = h.frame({
      glyph: p.icon ?? 'edit', title: String(p.title ?? '').replace(/…$/, ''),
      body: `<div class="editor form-view">${(p.fields ?? []).filter((f) => shown(f, d)).map((f) => field(h, f, d)).join('')}
        ${p.note ? `<div class="row muted form-note">${h.icon('info')}<span>${h.escapeHtml(p.note)}</span></div>` : ''}</div>`,
      foot: `<span class="grow"></span>${h.button('close', h.t('common.cancel'), 'close')}${h.button('form-go', p.ok ?? h.t('common.ok'), p.okIcon ?? 'check', 'primary', '', `data-video="go" ${complete(h, d) ? '' : 'disabled'}`)}`,
    });
    const list = h.root.querySelector('.form-list');
    if (list) list.scrollTop = at;
    h.fitHeight();
    if (!h.state.focused) { h.state.focused = true; h.root.querySelector('.form-view input[type="text"], .form-view textarea')?.focus(); }
    h.ready();
  },
  click(target, event, h) {
    const d = values(h);
    if (target.dataset.video === 'go') return complete(h, d) ? h.close({ ...d }) : undefined;
    if (target.dataset.video === 'open') return h.native.openExternal(target.dataset.value);
    if (target.dataset.video === 'pick') {
      const f = h.P().fields.find((x) => x.key === target.dataset.field);
      d[f.key] = optionValue(f, target.dataset.value);
      if (f.type === 'list' && event.detail === 2) return h.close({ ...d });
      h.render();
    }
    return undefined;
  },
  input(target, event, h) {
    const f = h.P().fields.find((x) => x.key === target.dataset.videoField);
    if (!f || !['text', 'password', 'area', 'color', undefined].includes(f.type)) return;
    values(h)[f.key] = target.value;
    const go = h.root.querySelector('[data-video="go"]');
    if (go) go.disabled = !complete(h, values(h));
  },
  change(target, event, h) {
    const f = h.P().fields.find((x) => x.key === target.dataset.videoField);
    if (!f) return;
    values(h)[f.key] = f.type === 'toggle' ? target.checked : f.options ? optionValue(f, target.value) : target.value;
    if (f.type === 'toggle' || f.options) h.render();
  },
  stepper(scope, key, value, h) { if (scope === 'form') values(h)[key] = value; },
};

export const FORM_POPUPS = { form: formPopup };
