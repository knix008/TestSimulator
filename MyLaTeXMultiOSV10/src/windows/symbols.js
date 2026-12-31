// The table of symbols: groups on the left, the signs in the middle, what was picked on the right.
import { openDialog } from '../ui/dialog.js';
import { T } from '../i18n.js';
import { esc, icon, small, recall, remember } from './kit.js';

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => String.fromCodePoint(a + i)).join('');
export const GROUPS = () => [
  ['common', T('자주 쓰는 기호', 'Common'), '※©®™§¶†‡•·…―–‰′″¡¿№☎☏〒＊＆＠'],
  ['quotes', T('괄호·따옴표', 'Brackets, quotes'), '「」『』【】〔〕〈〉《》（）｛｝［］“”‘’«»‹›„‚❛❜❝❞'],
  ['shapes', T('도형', 'Shapes'), '■□▣▤▥▦▧▨▩▪▫▲△▶▷▼▽◀◁◆◇◈○●◎◉⊙★☆♠♤♥♡♣♧♦♢◐◑☜☞'],
  ['arrows', T('화살표', 'Arrows'), '←↑→↓↔↕↖↗↘↙⇐⇑⇒⇓⇔⇕↩↪↰↱↲↳⟵⟶⟷➔➜➤⇄⇅⇆'],
  ['numbers', T('원·괄호 숫자', 'Circled numbers'), `${range(0x2460, 0x2473)}${range(0x2474, 0x2487)}${range(0x2776, 0x277f)}`],
  ['roman', T('로마 숫자', 'Roman numerals'), `${range(0x2160, 0x216b)}${range(0x2170, 0x217b)}`],
  ['hangul', T('원·괄호 한글', 'Circled Hangul'), `${range(0x3260, 0x327b)}${range(0x3200, 0x321c)}`],
  ['latin', T('원·괄호 영문', 'Circled letters'), `${range(0x24b6, 0x24e9)}${range(0x249c, 0x24b5)}`],
  ['math', T('수학', 'Mathematics'), '±×÷=≠≡≒≈∼∽≤≥≪≫∞∴∵∝∠⊥⌒∂∇√∛∑∏∫∬∭∮∈∋∉⊂⊃⊆⊇∪∩∅∀∃¬∧∨⇒⇔°′″½⅓⅔¼¾⅛⅜⅝⅞'],
  ['greek', T('그리스 문자', 'Greek'), 'ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩαβγδεζηθικλμνξοπρστυφχψως'],
  ['units', T('단위', 'Units'), '℃℉Å￠￡￥¤‰€₩㎕㎖㎗ℓ㎘㏄㎣㎤㎥㎦㎙㎚㎛㎜㎝㎞㎟㎠㎡㎢㏊㎍㎎㎏㏏㎈㎉㏈㎧㎨㎰㎱㎲㎳㎐㎑㎒㎓Ω㏀㏁㎊㎋㎌㏖㏅㎭㎮㎯㏛㎩㎪㎫㎬㏝㏐㏓㏃㏉㏜㏆'],
  ['marks', T('체크·그림 문자', 'Checks, pictures'), '✓✔✗✘☐☑☒☀☁☂☃☄♨☺☹☻✉✂✏✒✎♪♬♩♭♯✿❀❖✚✦✧❶'],
  ['line', T('선 문자', 'Box drawing'), range(0x2500, 0x254b)],
  ['kana', T('일본 문자', 'Kana'), `${range(0x3041, 0x3093)}${range(0x30a1, 0x30f6)}`],
  ['old', T('옛한글 자모', 'Old Hangul letters'), `${range(0x3131, 0x318e)}`],
  ['accents', T('유럽 문자', 'Accented Latin'), `${range(0xc0, 0xff)}${range(0x100, 0x17f)}`],
];
const code = (ch) => [...ch].map((c) => `U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`).join(' ');

export async function symbols(params, host, { width, height }) {
  const groups = GROUPS();
  let recent = recall('symbols', []);
  let group = recent.length ? 'recent' : 'common';
  let query = ''; let current = ''; let picked = []; let answer = null;
  const list = () => {
    const q = query.trim();
    if (q) { const m = /^(?:u\+|0x)?([0-9a-f]{4,6})$/i.exec(q); const own = m && parseInt(m[1], 16) <= 0x10ffff && !(parseInt(m[1], 16) >= 0xd800 && parseInt(m[1], 16) < 0xe000) ? [String.fromCodePoint(parseInt(m[1], 16))] : []; return [...new Set([...own, ...groups.flatMap(([, name, s]) => (name.toLowerCase().includes(q.toLowerCase()) ? [...s] : [...s].filter((c) => c === q)))])]; }
    return group === 'recent' ? recent : [...groups.find(([id]) => id === group)[2]];
  };
  const r = await openDialog({
    id: 'symbols', title: T('문자표', 'Symbols'), icon: 'symbol', width, height, className: 'symbol-dialog',
    body: `<div class="sym-layout"><nav class="sym-nav" data-align-column aria-label="${T('묶음', 'Groups')}"></nav>
        <section class="sym-center"><label class="sym-search nav-field">${icon('search')}<input type="search" data-query placeholder="${T('이름이나 유니코드 (예: 화살표, 2603)', 'Name or code (arrow, 2603)')}" spellcheck="false"/></label><div class="sym-main"></div></section>
        <aside class="sym-side"><div class="sym-preview"></div><div class="sym-side-title">${icon('edit')}<span>${T('넣을 문자', 'To be put in')}</span></div><div class="sym-picked"></div>
          <div class="sym-side-buttons">${small('data-act="back"', 'undo', T('하나 빼기', 'Take one off'))}${small('data-act="clear"', 'trash', T('모두 빼기', 'Clear'))}</div>
          <p class="sym-hint">${icon('info')}<span>${T('누르면 모이고, 두 번 누르면 바로 들어갑니다.', 'A click collects it, a double click puts it in.')}</span></p></aside></div>`,
    buttons: [{ id: 'cancel', label: T('취소', 'Cancel'), icon: 'close' }, { id: 'ok', label: T('넣기', 'Insert'), icon: 'check', primary: true }],
    onMount: (box, close) => {
      const draw = (grid = true) => {
        box.querySelector('.sym-nav').innerHTML = [['recent', T('최근에 쓴 문자', 'Used lately'), recent[0] ?? '·'], ...groups].map(([id, name, s]) => `<button type="button" class="sym-group ${id === group ? 'on' : ''}" data-group="${id}"><span class="sym-sample">${esc([...s][0])}</span><span>${esc(name)}</span></button>`).join('');
        if (grid) box.querySelector('.sym-main').innerHTML = list().length ? `<div class="sym-grid">${list().map((c) => `<button type="button" class="sym-cell" data-sym="${esc(c)}" title="${esc(`${c}  ${code(c)}`)}">${esc(c)}</button>`).join('')}</div>` : `<div class="panel-empty">${icon('info')}<span>${T('없습니다', 'Nothing here')}</span></div>`;
        for (const el of box.querySelectorAll('.sym-cell')) el.classList.toggle('on', el.dataset.sym === current);
        box.querySelector('.sym-preview').innerHTML = `<div class="sym-big">${esc(current || ' ')}</div><div class="sym-code">${current ? code(current) : T('문자를 고르세요', 'Pick one')}</div>`;
        box.querySelector('.sym-picked').innerHTML = `<span class="sym-picked-text">${picked.length ? esc(picked.join('')) : `<span class="muted">${T('아직 없음', 'None yet')}</span>`}</span>`;
        box.querySelector('[data-dialog-button="ok"]').disabled = !picked.length;
      };
      draw();
      box.addEventListener('click', (event) => {
        const g = event.target.closest('[data-group]')?.dataset.group;
        if (g) { group = g; query = ''; box.querySelector('[data-query]').value = ''; draw(); return; }
        const c = event.target.closest('[data-sym]')?.dataset.sym;
        if (c) { current = c; if (event.detail < 2) picked.push(c); draw(false); return; }
        const act = event.target.closest('[data-act]')?.dataset.act;
        if (act) { if (act === 'back') picked.pop(); else picked = []; draw(false); }
      });
      box.addEventListener('dblclick', (event) => { if (event.target.closest('[data-sym]')) box.querySelector('[data-dialog-button="ok"]').click(); });
      box.querySelector('[data-query]').addEventListener('input', (event) => { query = event.target.value; draw(); });
    },
    onButton: () => { recent = [...new Set([...picked].reverse().concat(recent))].slice(0, 60); remember('symbols', recent); answer = { text: picked.join('') }; return true; },
  });
  return r === 'ok' ? answer : null;
}
