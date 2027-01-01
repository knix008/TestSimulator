// The example drawings: which ones the start page shows, their pictures, and the window with all of them.
import { SAMPLE_GROUPS, sampleInfo } from './core/sample-names.js';
import { normalizeDocument } from './core/format.js';
import { diagramSvg } from './picture.js';
import { openDialog } from '../ui/dialog.js';
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';

const lang = () => (getLanguage() === 'en' ? 'en' : 'ko');

/** The examples on the start page: as many as there are workbooks and presentations. */
export const START_EXAMPLES = [
  'order-flowchart', 'purchase-approval', 'company-org', 'brainstorm-template', 'project-gantt', 'product-roadmap', 'customer-journey', 'swot',
  'library-class', 'shop-database', 'office-network', 'cloud-3tier', 'login-wireframe', 'kanban-board', 'sales-funnel', 'small-office',
];

/** The examples as the start page lists them. */
export const startExamples = () => START_EXAMPLES.map((id) => { const { item } = sampleInfo(id); return { id, name: item.name[lang()], description: item.desc[lang()] }; });

/** An example as a drawing, in the program's language. */
export async function buildExample(id) {
  const { SAMPLE_FILES } = await import('./core/samples.js');
  const { buildTemplate } = await import('./core/templates.js');
  // (One of the examples is a template: brainstorming.)
  const doc = normalizeDocument(SAMPLE_FILES[id] ? SAMPLE_FILES[id](lang()) : buildTemplate('mindmap', { language: lang() }), lang());
  doc.title = sampleInfo(id)?.item.name[lang()] ?? doc.title;
  return doc;
}

const pictures = new Map();
/** The picture of an example (its first page) as an address. */
export async function examplePicture(id) {
  const key = `${lang()}:${id}`;
  if (!pictures.has(key)) {
    const doc = await buildExample(id);
    const page = doc.pages.find((p) => !p.background) ?? doc.pages[0];
    pictures.set(key, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(diagramSvg(doc, page, { transparent: false, padding: 14, language: lang() }).svg)}`);
  }
  return pictures.get(key);
}

/** The window with every example, by group; answers with the drawing chosen, or null. */
export async function galleryDialog({ title = t('diagram.gallery.title') } = {}) {
  let group = SAMPLE_GROUPS[0].id;
  let picked = '';
  let query = '';
  const total = SAMPLE_GROUPS.reduce((n, g) => n + g.items.length, 0);
  const groups = `${SAMPLE_GROUPS.map((g) => `<button type="button" class="${g.id === group ? 'active' : ''}" data-group="${g.id}">${icon(g.icon)}<span>${escapeHtml(g.name[lang()])}</span><small>${g.items.length}</small></button>`).join('')}`;
  const answer = await openDialog({
    id: 'diagram-examples', title, icon: 'diaGallery', width: 980, height: 660,
    body: `<div class="dg-examples"><label class="dg-examples-search nav-field">${icon('search')}<input type="search" placeholder="${escapeHtml(t('diagram.gallery.search', { n: total }))}" aria-label="${escapeHtml(t('diagram.gallery.search', { n: total }))}" spellcheck="false"></label><div class="dg-examples-groups" data-align-column>${groups}</div><div class="dg-examples-grid"></div></div>`,
    buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'ok', label: t('diagram.gallery.ok'), icon: 'check', primary: true }],
    onMount: (box, close) => {
      const grid = box.querySelector('.dg-examples-grid');
      const ok = box.querySelector('[data-dialog-button="ok"]');
      const draw = () => {
        const q = query.trim().toLowerCase();
        const items = q ? SAMPLE_GROUPS.flatMap((g) => g.items).filter((x) => [x.id, x.name.ko, x.name.en, x.desc.ko, x.desc.en].some((s) => s.toLowerCase().includes(q))) : SAMPLE_GROUPS.find((g) => g.id === group).items;
        grid.innerHTML = items.length ? items.map((x) => `<button type="button" class="dg-example ${x.id === picked ? 'active' : ''}" data-example="${x.id}" title="${escapeHtml(x.desc[lang()])}"><span class="dg-example-picture"><img alt=""></span><b>${escapeHtml(x.name[lang()])}</b><span class="dg-example-about">${escapeHtml(x.desc[lang()])}</span></button>`).join('') : `<div class="panel-empty">${icon('info')}<span>${escapeHtml(t('insert.none'))}</span></div>`;
        grid.scrollTop = 0;
        ok.disabled = !picked;
        const waiting = [...grid.querySelectorAll('[data-example]')];
        const next = async () => {
          const tile = waiting.shift();
          if (!tile || !tile.isConnected) return;
          try { tile.querySelector('img').src = await examplePicture(tile.dataset.example); } catch { /* the name says what it is */ }
          setTimeout(next);
        };
        next();
      };
      box.addEventListener('click', (event) => {
        const g = event.target.closest('[data-group]');
        if (g) { group = g.dataset.group; query = ''; box.querySelector('input').value = ''; for (const b of box.querySelectorAll('[data-group]')) b.classList.toggle('active', b === g); draw(); return; }
        const x = event.target.closest('[data-example]');
        if (x) { picked = x.dataset.example; ok.disabled = false; for (const b of grid.querySelectorAll('[data-example]')) b.classList.toggle('active', b === x); }
      });
      box.addEventListener('dblclick', (event) => { const x = event.target.closest('[data-example]'); if (x) { picked = x.dataset.example; close('ok'); } });
      box.querySelector('input').addEventListener('input', (event) => { query = event.target.value; draw(); });
      draw();
    },
  });
  return answer === 'ok' && picked ? buildExample(picked) : null;
}
