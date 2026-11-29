// A saved example (Postman "Example"): its name, the request it was made from, and the response — status code,
// headers and body — all editable; mock servers answer with it.
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { createCode } from '../editor/code.js';
import { mountKv } from '../ui/kvtable.js';
import { methodClass } from './request.js';

export function mountExample(host, tab, app) {
  const ex = tab.draft;
  ex.header ??= [];
  const h = app.h;
  const dirty = () => app.markDirty(tab);
  const req = ex.originalRequest ?? { method: 'GET', url: { raw: '' }, header: [] };
  host.innerHTML = `<div class="example-view">
    <div class="view-head"><h2>${icon('example')}<input class="rq-name" data-ex-name value="${h(ex.name)}" spellcheck="false" aria-label="${h(t('example.name'))}" /></h2><span class="grow"></span>
      <button class="button" data-ex-try title="${h(t('example.tryTip'))}">${icon('send')}<span>${h(t('example.try'))}</span></button>
      <button class="button primary" data-ex-save>${icon('save')}<span>${h(t('action.save'))}</span></button></div>
    <div class="example-req"><span class="mbadge ${methodClass(req.method)}">${h(req.method)}</span><span class="mono">${h(typeof req.url === 'string' ? req.url : req.url?.raw ?? '')}</span></div>
    <div class="example-grid">
      <section><h3>${icon('resp-body')}<span>${h(t('example.response'))}</span></h3>
        <div class="tw-line"><label class="row-label">${h(t('example.status'))}</label><input type="number" class="num" data-ex-code value="${h(ex.code ?? 200)}" min="100" max="599" /><input data-ex-status value="${h(ex.status ?? '')}" placeholder="OK" spellcheck="false" />
          <label class="row-label">${h(t('example.language'))}</label><select data-ex-lang>${['json', 'xml', 'html', 'text', 'javascript'].map((l) => `<option ${l === (ex._postman_previewlanguage ?? 'json') ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        <div class="code-host example-body"></div></section>
      <section><h3>${icon('resp-headers')}<span>${h(t('resp.headers'))}</span></h3><div data-ex-headers></div></section>
    </div></div>`;
  const body = createCode(host.querySelector('.example-body'), { value: ex.body ?? '', language: ex._postman_previewlanguage ?? 'json', variables: () => app.variableLookup(tab), variableNames: () => app.variableNames(tab), onChange: (text) => { ex.body = text; dirty(); } });
  const headers = mountKv(host.querySelector('[data-ex-headers]'), { rows: ex.header, onChange: (rows) => { ex.header = rows; dirty(); } });
  const onInput = (e) => {
    const el = e.target;
    if (el.matches('[data-ex-name]')) { ex.name = el.value; dirty(); app.renameTab(tab); }
    if (el.matches('[data-ex-code]')) { ex.code = Number(el.value) || 200; dirty(); }
    if (el.matches('[data-ex-status]')) { ex.status = el.value; dirty(); }
  };
  const onChange = (e) => { if (e.target.matches('[data-ex-lang]')) { ex._postman_previewlanguage = e.target.value; body.setLanguage(e.target.value); dirty(); } };
  const onClick = (e) => {
    if (e.target.closest('[data-ex-save]')) app.saveTab(tab);
    if (e.target.closest('[data-ex-try]')) { const item = app.newRequest({ name: ex.name }); item.request = structuredClone(req); app.newRequestTab('http', { draft: item }); }
  };
  host.addEventListener('input', onInput);
  host.addEventListener('change', onChange);
  host.addEventListener('click', onClick);
  return { search: () => body.search(), refreshVariables: () => body.refreshVariables(), destroy() { body.destroy(); headers.destroy(); host.removeEventListener('input', onInput); host.removeEventListener('change', onChange); host.removeEventListener('click', onClick); } };
}
