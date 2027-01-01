// Long menus in parts: a menu (or submenu) of more than MOST rows gets submenus by subject, so none
// runs down the whole screen. The commands of one subject (SETS) go under its name, in the order of
// the table and only as many as it takes; a long list of plain entries (fonts, functions, a document's
// own styles) is cut into parts named after their first and last entry.
import { t } from '../i18n.js';

/** The rows a menu may have. */
export const MOST = 18;

// [name, icon, members]: command ids; '@glyph' is a submenu known by its icon.
const SETS = [
  // Every view menu: the panels of the window.
  ['panels', 'leftPanel', ['leftPanel', 'rightPanel', 'bottomPanel', 'statusBar', 'app.nextRegion', 'app.prevRegion']],
  // Files.
  ['guard', 'restrictEdit', ['@markFinal', '@restrictEdit', '@versionHistory']],
  ['shareAll', 'shareLink', ['@cloudDrive', '@shareLink']],
  ['newMore', 'template', ['@template', 'pasteNew']],
  ['docFacts', 'docProps', ['docProps', 'docInfo']],
  ['printMore', 'print', ['printBooklet', 'pagePictures']],
  // Word processor.
  ['findMore', 'find', ['findAdvanced', 'findNext', 'findPrev', 'goToPage', 'goTo', 'pdf.findNext', 'pdf.findPrev', 'pdf.findInFiles']],
  ['wording', 'thesaurus', ['hanja', 'hanjaToHangul', 'thesaurus']],
  ['refs', 'toc', ['caption', 'toc', 'tocCustom', 'tocMark', 'figureList', 'markIndex', 'insertIndex', 'updateToc', '@authorities', '@sources']],
  ['texts', 'rubyText', ['@linkBoxes', 'wordArt', 'rubyText', 'encloseChars', 'dateTime', 'textFromFile', 'signatureLine', '@quickParts']],
  ['pageParts', 'pageBreak', ['@coverPage', '@pageBreak', '@hideOnPage', 'columnBreak', 'hrule']],
  ['equations', 'equation', ['equation', 'editEquation', '@woeqMenu', 'symbol', 'sl.equation', 'sl.symbol']],
  ['inks', 'inkgapDraw', ['inkMode', 'inkToText', '@inkgapDraw']],
  ['linksAll', 'link', ['link', 'bookmark', 'crossRef']],
  ['notesAll', 'footnote', ['footnote', 'endnote', 'noteShape']],
  ['objectsAll', 'docChart', ['insertObject', '@docChart', '@masterDoc']],
  ['formsAll', 'controlText', ['@controlText', '@formButton']],
  ['headFields', 'header', ['@header', '@field']],
  ['styleAdmin', 'styles', ['newStyle', 'deleteStyle', 'importStyles', 'modifyStyle', 'updateStyle']],
  ['crops', 'pictureCrop', ['pictureCrop', 'pictureCropShape', 'pictureCropRatio', 'pictureCropFill', 'pictureCropFit']],
  ['embedded', 'openObject', ['openObject', 'objectData', 'playFilm', 'saveFilm']],
  ['rowsIn', 'rowBelow', ['rowAbove', 'rowBelow', 'colLeft', 'colRight']],
  ['tableLook', 'tableStyles', ['tableStyles', 'cellBorders', 'cellOptions', 'tableOptions', 'tableCaption', 'tableProperties']],
  ['cellsJoin', 'mergeCells', ['mergeCells', 'mergeRight', 'mergeDown', 'splitCell']],
  ['cellsAlign', 'cellMiddle', ['cellTop', 'cellMiddle', 'cellBottom']],
  ['rowsOut', 'deleteRow', ['deleteRow', 'deleteCol', 'deleteTable']],
  ['mailLook', 'mailPreview', ['mailPreview', 'mailFirst', 'mailPrev', 'mailNext', 'mailLast']],
  ['changes', 'acceptChange', ['acceptChange', 'rejectChange', 'acceptAll', 'rejectAll', 'nextChange', 'prevChange']],
  ['restrict', 'restrictEditing', ['restrictEditing', 'stopProtection', 'fillMode']],
  ['compares', 'compareDocs', ['compareDocs', 'combineDocs']],
  ['viewKinds', 'viewPrint', ['viewPrint', 'viewWeb', 'viewDraft', 'viewSidePages', 'viewOutline', 'readMode', 'immersiveReader', 'focusMode']],
  // Spreadsheet.
  ['pastes', 'sh.pasteSpecial', ['sh.pasteValues', 'sh.pasteSpecial', 'sh.insertCopied']],
  ['goes', 'sh.goTo', ['sh.goTo', 'sh.goToSpecial', '@shSelectRegion']],
  ['rowsColsIn', 'sh.insertRowBelow', ['sh.insertRowAbove', 'sh.insertRowBelow', 'sh.insertColLeft', 'sh.insertColRight']],
  ['pivots', 'sh.pivot', ['sh.pivot', 'sh.pivotChart', 'sh.recommendedPivots', '@shTblSlicer']],
  ['charts', 'sh.chart', ['sh.chart', 'sh.chartSheet', 'sh.recommendedCharts', '@shSparkLine', 'sh.quickAnalysis']],
  ['pictures', 'picture', ['sh.picture', 'sh.cellPicture', 'sh.camera', 'sh.pasteLinkedPicture', 'sl.picture', 'sl.photoAlbum', 'sl.icons', 'sl.model3d', '@cameraInsert']],
  ['shapesAll', 'shapes', ['@slChangeShape', '@picture', '@bringFront', '@slAlignCenter', '@slDiagram']],
  ['sorts', 'sort', ['sh.sortAsc', 'sh.sortDesc', 'sh.sortCustom']],
  ['filters', 'sh.filter', ['sh.filter', 'sh.clearFilter', 'sh.reapplyFilter', 'sh.advancedFilter']],
  ['validations', 'sh.validation', ['sh.validation', 'sh.clearValidation', 'sh.circleInvalid', 'sh.pickList']],
  ['fills', 'sh.fillSeries', ['sh.flashFill', 'sh.fillSeries', 'sh.customLists']],
  ['totals', 'sh.autoSum', ['sh.autoSum', 'sh.autoAverage', 'sh.autoCount', 'sh.autoMax', 'sh.autoMin']],
  ['cellNames', 'sh.names', ['sh.names', 'sh.defineName', 'sh.pasteName', 'sh.namesFrom', 'sh.applyNames']],
  ['freezes', 'sh.freeze', ['sh.freeze', 'sh.freezeRow', 'sh.freezeCol', 'sh.unfreeze']],
  // Presentation.
  ['slidesNew', 'sl.newSlide', ['sl.newSlide', '@slLayoutContent', 'sl.duplicateSlide', 'sl.fromOutline', 'sl.reuseSlides']],
  ['lines', 'sl.line', ['sl.line', 'sl.arrow', 'sl.connector', 'sl.ink', 'sl.inkToText', '@inkgapDraw']],
  ['tablesNew', 'table', ['sl.table', 'sl.drawTable']],
  ['textBoxes', 'sl.textBox', ['sl.textBox', 'sl.drawText']],
  ['slideParts', 'sl.headerFooter', ['sl.headerFooter', 'sl.slideNumber', 'sl.date', 'sl.dateTime']],
  ['animations', 'sl.animation', ['sl.animation', 'sl.motionPath', 'sl.drawPath', 'sl.animationPane', 'sl.animationPainter', 'sl.removeAnimations']],
  ['exportsAll', 'exportFile', ['sl.exportPictures', 'sl.exportVideo', 'sl.exportGif', 'sl.exportOutline', 'sl.package', 'sl.embedFonts']],
  ['records', 'sl.recordShow', ['sl.rehearse', 'sl.recordShow', 'sl.clearRecording']],
  ['handouts', 'print', ['sl.handouts', 'sl.handoutsToWord', 'sl.printOptions']],
  ['guides', 'sl.guides', ['sl.ruler', 'sl.grid', 'sl.guides', 'sl.addGuide', 'sl.smartGuides', 'sl.gridOptions']],
  ['masters', 'sl.masterView', ['sl.masterView', 'sl.notesMaster', 'sl.handoutMaster']],
  // PDF.
  ['pageText', 'pdf.tool.editText', ['pdf.tool.editText', 'pdf.tool.addText', 'pdf.tool.link', 'pdf.autoLinks']],
  ['marks', 'pdf.tool.highlight', ['pdf.tool.highlight', 'pdf.tool.underline', 'pdf.tool.strikeout', 'pdf.tool.squiggly', 'pdf.tool.caret', 'pdf.tool.replaceText']],
  ['memos', 'pdf.tool.note', ['pdf.tool.note', 'pdf.tool.freeText', 'pdf.tool.callout', 'pdf.tool.attachNote']],
  ['fieldsNew', 'pdf.tool.textField', ['pdf.tool.textField', 'pdf.tool.checkBox', 'pdf.tool.radioButton', 'pdf.tool.dropDown', 'pdf.tool.listBox', 'pdf.tool.pushButton', 'pdf.tool.signatureField']],
  ['headNumbers', 'pdf.pageNumbers', ['pdf.headerFooter', 'pdf.editHeaderFooter', 'pdf.pageNumbers', 'pdf.bates', 'pdf.batesFiles', 'pdf.pageLabels']],
  ['turns', 'pdf.rotateRight', ['pdf.rotateRight', 'pdf.rotateLeft', 'pdf.rotate180']],
  ['pagesIn', 'pdf.insertBlank', ['pdf.insertBlank', 'pdf.insertPdf', 'pdf.insertImages']],
  ['aids', 'app.search', ['@aiPanel', '@macroRun', '@collabPeople', 'app.translate', 'app.search', 'app.keys', 'app.bar']],
  ['protects', 'pdf.protect', ['pdf.protect', 'pdf.protectCert', 'pdf.removeProtection', 'pdf.sanitize']],
  ['captures', 'app.screenshot', ['app.screenshot', 'app.camera', 'app.scan']],
  ['organize', 'pdf.merge', ['pdf.merge', 'pdf.split', 'pdf.extract']],
  ['comparesPdf', 'pdf.compare', ['pdf.compare', 'pdf.compareLook', 'app.compare']],
  ['fileSetup', 'pdf.properties', ['pdf.printSetup', 'pdf.addFont', 'pdf.properties']],
  ['access', 'pdf.access', ['pdf.access', 'pdf.accessFix', '@pdfTagAdd']],
];

const row = (item) => item !== 'sep' && !item.bar && !item.look;
export const rows = (items) => items.filter(row).length;
const idOf = (item) => (item === 'sep' ? '' : item.id ?? (item.items ? `@${item.icon}` : ''));

/** No line first, last or twice. */
const tidy = (items) => items.filter((x, i) => x !== 'sep' || (i > 0 && i < items.length - 1 && items[i - 1] !== 'sep'));

/** One subject's commands under its name, where the first of them was. */
function gather(items, [name, glyph, members]) {
  const mine = items.filter((x) => row(x) && members.includes(idOf(x)));
  if (mine.length < 2) return items;
  const picture = mine.find((x) => x.id === glyph)?.icon ?? (glyph.includes('.') ? mine[0].icon : glyph);
  const one = { label: t(`menu.set.${name}`), icon: picture, inline: false, disabled: mine.every((x) => x.disabled), items: mine };
  return tidy(items.flatMap((x) => (x === mine[0] ? [one] : mine.includes(x) ? [] : [x])));
}

/** A long run of plain entries in parts, "first – last"; the part with the current one is ticked. */
function parts(items) {
  // (Colours are chosen by eye, not by name: they stay together.)
  const plain = (x) => row(x) && !x.items && !x.flag && !x.id;
  let best = [0, 0];
  for (let i = 0, from = 0; i <= items.length; i += 1) if (i === items.length || !plain(items[i])) { if (i - from > best[1] - best[0]) best = [from, i]; from = i + 1; }
  const run = items.slice(...best);
  const others = rows(items) - run.length;
  if (run.length < 8 || others > MOST - 2) return items;
  const count = Math.ceil(run.length / Math.min(MOST, Math.max(12, Math.ceil(run.length / (MOST - others)))));
  if (count > MOST - others) return [...items.slice(0, best[0]), ...bundle(run, MOST - others), ...items.slice(best[1])];
  return [...items.slice(0, best[0]), ...bundle(run, count), ...items.slice(best[1])];
}
function bundle(run, count) {
  const size = run.length / count;
  return Array.from({ length: count }, (_, i) => run.slice(Math.round(i * size), Math.round((i + 1) * size))).map((part) => ({
    label: `${part[0].label} – ${part[part.length - 1].label}`, icon: part[0].icon, inline: false,
    checked: part.some((x) => x.checked !== undefined) ? part.some((x) => x.checked) : undefined,
    items: part,
  }));
}

/** The items with every level at most MOST rows, as far as the subjects and plain lists allow. */
export function foldMenu(items) {
  let list = items;
  for (const set of SETS) { if (rows(list) <= MOST) break; list = gather(list, set); }
  if (rows(list) > MOST) list = parts(list);
  return list.map((x) => (x === 'sep' || x.bar || x.look || !x.items ? x : { ...x, items: foldMenu(x.items) }));
}
