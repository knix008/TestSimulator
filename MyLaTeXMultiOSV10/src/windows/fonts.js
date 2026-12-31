// The fonts of the computer (of the server's computer in a browser): what each is used for in the document on the
// left, the fonts in the middle, each drawn as itself, and a closer look on the right.
import { openDialog } from '../ui/dialog.js';
import { T } from '../i18n.js';
import { esc, icon, small, recall, remember } from './kit.js';

const USES = () => [
  ['main', 'letterShape', T('본문 (영문)', 'Text (Latin)')], ['sans', 'font', T('고딕 (영문)', 'Sans serif (Latin)')], ['mono', 'console', T('고정폭', 'Typewriter')],
  ['hangul', 'fontKorean', T('본문 (한글)', 'Text (Korean)')], ['hangulsans', 'language', T('고딕 (한글)', 'Sans serif (Korean)')], ['hangulmono', 'mdCode', T('고정폭 (한글)', 'Typewriter (Korean)')], ['math', 'equation', T('수식', 'Formulas')],
];
const KINDS = () => [['', T('모두', 'All')], ['korean', T('한글', 'Korean')], ['mono', T('고정폭', 'Fixed width')], ['math', T('수식', 'Math')]];
const usual = (use) => (use.startsWith('hangul') ? 'korean' : use === 'mono' ? 'mono' : use === 'math' ? 'math' : '');

/** list: families ({ name, also, korean, mono, math, styles }); now: { use: name }; words: what is selected. → { fonts: { use: name or '' }, words: a font for the selected words } */
export async function fonts({ list, now, words, web }, host, { width, height }) {
  const uses = [...(words ? [['words', 'selectedWords', T('고른 글자만', 'The selected words')]] : []), ...USES()];
  let use = words ? 'words' : 'main'; let kind = usual(use); let query = ''; const set = { ...now }; let recent = recall('fonts', []).filter((n) => list.some((f) => f.name === n)); let answer = null;
  const korean = '다람쥐 헌 쳇바퀴에 타고파'; const latin = 'The quick brown fox 0123';
  const shown = () => { const q = query.trim().toLowerCase(); const l = list.filter((f) => (!kind || f[kind]) && (!q || [f.name, ...f.also].some((n) => n.toLowerCase().includes(q)))); return q ? l : [...recent.map((n) => l.find((f) => f.name === n)).filter(Boolean), ...l.filter((f) => !recent.includes(f.name))]; };
  const nameOf = (f) => (f.also.length ? T(`${f.also[0]} (${f.name})`, f.name) : f.name);
  const r = await openDialog({
    id: 'fonts', title: T('글꼴', 'Fonts'), icon: 'font', width, height, className: 'fonts-dialog',
    body: `<div class="sym-layout fo"><nav class="sym-nav" data-align-column aria-label="${T('쓰는 곳', 'Used for')}"></nav>
        <section class="sym-center"><label class="sym-search nav-field">${icon('search')}<input type="search" data-query placeholder="${T('글꼴 이름', 'Name of a font')}" spellcheck="false"/></label><div class="fo-kinds segmented" data-align-row></div><div class="sym-main fo-list" role="listbox"></div></section>
        <aside class="sym-side" data-align-column><div class="sym-side-title">${icon('eye')}<span>${T('모양', 'Look')}</span></div><div class="fo-look"></div><div class="fo-about"></div>
          <div class="sym-side-buttons">${small('data-act="clear"', 'clear', T('이 글꼴 쓰지 않기', 'Use no font here'))}</div>
          <p class="sym-hint">${icon('info')}<span>${web ? T('문서를 조판하는 서버의 글꼴입니다. 이 컴퓨터에 없는 글꼴은 여기서 다른 모양으로 보입니다.', 'These are the fonts of the server that typesets. One that this computer does not have looks different here.') : T('이 컴퓨터에 설치된 글꼴입니다. 프로젝트의 fonts 폴더에 넣은 글꼴도 나옵니다.', 'The fonts installed on this computer, and those in the folder "fonts" of the project.')}</span></p></aside></div>`,
    buttons: [{ id: 'cancel', label: T('취소', 'Cancel'), icon: 'close' }, { id: 'ok', label: T('문서에 쓰기', 'Use in the document'), icon: 'check', primary: true }],
    onMount: (box) => {
      const q = (s) => box.querySelector(s);
      // A font is asked for only once its row is in sight: there may be hundreds.
      const eye = new IntersectionObserver((seen) => { for (const s of seen) if (s.isIntersecting) { const x = s.target.querySelector('.fo-sample'); x.style.fontFamily = `"${s.target.dataset.font.replace(/["\\]/g, '')}"`; eye.unobserve(s.target); } }, { root: q('.fo-list'), rootMargin: '200px' });
      const nav = () => { q('.sym-nav').innerHTML = uses.map(([id, glyph, name]) => `<button type="button" class="fo-use ${id === use ? 'on' : ''}" data-use="${id}" aria-pressed="${id === use}">${icon(glyph)}<span><b>${esc(name)}</b><small>${esc(set[id] || T('정하지 않음', 'Not set'))}</small></span></button>`).join(''); };
      const look = () => {
        const f = list.find((x) => x.name === set[use] || x.also.includes(set[use])); const l = q('.fo-look'); l.style.fontFamily = f ? `"${f.name}"` : '';
        l.innerHTML = f ? `<p class="fo-big">${f.korean ? '가나다' : ''} Aa</p>${f.korean ? `<p>${korean}</p>` : ''}<p>${latin}</p><p><b>${f.korean ? '굵게 ' : ''}Bold</b> <i>Italic</i></p>` : `<p class="muted">${T('가운데에서 글꼴을 고르세요', 'Choose a font in the middle')}</p>`;
        q('.fo-about').innerHTML = f ? `<b>${esc(nameOf(f))}</b><small>${[T(`모양 ${f.styles}가지`, `${f.styles} styles`), f.korean ? T('한글 있음', 'Korean') : '', f.mono ? T('고정폭', 'Fixed width') : '', f.math ? T('수식', 'Math') : ''].filter(Boolean).join(' · ')}</small>` : set[use] ? `<b>${esc(set[use])}</b><small>${T('이 이름의 글꼴은 여기에 없습니다', 'There is no font of this name here')}</small>` : '';
        q('[data-act="clear"]').disabled = !set[use]; for (const b of box.querySelectorAll('[data-font]')) { const on = b.dataset.font === f?.name; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); }
      };
      const rows = () => {
        eye.disconnect(); const l = shown(); q('.fo-kinds').innerHTML = KINDS().map(([id, name]) => `<button type="button" class="segment ${id === kind ? 'active' : ''}" data-kind="${id}" aria-pressed="${id === kind}">${esc(name)}</button>`).join('');
        q('.fo-list').innerHTML = l.length ? l.map((f) => `<button type="button" class="fo-font" role="option" data-font="${esc(f.name)}" title="${esc(nameOf(f))}"><span class="fo-name">${esc(nameOf(f))}</span><span class="fo-sample">${f.korean ? '한글 ' : ''}Sample 123</span></button>`).join('') : `<div class="panel-empty">${icon('info')}<span>${T('이런 글꼴이 없습니다', 'No such font')}</span></div>`;
        for (const b of box.querySelectorAll('[data-font]')) eye.observe(b);
      };
      const all = () => { nav(); rows(); look(); q('.fo-font.on')?.scrollIntoView({ block: 'nearest' }); };
      all();
      box.addEventListener('click', (e) => {
        const at = (s) => e.target.closest(s); let x;
        if ((x = at('[data-use]'))) { use = x.dataset.use; kind = usual(use); all(); } else if ((x = at('[data-kind]'))) { kind = x.dataset.kind; rows(); look(); } else if ((x = at('[data-font]'))) { set[use] = x.dataset.font; nav(); look(); } else if (at('[data-act="clear"]')) { set[use] = ''; nav(); look(); }
      });
      box.addEventListener('dblclick', (e) => { if (e.target.closest('[data-font]')) q('[data-dialog-button="ok"]').click(); });
      q('[data-query]').addEventListener('input', (e) => { query = e.target.value; rows(); look(); });
    },
    onButton: () => {
      const picked = Object.values(set).filter(Boolean); recent = [...new Set([...picked, ...recent])].slice(0, 12); remember('fonts', recent);
      answer = { fonts: Object.fromEntries(USES().map(([id]) => [id, set[id] ?? '']).filter(([id, v]) => v !== (now[id] ?? ''))), words: set.words ?? '' }; return true;
    },
  });
  return r === 'ok' ? answer : null;
}
