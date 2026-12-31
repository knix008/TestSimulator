// What a file is: its picture and the names of the formats.
import { extOf } from './platform/native.js';
import { T } from './i18n.js';

export function fileIcon(path) {
  const e = extOf(path);
  return { tex: 'mdCode', ltx: 'mdCode', bib: 'bookFile', sty: 'embedObject', cls: 'embedObject', tikz: 'pencil', pdf: 'pdfFile', ps: 'print', md: 'mdFile', markdown: 'mdFile', html: 'htmlFile', csv: 'csvFile', tsv: 'csvFile', png: 'picture', jpg: 'picture', jpeg: 'picture', gif: 'picture', svg: 'picture', webp: 'picture', bmp: 'picture', eps: 'picture', zip: 'exportFile', log: 'console' }[e] ?? 'textFile';
}
export const FORMATS = { tex: () => 'LaTeX', bib: () => T('문헌 목록', 'Sources'), pdf: () => 'PDF', ps: () => 'PostScript', eps: () => 'EPS', png: () => T('그림', 'Pictures'), md: () => 'Markdown', docx: () => 'Word', html: () => 'HTML', txt: () => T('텍스트', 'Plain text'), zip: () => T('프로젝트 묶음', 'Project as a ZIP') };
/** The name without its folder and ending. */
export const stem = (name) => String(name).split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
/** The folder of a path within a project ('' at the top), and two parts put together. */
export const folderOf = (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
export const joined = (dir, name) => (dir ? `${dir}/${name}` : name);
/** From one file to another, as LaTeX names it. */
export function tidyPath(path) { const out = []; for (const p of path.split('/')) { if (p === '..') { if (!out.length || out.at(-1) === '..') out.push(p); else out.pop(); } else if (p && p !== '.') out.push(p); } return out.join('/'); }
