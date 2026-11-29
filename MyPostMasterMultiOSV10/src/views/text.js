// A read-only text tab (a schema, generated source, a raw dump).
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { createCode } from '../editor/code.js';

export function mountText(host, tab, app) {
  host.innerHTML = `<div class="view-head"><h2>${icon('file')}<span>${app.h(tab.title)}</span></h2><span class="grow"></span><button class="button" data-text-copy>${icon('copy')}<span>${app.h(t('action.copy'))}</span></button></div><div class="code-host view-fill"></div>`;
  const ed = createCode(host.querySelector('.code-host'), { value: tab.text ?? '', language: tab.language ?? 'text', readOnly: true, wrap: false });
  const onClick = (e) => { if (e.target.closest('[data-text-copy]')) app.copyText(tab.text ?? ''); };
  host.addEventListener('click', onClick);
  return { search: () => ed.search(), destroy() { ed.destroy(); host.removeEventListener('click', onClick); } };
}
