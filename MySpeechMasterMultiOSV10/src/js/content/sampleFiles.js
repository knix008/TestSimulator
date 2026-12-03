// The sample presentations are real .spch files in /samples (project root; scripts/make-samples.mjs
// writes them from the generators in samples.js). The app reads only these files:
//   samples/index.json                    catalogue (id, category, titles, descriptions, size, files, thumbnails)
//   samples/<id>.<ko|en>.spch             the documents
//   samples/thumbs/<id>.<ko|en>.png       first-slide thumbnails
// Web: server.js serves /samples from the root folder, dist-web gets a copy (scripts/build-web.mjs).
// Desktop: src-tauri/build.rs links /samples into frontend-extra/samples, embedded at ./samples.
// Opening a sample makes an untitled copy in a new tab (never bound to the sample file).
import { getLang } from '../core/i18n.js';
import { uid } from '../core/util.js';

export const SAMPLES_BASE = new URL('../../samples/', import.meta.url).href;
export const sampleUrl = (rel) => new URL(rel, SAMPLES_BASE).href;

let indexPromise = null;
/** The catalogue: { categories, samples: [{ id, cat, ko, en, descKo, descEn, size, width, height, slides, files, thumbs }] }. */
export function loadSampleIndex() {
  if (!indexPromise) {
    indexPromise = fetch(sampleUrl('index.json'), { cache: 'no-cache' })
      .then((r) => { if (!r.ok) throw new Error(`samples/index.json: HTTP ${r.status}`); return r.json(); })
      .then((ix) => { for (const s of ix.samples) s.sample = true; return ix; })
      .catch((e) => { indexPromise = null; throw e; });
  }
  return indexPromise;
}
/** The sample list (empty when the folder is missing, so the start page still draws). */
export async function sampleList() {
  try { return (await loadSampleIndex()).samples; } catch (e) { console.warn(e); return []; }
}

const pick = (map, lang) => map?.[lang] || map?.en || Object.values(map || {})[0];
export const sampleFileUrl = (item, lang = getLang()) => sampleUrl(pick(item.files, lang));
export const sampleThumbUrl = (item, lang = getLang()) => sampleUrl(pick(item.thumbs, lang));

/** The sample file's bytes. */
export async function fetchSampleBytes(item, lang = getLang()) {
  const r = await fetch(sampleFileUrl(item, lang));
  if (!r.ok) throw new Error(`${pick(item.files, lang)}: HTTP ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}

/** The sample as { doc, media } — a fresh copy (new id, today's dates, the title in the language). */
export async function readSample(item, lang = getLang()) {
  const [P, D, F] = await Promise.all([import('../io/platform.js'), import('../io/document.js'), import('../io/formats.js')]);
  const bundle = await P.openDocumentBytes(await fetchSampleBytes(item, lang), pick(item.files, lang));
  const { doc, media } = D.bundleToDoc(bundle);
  F.takeSource(doc);
  const now = new Date().toISOString();
  doc.id = uid('d');
  doc.created = now;
  doc.modified = now;
  doc.title = (lang === 'ko' ? item.ko : item.en) || doc.title;
  return { doc, media };
}

/** Open the sample in a new tab as an untitled copy (Save asks where to save it). */
export async function openSample(item, lang = getLang()) {
  try {
    const { doc, media } = await readSample(item, lang);
    const { loadIntoTab } = await import('../io/files.js');
    await loadIntoTab(doc, { origin: 'built', media });
    return true;
  } catch (e) {
    const [{ alertBox }, { t }] = await Promise.all([import('../editor/dialogs.js'), import('../core/i18n.js')]);
    alertBox(t('msg.openFailed', { msg: e.message || e }), { kind: 'error', detail: pick(item.files, lang) });
    return false;
  }
}
