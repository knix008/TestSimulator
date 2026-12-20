// Files of the spreadsheet: text written as asked (separator, encoding, quotes) and the workbook's password.
import { bodyDialog, formRow, formRows, opt } from '../office/common.js';
import { formDialog } from '../ui/dialog.js';
import { LOCKABLE } from '../office/lock.js';
import { t } from '../i18n.js';

const SEPARATORS = [['comma', ','], ['tab', '\t'], ['semicolon', ';'], ['space', ' '], ['pipe', '|']];
const ENCODINGS = [['utf-8-bom', 'UTF-8 (BOM)'], ['utf-8', 'UTF-8'], ['utf-16', 'UTF-16'], ['euc-kr', 'EUC-KR / CP949'], ['shift_jis', 'Shift_JIS'], ['gbk', 'GBK'], ['big5', 'Big5'], ['windows-1252', 'Windows-1252']];
const toggle = (id, on) => `<label class="switch-wrap"><input type="checkbox" data-tx="${id}" ${on ? 'checked' : ''}/><span class="switch"></span></label>`;

export function filesPart({ app, ed, S, C }) {
  /** File → Save as text: how the active sheet (or every sheet, a file each) is written. */
  async function saveText() {
    const e = ed();
    const v = await bodyDialog({
      title: t('sheet.f.saveText'), glyph: 'shSaveText', width: 460,
      body: formRows([
        formRow('columnLine', t('sheet.f.separator'), `<select data-tx="sep">${SEPARATORS.map(([id]) => opt(id, t(`sheet.f.sep.${id}`), 'comma')).join('')}${opt('own', t('sheet.f.sep.own'), '')}</select>`),
        formRow('textTool', t('sheet.f.sep.own'), '<input type="text" maxlength="3" data-tx="own" value="" disabled/>'),
        formRow('globe', t('sheet.f.encoding'), `<select data-tx="encoding">${ENCODINGS.map(([id, name]) => opt(id, name, 'utf-8-bom')).join('')}</select>`),
        formRow('shFunction', t('sheet.f.content'), `<select data-tx="content">${['shown', 'values', 'formulas'].map((id) => opt(id, t(`sheet.f.content.${id}`), 'shown')).join('')}</select>`),
        formRow('textStyle', t('sheet.f.quoteAll'), toggle('quoteAll', false)),
        formRow('lineSpacing', t('sheet.f.lf'), toggle('lf', false)),
        formRow('shMiscImportBook', t('sheet.f.allSheets'), toggle('all', false)),
      ], 170),
      onMount: (box) => {
        const sep = box.querySelector('[data-tx="sep"]');
        sep.addEventListener('change', () => { box.querySelector('[data-tx="own"]').disabled = sep.value !== 'own'; });
      },
      read: (box) => {
        const g = (id) => box.querySelector(`[data-tx="${id}"]`);
        const sep = g('sep').value === 'own' ? g('own').value : SEPARATORS.find(([id]) => id === g('sep').value)[1];
        if (!sep) { app.notify('warning', t('sheet.f.noSeparator')); g('own').focus(); return null; }
        return { all: g('all').checked, text: { sep, encoding: g('encoding').value, values: g('content').value === 'values', formulas: g('content').value === 'formulas', quoteAll: g('quoteAll').checked, lf: g('lf').checked } };
      },
    });
    if (!v) return;
    const ext = v.text.sep === ',' ? 'csv' : v.text.sep === '\t' ? 'tsv' : 'txt';
    const stem = (app.activeName() || 'sheet').replace(/\.[^.]+$/, '');
    const sheets = v.all ? e.book.sheets.map((s, i) => [i, s]).filter(([, s]) => !s.hidden) : [[S(), e.sheet]];
    for (const [i, s] of sheets) {
      const data = await app.core('sheet.save', { id: e.id, sheet: i, format: ext, text: v.text });
      const name = `${stem}${v.all ? `-${s.name.replace(/[\\/:*?"<>|]/g, '_')}` : ''}.${ext}`;
      if (!await app.saveBytesAs(name, data, [{ name: ext.toUpperCase(), extensions: [ext] }])) return;
    }
  }

  /** File → Encrypt with password: the next save as .xlsx, .ods or .xls writes a locked file. */
  async function encrypt() {
    const v = await formDialog({ title: t('cmd.encryptDoc'), icon: 'fileLock', note: t('sheet.f.lockNote'), fields: [
      { id: 'password', label: t('encrypt.password'), icon: 'fileLock', type: 'password', value: '', autofocus: true },
      { id: 'confirm', label: t('encrypt.confirm'), icon: 'fileLock', type: 'password', value: '' },
    ] });
    if (!v) return;
    if (v.password !== v.confirm) { app.notify('error', t('encrypt.mismatch')); return; }
    const format = app.lockFile(v.password);
    app.notify('success', v.password ? t(LOCKABLE.includes(format) ? 'encrypt.set' : 'sheet.f.lockOther') : t('encrypt.removed'));
  }

  return {
    commands: {
      'sh.saveText': C('sheet.f.saveTextMenu', 'shSaveText', saveText),
      'sh.printSelection': C('sheet.f.printSelection', 'shPrintSelection', () => app.print({ selection: ed().range })),
      'sh.printBook': C('sheet.f.printBook', 'shPrintBook', () => app.print({ sheets: 'all' }), { enabled: () => Boolean(ed()) && ed().book.sheets.some((s) => !s.hidden) }),
      'sh.encryptBook': C('cmd.encryptDoc', 'fileLock', encrypt, { checked: () => Boolean(app.fileLocked?.()) }),
    },
  };
}
