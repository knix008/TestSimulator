// Hangul to Hanja: the words of the selection, the candidates of each, and the form they are written in.
import { openDialog } from '../ui/dialog.js';
import { T } from '../i18n.js';
import { esc, icon, row, options, recall, remember } from './kit.js';
import { loadHanja, segments, formText, hasHan, toHangul, rememberChoice } from '../domain/hanja.js';

export async function hanja({ word }, host, { width, height }) {
  await loadHanja();
  // Hanja already: back to Hangul.
  const back = hasHan(word);
  const parts = back ? [] : segments(word).map((s) => ({ ...s, pick: s.words.length ? 0 : -1 }));
  let form = recall('hanjaForm', 'han');
  let at = Math.max(0, parts.findIndex((p) => p.words.length));
  const text = () => (back ? toHangul(word) : parts.map((p) => (p.pick < 0 ? p.text : formText(p.text, p.words[p.pick].han, form))).join(''));
  const known = back || parts.some((p) => p.words.length);
  const r = await openDialog({
    id: 'hanja', title: T('한자로 바꾸기', 'Hanja'), icon: 'hanja', width, height, className: 'plus-dialog',
    body: `<div class="hanja-layout"><div class="hanja-parts" role="listbox" aria-label="${T('낱말', 'Words')}"></div><div class="hanja-list" role="listbox" aria-label="${T('후보', 'Candidates')}"></div>
      <div class="form-rows" style="--label-col: 130px">${back ? '' : row('textStyle', T('바꾸는 모양', 'Written as'), `<select data-form>${options(form, [['han', '漢字'], ['hanHangul', '漢字(한자)'], ['hangulHan', '한자(漢字)']])}</select>`)}${row('eye', T('바뀐 글', 'Result'), '<output class="hanja-result"></output>')}</div></div>`,
    buttons: [{ id: 'cancel', label: T('취소', 'Cancel'), icon: 'close' }, { id: 'ok', label: T('바꾸기', 'Change'), icon: 'check', primary: true }],
    onMount: (box) => {
      const draw = () => {
        const p = parts[at];
        box.querySelector('.hanja-parts').innerHTML = parts.map((x, i) => (x.words.length ? `<button type="button" class="hanja-part ${i === at ? 'on' : ''}" data-part="${i}"><b>${esc(x.text)}</b><small>${esc(x.pick < 0 ? x.text : x.words[x.pick].han)}</small></button>` : `<span class="hanja-plain">${esc(x.text)}</span>`)).join('');
        box.querySelector('.hanja-list').innerHTML = p?.words.length ? [...p.words.map((w, i) => [i, w.han, w.gloss]), [-1, p.text, T('그대로 두기', 'Leave it')]].map(([i, main, gloss]) => `<button type="button" class="hanja-word ${p.pick === i ? 'on' : ''}" data-pick="${i}" aria-pressed="${p.pick === i}"><span class="hanja-han">${esc(main)}</span><span class="hanja-gloss" title="${esc(gloss)}">${esc(gloss)}</span><span></span></button>`).join('') : `<div class="panel-empty">${icon('info')}<span>${back ? T('한자를 한글로 바꿉니다', 'The Hanja become Hangul') : T('사전에 없는 낱말입니다', 'This word is not in the dictionary')}</span></div>`;
        box.querySelector('.hanja-list .on')?.scrollIntoView({ block: 'nearest' });
        box.querySelector('.hanja-result').textContent = text();
      };
      draw();
      box.querySelector('.popup-foot [data-dialog-button="ok"]').disabled = !known;
      box.addEventListener('click', (e) => { const p = e.target.closest('[data-part]'); if (p) { at = Number(p.dataset.part); draw(); } const k = e.target.closest('[data-pick]'); if (k) { parts[at].pick = Number(k.dataset.pick); draw(); } });
      box.addEventListener('dblclick', (e) => { if (e.target.closest('[data-pick]')) box.querySelector('.popup-foot [data-dialog-button="ok"]').click(); });
      box.addEventListener('change', (e) => { if (e.target.matches('[data-form]')) { form = e.target.value; remember('hanjaForm', form); draw(); } });
      box.addEventListener('keydown', (e) => {
        if (e.target.matches('select') || !parts[at]) return;
        const n = parts[at].words.length + 1; const step = { ArrowDown: 1, ArrowUp: n - 1 }[e.key];
        if (step) { e.preventDefault(); const i = ((parts[at].pick < 0 ? n - 1 : parts[at].pick) + step) % n; parts[at].pick = i === n - 1 ? -1 : i; draw(); }
        const side = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
        if (side) { for (let i = at + side; parts[i]; i += side) if (parts[i].words.length) { at = i; break; } draw(); }
      });
    },
  });
  if (r !== 'ok') return null;
  for (const p of parts) if (p.pick >= 0) rememberChoice(p.text, p.words[p.pick].han);
  return { text: text() };
}
