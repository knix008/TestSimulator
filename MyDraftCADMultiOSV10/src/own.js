// What the user makes their own: words and keys for tools, and a tab with the tools used most.
import { L, nameOf, problem } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, dialog, say } from './ui.js';
import { ask } from './engine.js';

/** What a key can start besides a tool: action, icon, words. */
export const ACTS = [
  ['zoom-in', 'zoomin', '확대', 'Zoom in'], ['zoom-out', 'zoomout', '축소', 'Zoom out'], ['zoom-fit', 'fit', '전체 보기', 'Show everything'], ['zoom-back', 'zoomback', '이전 보기', 'Previous view'], ['zoom-box', 'zoombox', '창으로 확대', 'Zoom to a window'],
  ['switch-grid', 'grid', '격자', 'Grid'], ['switch-paper', 'papersheet', '용지', 'Paper'], ['switch-widths', 'lineweights', '선 굵기', 'Line widths'], ['select-contour', 'route', '이어진 것 모두 선택', 'Select all that is connected'], ['select-kind', 'similar', '같은 종류 모두 선택', 'Select all of the kind'],
  ['side-left', 'sideleft', '왼쪽 패널', 'Left panel'], ['side-bottom', 'sidelower', '아래 패널', 'Lower panel'], ['side-right', 'sideright', '오른쪽 패널', 'Right panel'], ['export-cad', 'dxffile', 'DXF·DWG로 내보내기', 'Export DXF or DWG'], ['export-picture', 'picturefile', '그림으로 내보내기', 'Export a picture'],
];
const HELD = ['Control', 'Shift', 'Alt', 'Meta'];
/** Keys the program needs itself, and those the system or a browser keeps. */
const TAKEN = new Set('Ctrl+N Ctrl+O Ctrl+S Ctrl+Shift+S Ctrl+P Ctrl+W Ctrl+Tab Ctrl+Shift+Tab Ctrl+Z Ctrl+Shift+Z Ctrl+Y Ctrl+X Ctrl+C Ctrl+V Ctrl+A Ctrl+I Alt+F4 Ctrl+T Ctrl+Shift+N Ctrl+Shift+T F1 F2 F3 F4 F5 F6 F7 F8 F9 F11 F12'.split(' '));
/** `Ctrl+Shift+D` for what is pressed; '' for keys that would be typing. */
export function combo(e) {
  if (HELD.includes(e.key)) return '';
  const ctrl = e.ctrlKey || e.metaKey;
  const f = /^F\d+$/.test(e.key);
  if (!ctrl && !e.altKey && !f) return '';
  // The place of the key, not what it types: Shift and other keyboards change that.
  const key = f ? e.key : /^(Key|Digit)/.test(e.code) ? e.code.slice(-1) : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  return [ctrl && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', key].filter(Boolean).join('+');
}

/** Gives the words to the engine. What an older or a damaged settings file holds may not fit: then none. */
export function apply(app) {
  try { ask('own_words', { list: Object.entries(app.s.words) }); } catch (e) { say(problem(e), true); app.keep({ words: {} }); ask('own_words', { list: [] }); }
}
export const star = (app, id) => { const l = app.s.mine; app.keep({ mine: l.includes(id) ? l.filter((x) => x !== id) : [...l, id] }); app.tools(); };

/** The window in which all three are set. */
export async function open(app, groups) {
  const words = Object.fromEntries(Object.entries(app.s.words).map(([w, id]) => [id, w]));
  const hot = Object.fromEntries(Object.entries(app.s.hot).map(([k, act]) => [act, k]));
  const mine = [...app.s.mine];
  const row = (act, glyph, name, tool) => `<div class="own" data-own="${act}">${icon(glyph)}<span>${esc(name)}</span><kbd>${tool ? tool.keys[0] : ''}</kbd>${tool ? `<input type="text" data-word maxlength="20" spellcheck="false" value="${esc(words[tool.id] ?? '')}" aria-label="${esc(name)}: ${L('명령어', 'word')}">` : '<i></i>'}<input type="text" data-hot readonly value="${esc(hot[act] ?? '')}" aria-label="${esc(name)}: ${L('단축키', 'key')}">${tool ? `<input type="checkbox" data-star ${mine.includes(tool.id) ? 'checked' : ''} aria-label="${esc(name)}: ${L('내 도구', 'my tools')}">` : '<i></i>'}</div>`;
  const part = (g, title, rows) => `<section><h3>${icon(g)}<span>${title}</span></h3>${rows.join('')}</section>`;
  const all = (box) => [...box.querySelectorAll('[data-own]')];
  const bad = (t) => { say(t, true); return false; };
  await dialog({
    id: 'own', icon: 'mytools', title: L('명령어·단축키·내 도구', 'Words, keys and my tools'), width: 820,
    body: `<label class="search">${icon('search')}<input type="search" data-seek placeholder="${L('찾기', 'Find')}" aria-label="${L('찾기', 'Find')}"></label><p class="note">${icon('info')}<span>${L('단축키 칸을 누르고 쓸 키를 누르세요. Ctrl이나 Alt와 함께, 또는 F6·F10. Del로 비웁니다.', 'Click into Key and press the keys: with Ctrl or Alt, or F6 and F10. Del empties it.')}</span></p><div class="own head"><i></i><span>${L('도구', 'Tool')}</span><kbd>${L('기본', 'Usual')}</kbd><b>${L('내 명령어', 'My word')}</b><b>${L('단축키', 'Key')}</b><b>${L('내 도구', 'My tools')}</b></div><div class="owns">${groups.map(([g, i, ko, en]) => part(i, L(ko, en), app.table.tools.filter((t) => t.group === g).map((t) => row(`tool-${t.id}`, `tool:${t.id}`, nameOf(t), t)))).join('')}${part('eye', L('보기와 파일', 'View and files'), ACTS.map(([act, g, ko, en]) => row(act, g, L(ko, en))))}</div>`,
    buttons: [['reset', 'reset', L('모두 비우기', 'Empty all')], ['cancel', 'close', L('취소', 'Cancel')], ['ok', 'check', L('저장', 'Save'), true]],
    mount: (box) => {
      box.addEventListener('input', (e) => {
        if (!('seek' in e.target.dataset)) return;
        const w = e.target.value.trim().toLowerCase();
        for (const r of all(box)) r.hidden = !r.textContent.toLowerCase().includes(w) && ![...r.querySelectorAll('[type=text]')].some((i) => i.value.toLowerCase().includes(w));
        for (const s of box.querySelectorAll('.owns section')) s.hidden = !s.querySelector('[data-own]:not([hidden])');
      });
      box.addEventListener('keydown', (e) => {
        if (!('hot' in e.target.dataset) || ['Tab', 'Escape', 'Enter'].includes(e.key) && !e.ctrlKey && !e.altKey) return;
        e.preventDefault(); e.stopPropagation();
        if (e.key === 'Delete' || e.key === 'Backspace') { e.target.value = ''; box.edited = true; return; }
        const k = combo(e);
        if (!k) return;
        if (TAKEN.has(k)) { bad(L(`${k}는 프로그램이나 시스템이 쓰는 키입니다.`, `${k} is used by the program or the system.`)); return; }
        // A key does one thing: it leaves where it was.
        for (const o of box.querySelectorAll('[data-hot]')) if (o.value === k) o.value = '';
        e.target.value = k; box.edited = true;
      });
    },
    press: (b, box) => {
      if (b === 'reset') { for (const i of box.querySelectorAll('[data-word], [data-hot]')) i.value = ''; for (const i of box.querySelectorAll('[data-star]')) i.checked = false; box.edited = true; return false; }
      if (b !== 'ok') return true;
      const now = { words: {}, hot: {} };
      const stars = [];
      for (const r of all(box)) {
        const act = r.dataset.own;
        const id = act.slice(5);
        const w = $('[data-word]', r)?.value.trim().toLowerCase();
        if (w) { if (now.words[w]) return bad(L(`‘${w}’을(를) 두 번 썼습니다.`, `${w} is used twice.`)); now.words[w] = id; }
        const k = $('[data-hot]', r).value;
        if (k) now.hot[k] = act;
        if ($('[data-star]', r)?.checked) stars.push(id);
      }
      try { ask('own_words', { list: Object.entries(now.words) }); } catch (e) { return bad(problem(e)); }
      // Those that were there keep their order.
      app.keep({ ...now, mine: [...mine.filter((x) => stars.includes(x)), ...stars.filter((x) => !mine.includes(x))] });
      app.tools();
      return true;
    },
  });
}
