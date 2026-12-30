// Macros: the recorded and written ones, one command a line, and how often to run them.
import { openDialog, alertDialog } from '../ui/dialog.js';
import { T } from '../i18n.js';
import { esc, icon, small, options } from './kit.js';

const toText = (list) => list.map((c) => `${c.method} ${JSON.stringify(c.args ?? {})}`).join('\n');
/** The lines as commands; throws with the number of the line that cannot be read. */
export function toCommands(text) {
  return text.split('\n').map((l, i) => [l.trim(), i + 1]).filter(([l]) => l && !l.startsWith('//')).map(([l, i]) => {
    const m = /^([a-z_]+)\s*(\{.*\})?$/.exec(l);
    let args = {};
    try { args = m?.[2] ? JSON.parse(m[2]) : {}; } catch { args = null; }
    if (!m || !args) throw new Error(T(`${i}번째 줄을 읽을 수 없습니다: ${l.slice(0, 80)}`, `Line ${i} cannot be read: ${l.slice(0, 80)}`));
    return { method: m[1], args };
  });
}

export async function macro({ macros, write, commands }, host, { width, height }) {
  const list = structuredClone(macros);
  if (write || !list.length) list.unshift({ name: T(`매크로 ${list.length + 1}`, `Macro ${list.length + 1}`), commands: [] });
  const texts = list.map((m) => toText(m.commands));
  let at = 0; let times = 1; let answer = null;
  const all = () => list.map((m, i) => ({ name: m.name, commands: toCommands(texts[i]) })).filter((m) => m.commands.length);
  await openDialog({
    id: 'macro', title: T('매크로', 'Macros'), icon: 'macroEditor', width, height, className: 'macro-dialog',
    body: `<div class="mw-layout"><aside class="mw-list" data-align-column><div class="mw-items" role="listbox"></div><div class="mw-buttons">${small('data-act="new"', 'plus', T('새 매크로', 'New'))}${small('data-act="delete"', 'trash', T('지우기', 'Delete'))}</div></aside>
      <section class="mw-main"><label class="mw-name">${icon('tag')}<span>${T('이름', 'Name')}</span><input type="text" data-name/></label>
        <textarea class="mw-code" spellcheck="false" aria-label="${T('명령', 'Commands')}" placeholder='insert_text {"text": "안녕하세요"}'></textarea>
        <div class="mw-help"><label>${icon('bookFile')}<span>${T('명령 넣기', 'Add a command')}</span><select data-add><option value="">${T('명령을 고르세요', 'Choose one')}</option>${options('', commands.map((c) => [c.name, `${c.name} — ${c.help}`]))}</select></label>
          <label>${icon('refresh')}<span>${T('되풀이', 'Repeat')}</span><input type="number" data-times min="1" max="1000" value="1"/></label></div>
        <p class="muted mw-hint"></p></section></div>`,
    buttons: [{ id: 'cancel', label: T('취소', 'Cancel'), icon: 'close' }, { id: 'save', label: T('저장', 'Save'), icon: 'save' }, { id: 'run', label: T('저장하고 실행', 'Save and run'), icon: 'play', primary: true }],
    onMount: (box) => {
      const q = (s) => box.querySelector(s);
      const items = () => { q('.mw-items').innerHTML = list.map((m, i) => `<button type="button" class="mw-item ${i === at ? 'on' : ''}" data-item="${i}">${icon('macroEditor')}<span>${esc(m.name)}</span></button>`).join(''); };
      const draw = () => { items(); q('[data-name]').value = list[at]?.name ?? ''; q('.mw-code').value = texts[at] ?? ''; };
      const hint = (name) => { const c = commands.find((x) => x.name === name); q('.mw-hint').textContent = c ? `${c.name}: ${c.help}${c.args ? ` — ${c.args}` : ''}` : T('한 줄에 명령 하나: 이름과 값', 'One command a line: its name and values'); };
      draw(); hint('');
      box.addEventListener('click', (e) => {
        const i = e.target.closest('[data-item]')?.dataset.item;
        if (i) { at = Number(i); draw(); }
        const act = e.target.closest('[data-act]')?.dataset.act;
        if (act === 'new') { list.unshift({ name: T(`매크로 ${list.length + 1}`, `Macro ${list.length + 1}`), commands: [] }); texts.unshift(''); at = 0; draw(); q('.mw-code').focus(); }
        if (act === 'delete') { list.splice(at, 1); texts.splice(at, 1); if (!list.length) { list.push({ name: T('매크로 1', 'Macro 1'), commands: [] }); texts.push(''); } at = Math.min(at, list.length - 1); draw(); }
      });
      box.addEventListener('input', (e) => { if (e.target.matches('[data-name]')) { list[at].name = e.target.value; items(); } if (e.target.matches('.mw-code')) texts[at] = e.target.value; if (e.target.matches('[data-times]')) times = Math.min(1000, Math.max(1, Number(e.target.value) || 1)); });
      box.addEventListener('change', (e) => { if (e.target.matches('[data-add]') && e.target.value) { const code = q('.mw-code'); code.value = `${code.value.replace(/\n?$/, code.value ? '\n' : '')}${e.target.value} {}`; texts[at] = code.value; hint(e.target.value); e.target.value = ''; code.focus(); } if (e.target.matches('[data-times]')) times = Math.min(1000, Math.max(1, Number(e.target.value) || 1)); });
      q('.mw-code').addEventListener('keyup', (e) => { const c = e.target; hint(/^\s*([a-z_]*)/.exec(c.value.slice(c.value.lastIndexOf('\n', c.selectionStart - 1) + 1))[1]); });
    },
    onButton: async (id) => {
      try { const saved = all(); answer = { macros: saved }; if (id === 'run') { const run = toCommands(texts[at]); if (!run.length) return false; Object.assign(answer, { commands: run, times }); } return true; } catch (error) { answer = null; await alertDialog({ title: T('매크로', 'Macros'), message: error.message, error: true }); return false; }
    },
  });
  return answer;
}
