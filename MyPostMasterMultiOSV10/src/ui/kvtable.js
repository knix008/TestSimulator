// The key–value table of Postman (query params, path variables, headers, form data, cookies, variables):
// a check box per row, key, value, description (and for form data a Text/File type, file chooser, content type),
// an empty row at the end that becomes a new row when typed into, drag to reorder, delete, "Bulk edit" (one
// `key:value` per line, `//` in front = disabled). The table keeps its own DOM and redraws only when rows are added
// or removed, so typing never loses the caret.
import { icon } from '../icons.js';
import { t } from '../i18n.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function rowsToBulk(rows, { sep = ':' } = {}) {
  return rows.filter((r) => r.key || r.value).map((r) => `${r.disabled ? '//' : ''}${r.key}${sep}${r.value ?? ''}`).join('\n');
}
export function bulkToRows(text, { sep = ':' } = {}) {
  return String(text ?? '').split(/\r?\n/).filter((l) => l.trim()).map((line) => {
    const disabled = /^\s*\/\//.test(line);
    const body = line.replace(/^\s*\/\/\s?/, '');
    const i = body.indexOf(sep);
    return { key: (i < 0 ? body : body.slice(0, i)).trim(), value: i < 0 ? '' : body.slice(i + sep.length).trimStart(), disabled };
  });
}

/**
 * mountKv(host, { rows, columns: ['key','value','description'] + 'type' (form data) + 'contentType' + 'initial' + 'current' + 'secret',
 *   onChange(rows), readOnly, keyPlaceholder, valuePlaceholder, bulk: true, fixedKeys (path variables: keys not editable, no add),
 *   chooseFile(row) → Promise<src|null> (form data), fileName(src), suggestKeys: string[] (headers), suggestValues(key) → string[],
 *   lookup(name) → { value, scope } | null (variable hints), secretToggle })
 * → { setRows(rows), rows(), destroy() }
 */
export function mountKv(host, opts) {
  let rows = (opts.rows ?? []).map((r) => ({ ...r }));
  let bulk = false;
  const cols = opts.columns ?? ['key', 'value', 'description'];
  const fixed = Boolean(opts.fixedKeys);
  const listId = `kv-keys-${Math.random().toString(36).slice(2)}`;

  const emit = () => opts.onChange?.(rows.map((r) => ({ ...r })));
  const placeholderRow = () => ({ key: '', value: '', description: '', disabled: false, ...(cols.includes('type') ? { type: 'text' } : {}) });

  function cell(r, i, col) {
    const ro = opts.readOnly ? 'readonly' : '';
    const last = i === rows.length;
    switch (col) {
      case 'key': return `<td class="kv-key"><input data-kv="key" data-i="${i}" value="${esc(r.key)}" placeholder="${esc(last ? opts.keyPlaceholder ?? t('kv.key') : '')}" ${fixed ? 'readonly' : ro} spellcheck="false" ${opts.suggestKeys ? `list="${listId}"` : ''} aria-label="${esc(t('kv.key'))}" /></td>`;
      case 'type': return `<td class="kv-type"><select data-kv="type" data-i="${i}" aria-label="${esc(t('kv.type'))}" ${ro ? 'disabled' : ''}><option value="text" ${r.type !== 'file' ? 'selected' : ''}>${esc(t('kv.text'))}</option><option value="file" ${r.type === 'file' ? 'selected' : ''}>${esc(t('kv.file'))}</option></select></td>`;
      case 'value': {
        if (r.type === 'file') {
          const files = [].concat(r.src ?? []).filter(Boolean);
          return `<td class="kv-value kv-file"><button class="small-button" data-kv-file="${i}" ${ro ? 'disabled' : ''} title="${esc(t('kv.chooseFiles'))}">${icon('folderOpen')}<span>${esc(files.length ? files.map((s) => opts.fileName?.(s) ?? s).join(', ') : t('kv.chooseFiles'))}</span></button>${files.length ? `<button class="icon-button" data-kv-file-clear="${i}" title="${esc(t('kv.clearFiles'))}">${icon('close')}</button>` : ''}</td>`;
        }
        const secret = r.type === 'secret' && !r._show;
        return `<td class="kv-value"><input data-kv="value" data-i="${i}" type="${secret ? 'password' : 'text'}" value="${esc(r.value)}" placeholder="${esc(last ? opts.valuePlaceholder ?? t('kv.value') : '')}" ${ro} spellcheck="false" aria-label="${esc(t('kv.value'))}" autocomplete="off" />${hint(r)}</td>`;
      }
      case 'initial': return `<td class="kv-value"><input data-kv="initial" data-i="${i}" type="${r.type === 'secret' && !r._show ? 'password' : 'text'}" value="${esc(r.initial)}" placeholder="${esc(last ? t('kv.initial') : '')}" ${ro} spellcheck="false" autocomplete="off" aria-label="${esc(t('kv.initial'))}" /></td>`;
      case 'current': return `<td class="kv-value"><input data-kv="value" data-i="${i}" type="${r.type === 'secret' && !r._show ? 'password' : 'text'}" value="${esc(r.value)}" placeholder="${esc(last ? t('kv.current') : '')}" ${ro} spellcheck="false" autocomplete="off" aria-label="${esc(t('kv.current'))}" /></td>`;
      case 'secret': return `<td class="kv-secret"><select data-kv="type" data-i="${i}" aria-label="${esc(t('kv.varType'))}" ${ro ? 'disabled' : ''}><option value="default" ${r.type !== 'secret' ? 'selected' : ''}>${esc(t('kv.default'))}</option><option value="secret" ${r.type === 'secret' ? 'selected' : ''}>${esc(t('kv.secret'))}</option></select>${r.type === 'secret' && !last ? `<button class="icon-button" data-kv-show="${i}" title="${esc(t('kv.show'))}">${icon(r._show ? 'eyeOff' : 'eye')}</button>` : ''}</td>`;
      case 'contentType': return `<td class="kv-ct"><input data-kv="contentType" data-i="${i}" value="${esc(r.contentType)}" placeholder="${esc(last ? 'Auto' : '')}" ${ro} spellcheck="false" aria-label="Content-Type" /></td>`;
      case 'description': return `<td class="kv-desc"><input data-kv="description" data-i="${i}" value="${esc(r.description)}" placeholder="${esc(last ? t('kv.description') : '')}" ${ro} spellcheck="false" aria-label="${esc(t('kv.description'))}" /></td>`;
      default: return '<td></td>';
    }
  }
  function hint(r) {
    const m = /\{\{([^{}]+)\}\}/.exec(String(r.value ?? ''));
    if (!m || !opts.lookup) return '';
    const name = m[1].trim();
    if (name.startsWith('$')) return '';
    const info = opts.lookup(name);
    return `<span class="kv-var ${info ? 'ok' : 'bad'}" title="${esc(info ? `${name} = ${info.value} (${info.scope})` : t('vars.unresolved', { name }))}">${icon(info ? 'variable' : 'warning')}</span>`;
  }

  function draw() {
    const heads = cols.map((c) => `<th class="kv-h-${c}">${esc(t(`kv.${c}`))}</th>`).join('');
    const body = [...rows, ...(fixed || opts.readOnly ? [] : [placeholderRow()])].map((r, i) => {
      const last = i === rows.length;
      return `<tr class="${r.disabled ? 'off' : ''} ${last ? 'kv-new' : ''}" data-row="${i}" ${!last && !opts.readOnly && !fixed ? 'draggable="true"' : ''}>
        <td class="kv-check">${last ? '' : `<input type="checkbox" data-kv-on="${i}" ${r.disabled ? '' : 'checked'} ${opts.readOnly ? 'disabled' : ''} aria-label="${esc(t('kv.enabled'))}" />`}</td>
        ${cols.map((c) => cell(r, i, c)).join('')}
        <td class="kv-act">${last || opts.readOnly || fixed ? '' : `<button class="icon-button" data-kv-del="${i}" title="${esc(t('kv.delete'))}" aria-label="${esc(t('kv.delete'))}">${icon('trash')}</button>`}</td></tr>`;
    }).join('');
    const enabled = rows.filter((r) => !r.disabled).length;
    const tools = `<div class="kv-tools">${opts.title ? `<span class="kv-title">${esc(opts.title)}</span>` : ''}<span class="grow"></span>
      ${opts.bulk !== false && !opts.readOnly && !fixed ? `<button class="small-button" data-kv-bulk title="${esc(t(bulk ? 'kv.keyValue' : 'kv.bulk'))}">${icon(bulk ? 'table' : 'bulkEdit')}<span>${esc(t(bulk ? 'kv.keyValue' : 'kv.bulk'))}</span></button>` : ''}</div>`;
    if (bulk) {
      host.innerHTML = `${tools}<textarea class="kv-bulk" data-kv-bulktext spellcheck="false" placeholder="${esc(t('kv.bulkHint'))}">${esc(rowsToBulk(rows))}</textarea>`;
      return;
    }
    host.innerHTML = `${tools}<table class="kv-table kv-cols-${cols.length}"><thead><tr><th class="kv-check">${rows.length && !opts.readOnly ? `<input type="checkbox" data-kv-all ${enabled === rows.length ? 'checked' : ''} aria-label="${esc(t('kv.all'))}" />` : ''}</th>${heads}<th class="kv-act"></th></tr></thead><tbody>${body}</tbody></table>
      ${opts.suggestKeys ? `<datalist id="${listId}">${opts.suggestKeys.map((k) => `<option value="${esc(k)}"></option>`).join('')}</datalist>` : ''}`;
  }

  const onInput = (e) => {
    const el = e.target;
    if (el.matches('[data-kv-bulktext]')) { rows = bulkToRows(el.value); emit(); return; }
    const field = el.dataset.kv;
    if (!field) return;
    const i = Number(el.dataset.i);
    if (i === rows.length) {
      // typing into the empty row makes it a row; the table grows by one without losing the caret
      rows.push({ ...placeholderRow(), [field]: el.type === 'checkbox' ? el.checked : el.value });
      emit();
      const pos = el.selectionStart;
      draw();
      const again = host.querySelector(`[data-kv="${field}"][data-i="${i}"]`);
      again?.focus();
      try { again?.setSelectionRange(pos, pos); } catch { /* select */ }
      return;
    }
    rows[i][field] = el.value;
    if (field === 'type') { if (el.value !== 'file') delete rows[i].src; draw(); }
    emit();
    if (field === 'value' && opts.lookup) { const td = el.closest('td'); td.querySelector('.kv-var')?.remove(); td.insertAdjacentHTML('beforeend', hint(rows[i])); }
  };
  const onClick = async (e) => {
    const el = e.target;
    const del = el.closest('[data-kv-del]');
    if (del) { rows.splice(Number(del.dataset.kvDel), 1); emit(); draw(); return; }
    if (el.closest('[data-kv-bulk]')) { bulk = !bulk; draw(); if (bulk) host.querySelector('textarea')?.focus(); return; }
    const show = el.closest('[data-kv-show]');
    if (show) { const r = rows[Number(show.dataset.kvShow)]; r._show = !r._show; draw(); return; }
    const file = el.closest('[data-kv-file]');
    if (file) { const i = Number(file.dataset.kvFile); const src = await opts.chooseFile?.(rows[i]); if (src) { rows[i].src = src; emit(); draw(); } return; }
    const clear = el.closest('[data-kv-file-clear]');
    if (clear) { delete rows[Number(clear.dataset.kvFileClear)].src; emit(); draw(); }
  };
  const onChange = (e) => {
    const el = e.target;
    if (el.matches('[data-kv-on]')) { rows[Number(el.dataset.kvOn)].disabled = !el.checked; emit(); el.closest('tr').classList.toggle('off', !el.checked); syncAll(); return; }
    if (el.matches('[data-kv-all]')) { for (const r of rows) r.disabled = !el.checked; emit(); draw(); return; }
    if (el.matches('select[data-kv]')) onInput(e);
  };
  const syncAll = () => { const all = host.querySelector('[data-kv-all]'); if (all) all.checked = rows.every((r) => !r.disabled); };
  // drag to reorder
  let dragFrom = null;
  const onDragStart = (e) => { const tr = e.target.closest?.('tr[data-row]'); if (!tr || e.target.matches?.('input')) return; dragFrom = Number(tr.dataset.row); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/x-mypm-kv', String(dragFrom)); };
  const onDragOver = (e) => { if (dragFrom != null) { e.preventDefault(); } };
  const onDrop = (e) => {
    const tr = e.target.closest?.('tr[data-row]');
    if (dragFrom == null || !tr) return;
    e.preventDefault();
    const to = Math.min(rows.length - 1, Number(tr.dataset.row));
    const [r] = rows.splice(dragFrom, 1);
    rows.splice(to, 0, r);
    dragFrom = null;
    emit();
    draw();
  };
  host.classList.add('kv-host');
  host.addEventListener('input', onInput);
  host.addEventListener('click', onClick);
  host.addEventListener('change', onChange);
  host.addEventListener('dragstart', onDragStart);
  host.addEventListener('dragover', onDragOver);
  host.addEventListener('drop', onDrop);
  draw();
  return {
    setRows(next) { rows = (next ?? []).map((r) => ({ ...r })); if (!host.contains(document.activeElement)) draw(); else if (rows.length + 1 !== host.querySelectorAll('tbody tr').length) draw(); },
    redraw: draw,
    rows: () => rows.map((r) => ({ ...r })),
    destroy() { host.removeEventListener('input', onInput); host.removeEventListener('click', onClick); host.removeEventListener('change', onChange); host.innerHTML = ''; },
  };
}

/** Header names for completion (Postman's list). */
export const COMMON_HEADERS = ['Accept', 'Accept-Charset', 'Accept-Encoding', 'Accept-Language', 'Access-Control-Request-Headers', 'Access-Control-Request-Method', 'Authorization', 'Cache-Control', 'Connection', 'Content-Disposition', 'Content-Encoding', 'Content-Language', 'Content-Length', 'Content-MD5', 'Content-Type', 'Cookie', 'Date', 'DNT', 'Expect', 'Forwarded', 'From', 'Host', 'If-Match', 'If-Modified-Since', 'If-None-Match', 'If-Range', 'If-Unmodified-Since', 'Keep-Alive', 'Max-Forwards', 'Origin', 'Pragma', 'Prefer', 'Proxy-Authorization', 'Range', 'Referer', 'TE', 'Upgrade', 'User-Agent', 'Via', 'Warning', 'X-Api-Key', 'X-Correlation-ID', 'X-CSRF-Token', 'X-Forwarded-For', 'X-Forwarded-Host', 'X-Forwarded-Proto', 'X-HTTP-Method-Override', 'X-Request-ID', 'X-Requested-With'];
export const COMMON_VALUES = {
  'content-type': ['application/json', 'application/xml', 'application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain', 'text/html', 'text/xml', 'application/javascript', 'application/octet-stream', 'application/graphql', 'application/soap+xml', 'application/merge-patch+json', 'application/json-patch+json'],
  accept: ['*/*', 'application/json', 'application/xml', 'text/html', 'text/plain', 'application/hal+json', 'text/event-stream'],
  'accept-encoding': ['gzip, deflate, br', 'gzip', 'identity'],
  'cache-control': ['no-cache', 'no-store', 'max-age=0'],
  authorization: ['Bearer {{token}}', 'Basic '],
  connection: ['keep-alive', 'close'],
};
