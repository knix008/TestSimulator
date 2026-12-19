// A new PDF: empty pages of a paper size, or pages made from pictures.
import { H, core } from '../extras/host.js';
import { PAPERS } from '../domain/settings.js';
import { formDialog } from '../ui/dialog.js';
import { t, getLanguage } from '../i18n.js';

/** values { from, paper, landscape, pages } for the checks. → base64, 'pictures' (the app asks for them), null (cancelled) */
export async function newPdf(values = null) {
  const v = values ?? await formDialog({ title: t('cmd.newPdf'), icon: 'pdfFile', width: 460, note: t('newPdf.note'), fields: [
    { id: 'from', label: t('newPdf.from'), icon: 'pdfFile', type: 'select', value: 'blank', options: [['blank', t('newPdf.blank')], ['pictures', t('newPdf.pictures')]] },
    { id: 'paper', label: t('insp.paperSize'), icon: 'paperSize', type: 'select', value: PAPERS[H.settings().paper] ? H.settings().paper : 'a4', options: Object.keys(PAPERS).map((id) => [id, t(`paper.${id}`)]) },
    { id: 'landscape', label: t('newPdf.landscape'), icon: 'orientation', type: 'checkbox', value: false },
    { id: 'pages', label: t('newPdf.pages'), icon: 'pageAdd', type: 'number', value: 1, min: 1, max: 500, step: 1 },
  ] });
  if (!v) return null;
  if (v.from === 'pictures') return 'pictures';
  const [short, long] = PAPERS[v.paper].map((mm) => (mm / 25.4) * 72);
  const [width, height] = v.landscape ? [long, short] : [short, long];
  const count = Math.max(1, Math.min(500, Math.round(v.pages) || 1));
  return core('pdf.compose', { fonts: [], images: [], pages: Array.from({ length: count }, () => ({ width, height, ops: [], links: [] })), outline: [], meta: { title: '', author: H.settings().author ?? '' }, lang: getLanguage() });
}
