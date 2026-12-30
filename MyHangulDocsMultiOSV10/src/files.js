// What a file is: its picture and the names of the formats.
import { extOf } from './platform/native.js';
import { T } from './i18n.js';

export function fileIcon(path) {
  const e = extOf(path);
  if (['hwp', 'hwpx', 'hwt', 'hwtx', 'hml'].includes(e)) return 'hwpFile';
  if (['docx', 'docm', 'dotx', 'doc', 'rtf', 'odt', 'ott'].includes(e)) return 'wordFile';
  return { pdf: 'pdfFile', md: 'mdFile', markdown: 'mdFile', html: 'htmlFile', htm: 'htmlFile', epub: 'bookFile', csv: 'csvFile', tsv: 'csvFile', png: 'picture', jpg: 'picture' }[e] ?? 'textFile';
}
export const FORMATS = { hwp: () => T('한글 문서', 'HWP document'), hwpx: () => T('한글 표준 문서', 'HWPX document'), docx: () => T('Word 문서', 'Word document'), odt: () => T('OpenDocument 문서', 'OpenDocument text'), rtf: () => T('서식 있는 텍스트', 'Rich text'), html: () => T('웹 문서', 'Web page'), md: () => 'Markdown', txt: () => T('텍스트', 'Plain text'), epub: () => T('전자책', 'E-book'), pdf: () => 'PDF' };
/** The name without its folder and ending. */
export const stem = (name) => String(name).split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
