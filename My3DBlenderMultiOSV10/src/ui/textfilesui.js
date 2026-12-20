// Texts that are files outside: opened, read again, saved, and what to do when the file has changed under them.
import { activeText } from '../core/textbufferops.js';
import { register } from '../core/ops.js';
import { bool, choice } from '../core/opprops.js';
import { newId } from '../core/doc.js';
import { isTauri, openTextFile, readTextFile, saveTextFile } from '../platform/native.js';
import { realPath } from '../platform/treefiles.js';
import { showError } from './dialogs.js';
import { t } from './i18n.js';

const KINDS = [{ name: 'Text', extensions: ['py', 'js', 'txt', 'osl', 'glsl', 'json', 'md', 'csv'] }, { name: '*', extensions: ['*'] }];
/** Where a text's file is; as it is said while the project has no place. */
const placeOf = (path) => { try { return realPath(path); } catch { return path; } };
const plain = (text) => text.replace(/\r\n?/g, '\n');

export function registerTextFileOps(app) {
  const now = () => activeText(app.doc);
  const op = (id, en, ko, icon, exec, props = [], more = {}) => register({ id: `text.${id}`, en, ko, icon, undo: false, props, exec: (_, p) => (exec(p) === false ? 'CANCELLED' : undefined), ...more });
  const wrong = (error) => showError(t('The text file could not be used', '텍스트 파일을 쓸 수 없습니다'), error?.message ?? error);
  const settle = (text) => { app.textFiles.settle(text); delete text.ignored; app.invalidate(); };
  /** Puts what a file holds into a text of the document, the one that is that file already if there is one. */
  app.addTextFile = (file, internal = false) => {
    const body = plain(file.text);
    let text = isTauri && !internal ? app.doc.texts.find((x) => x.path && placeOf(x.path) === file.path) : null;
    if (text) Object.assign(text, { body, disk: body }); else {
      const taken = new Set(app.doc.texts.map((x) => x.name));
      let name = file.name;
      for (let i = 1; taken.has(name); i++) name = `${file.name}.${String(i).padStart(3, '0')}`;
      text = { id: newId('text'), name, body, language: /\.js$/i.test(file.name) ? 'javascript' : 'python', ...(isTauri && !internal ? { path: file.path, disk: body } : {}) };
      app.doc.texts.push(text);
    }
    text.anchor = 0; text.caret = 0;
    app.doc.activeText = text.id;
    settle(text);
    app.commit(t('Open Text', '텍스트 열기'));
    return text;
  };
  const write = async (text, anew) => {
    try {
      const target = await saveTextFile(text.path?.split(/[\\/]/).pop() ?? (/\.\w+$/.test(text.name) ? text.name : `${text.name}.${text.language === 'javascript' ? 'js' : 'py'}`), text.body, KINDS, anew || !text.path ? null : realPath(text.path));
      if (!target) return;
      if (isTauri) { text.path = target; text.name = target.split(/[\\/]/).pop(); text.disk = text.body; }
      settle(text);
      app.commitSelection();
      app.status(t(`Saved ${text.name}`, `${text.name} 저장 완료`));
    } catch (error) { wrong(error); }
  };
  const reload = async (text) => { try { const file = await readTextFile(realPath(text.path)); text.body = plain(file.text); text.disk = text.body; text.anchor = Math.min(text.anchor ?? 0, text.body.length); text.caret = Math.min(text.caret ?? 0, text.body.length); settle(text); app.commit(t('Reload Text', '텍스트 다시 읽기')); } catch (error) { wrong(error); } };
  const outside = { poll: () => Boolean(now()?.path) && isTauri };
  op('open', 'Open Text', '텍스트 열기', 'open', (p) => { openTextFile(KINDS).then((file) => { if (file) app.addTextFile(file, p.internal); }).catch(wrong); }, [bool('internal', 'Make Internal', '내부 텍스트로')]);
  op('reload', 'Reload', '다시 읽기', 'reset', () => { reload(now()); }, [], outside);
  op('save', 'Save', '저장', 'save', () => { write(now(), false); }, [], { poll: () => Boolean(now()) });
  op('save_as', 'Save As', '다른 이름으로 저장', 'save', () => { write(now(), true); }, [], { poll: () => Boolean(now()) });
  op('resolve_conflict', 'Resolve Conflict', '바뀐 파일 처리', 'data', (p) => {
    const text = now();
    if (p.resolution === 'RELOAD') reload(text);
    else if (p.resolution === 'SAVE') write(text, false);
    else if (p.resolution === 'MAKE_INTERNAL') { delete text.path; delete text.disk; settle(text); app.commit(t('Make Internal', '내부 텍스트로')); } else readTextFile(placeOf(text.path)).then((file) => { settle(text); text.ignored = file.text; app.invalidate(); }).catch(() => { settle(text); text.ignored = ''; });
    return true;
  }, [choice('resolution', 'Resolution', '처리', 'IGNORE', ['IGNORE', 'RELOAD', 'SAVE', 'MAKE_INTERNAL'])], { poll: () => Boolean(now()?.path) });
}
