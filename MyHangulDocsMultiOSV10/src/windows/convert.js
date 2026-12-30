// Several files from one format to another, one after the other.
import { openDialog } from '../ui/dialog.js';
import { T, said, formatBytes } from '../i18n.js';
import * as native from '../platform/native.js';
import { FORMATS, fileIcon, stem } from '../files.js';
import { esc, icon, small, options, row, recall, remember } from './kit.js';

export async function convert(params, host, { width, height }) {
  const files = []; // { file, name, state, words }
  let format = recall('convertTo', 'pdf'); let folder = ''; let running = false; let box = null;
  const draw = () => {
    box.querySelector('.cv-list').innerHTML = files.length ? files.map((f, i) => `<div class="cv-file ${f.state ?? ''}">${icon(fileIcon(f.name))}<span class="cv-name" title="${esc(f.name)}">${esc(f.name)}</span><span class="cv-words" title="${esc(f.words ?? '')}">${f.state ? icon({ ok: 'check', bad: 'warning', now: 'refresh' }[f.state], 'icon tiny') : ''}${esc(f.words ?? '')}</span><button type="button" class="tool icon-only" data-off="${i}" title="${T('빼기', 'Remove')}">${icon('close')}</button></div>`).join('') : `<div class="panel-empty">${icon('folderOpen')}<span>${T('변환할 파일을 넣으세요. 이 목록에 끌어다 놓아도 됩니다.', 'Add the files to convert, or drop them on this list.')}</span></div>`;
    box.querySelector('.popup-foot [data-dialog-button="ok"]').disabled = running || !files.length;
    const f = box.querySelector('.cv-folder'); if (f) f.textContent = folder || T('원래 파일과 같은 폴더', 'Beside each file');
  };
  const add = (list) => { for (const file of list) files.push({ file, name: file.file?.name ?? native.baseName(file.path) }); draw(); };
  await openDialog({
    id: 'convert', title: T('여러 파일 변환', 'Convert files'), icon: 'convertKind', width, height, className: 'convert-dialog',
    body: `<div class="cv-layout"><div class="cv-head">${small('data-act="add"', 'plus', T('파일 넣기', 'Add files'))}${small('data-act="clear"', 'trash', T('목록 비우기', 'Clear the list'))}<span class="grow"></span></div><div class="cv-list"></div>
      <div class="form-rows" style="--label-col: 130px">${row('convertKind', T('바꿀 형식', 'Convert to'), `<select data-format>${options(format, Object.entries(FORMATS).map(([id, name]) => [id, `${id.toUpperCase()} — ${name()}`]))}</select>`)}
      ${native.desktop ? row('folderOpen', T('저장할 폴더', 'Folder'), `<span class="settings-inline"><span class="cv-folder"></span>${small('data-act="folder"', 'folderOpen', T('고르기', 'Choose'))}</span>`) : ''}</div></div>`,
    buttons: [{ id: 'cancel', label: T('닫기', 'Close'), icon: 'close' }, { id: 'ok', label: T('변환', 'Convert'), icon: 'convertKind', primary: true }],
    onMount: (el) => {
      box = el; draw();
      box.addEventListener('click', async (e) => {
        if (running) return;
        const off = e.target.closest('[data-off]')?.dataset.off;
        if (off) { files.splice(Number(off), 1); draw(); }
        const act = e.target.closest('[data-act]')?.dataset.act;
        if (act === 'add') add(await native.chooseFiles([{ name: T('문서', 'Documents'), extensions: native.OPEN_EXTENSIONS }], { multiple: true }));
        if (act === 'clear') { files.length = 0; draw(); }
        if (act === 'folder') { folder = await native.chooseFolder() ?? folder; draw(); }
      });
      box.addEventListener('change', (e) => { if (e.target.matches('[data-format]')) { format = e.target.value; remember('convertTo', format); for (const f of files) { f.state = ''; f.words = ''; } draw(); } });
      const list = box.querySelector('.cv-list');
      list.addEventListener('dragover', (e) => e.preventDefault());
      list.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); if (!running) add([...e.dataTransfer.files].map((file) => ({ file }))); });
    },
    onButton: async () => {
      running = true;
      for (const f of files) {
        f.state = 'now'; f.words = T('변환하는 중…', 'Converting…'); draw();
        await new Promise((done) => { setTimeout(done, 15); });
        try {
          const { name, bytes } = await native.openBytes(f.file);
          const { data } = await host.engine('convert', { name, format }, bytes);
          let to = `${stem(name)}.${format}`;
          if (native.desktop) {
            const dir = folder || native.dirOf(f.file.path); const sep = dir.includes('\\') ? '\\' : '/';
            // Nothing that is there already is written over.
            for (let i = 2; (await native.pathsExist([`${dir}${sep}${to}`]))[0]; i += 1) to = `${stem(name)} (${i}).${format}`;
            await native.writeBytes({ path: `${dir}${sep}${to}` }, data, format, 'export');
          } else native.download(to, data);
          f.state = 'ok'; f.words = `${to} · ${formatBytes(data.length)}`;
        } catch (error) { f.state = 'bad'; f.words = said(error); }
        draw();
      }
      running = false; draw();
      return false;
    },
  });
  return null;
}
