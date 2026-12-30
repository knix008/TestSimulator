// The equation editor: the script of the document format on one side of the tabs, TeX on the other, and the
// equation drawn by the engine as it is typed. Templates and signs are put in at the caret; ready-made,
// favourite and recent equations stand on the left.
import { openDialog } from '../ui/dialog.js';
import { T } from '../i18n.js';
import { esc, icon, small, row, themeColor, show, later, recall, remember } from './kit.js';

// '¤' is where the caret goes (the selection, if any, takes its place); '#' parts lines, as in the script.
const TOOLS = () => [
  ['basic', '½', T('분수·근호·첨자', 'Fractions, roots, scripts'), ['{¤} over {}', '{¤} atop {}', '{}^{¤}', '{}_{¤}', '{}_{¤}^{}', 'LSUB{} LSUP{}', 'sqrt {¤}', 'root {} of {¤}', '{dy} over {dx}', '{partial f} over {partial x}', 'x^2', 'x_n', 'e^{i theta}', 'binom {¤} {}']],
  ['integral', '∫', T('적분', 'Integrals'), ['int ¤', 'int _{¤} ^{}', 'dint ¤', 'tint ¤', 'oint ¤', 'odint ¤', 'otint ¤', 'int _a ^b f(x) dx', 'dint _D f dA']],
  ['large', '∑', T('합·곱·극한', 'Sums, limits'), ['sum ¤', 'sum _{¤} ^{}', 'sum _{k=1} ^{n} ¤', 'prod _{¤} ^{}', 'coprod _{¤} ^{}', 'inter _{¤} ^{}', 'union _{¤} ^{}', 'lim _{¤}', 'lim _{x -> 0} ¤', 'lim _{n -> inf} ¤', 'max _{¤}', 'min _{¤}', 'log _{¤}']],
  ['bracket', '( )', T('괄호', 'Brackets'), ['left ( ¤ right )', 'left [ ¤ right ]', 'left lbrace ¤ right rbrace', 'left | ¤ right |', 'left < ¤ right >', 'left lfloor ¤ right rfloor', 'left lceil ¤ right rceil', 'left . ¤ right |', 'overbrace {¤} {}', 'underbrace {¤} {}']],
  ['matrix', '▦', T('행렬·묶음', 'Matrices'), ['matrix {¤ & {} # {} & {}}', 'pmatrix {¤ & {} # {} & {}}', 'bmatrix {¤ & {} # {} & {}}', 'dmatrix {¤ & {} # {} & {}}', 'pmatrix {a & b & c # d & e & f # g & h & i}', 'cases {¤ & {} # {} & {}}', 'pile {¤ # {}}', 'lpile {¤ # {}}', 'eqalign {¤ &= {} # {} &= {}}', 'cdots', 'vdots', 'ddots']],
  ['accent', 'â', T('꾸밈', 'Accents'), ['hat {¤}', 'tilde {¤}', 'vec {¤}', 'bar {¤}', 'dot {¤}', 'ddot {¤}', 'acute {¤}', 'grave {¤}', 'check {¤}', 'arch {¤}', 'under {¤}', 'dyad {¤}', 'box {¤}', 'rm {¤}', 'bold {¤}', 'it {¤}']],
  ['relation', '≤', T('연산·관계', 'Operators'), ['+-', '-+', 'times', 'div', 'cdot', '<=', '>=', '!=', '==', 'approx', 'sim', 'cong', 'propto', '<<', '>>', 'in', 'notin', 'subset', 'supset', 'subseteq', 'supseteq', 'cup', 'cap', 'emptyset', 'therefore', 'because', 'forall', 'exist', 'wedge', 'vee', 'oplus', 'otimes', 'perp', 'angle', 'inf', 'partial', 'nabla']],
  ['arrow', '→', T('화살표', 'Arrows'), ['->', '<-', '<->', '=>', '<=>', 'uparrow', 'downarrow', 'mapsto', 'REL lrarrow {¤} {}', 'REL larrow {¤} {}', 'REL rarrow {¤} {}']],
  ['greek', 'α', T('그리스 문자', 'Greek'), ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta', 'eta', 'theta', 'iota', 'kappa', 'lambda', 'mu', 'nu', 'xi', 'pi', 'rho', 'sigma', 'tau', 'upsilon', 'phi', 'chi', 'psi', 'omega', 'GAMMA', 'DELTA', 'THETA', 'LAMBDA', 'XI', 'PI', 'SIGMA', 'PHI', 'PSI', 'OMEGA']],
];
const READY = () => [
  [T('근의 공식', 'Quadratic formula'), 'x = {-b +- sqrt {b^2 -4ac}} over {2a}'], [T('피타고라스 정리', 'Pythagoras'), 'a^2 + b^2 = c^2'], [T('오일러 등식', 'Euler’s identity'), 'e^{i pi} + 1 = 0'],
  [T('미분의 정의', 'Derivative'), "f'(x) = lim _{h -> 0} {f(x+h)-f(x)} over {h}"], [T('정적분', 'Integral'), 'int _a ^b f(x) dx = F(b)-F(a)'], [T('가우스 적분', 'Gaussian integral'), 'int _{-inf} ^{inf} e^{-x^2} dx = sqrt {pi}'],
  [T('자연수의 합', 'Sum of integers'), 'sum _{k=1} ^n k = {n(n+1)} over 2'], [T('이항 정리', 'Binomial theorem'), '(x+y)^n = sum _{k=0} ^n binom {n} {k} x^{n-k} y^k'], [T('테일러 급수', 'Taylor series'), 'e^x = sum _{n=0} ^{inf} {x^n} over {n!}'],
  [T('정규 분포', 'Normal distribution'), 'f(x) = {1} over {sigma sqrt {2 pi}} e^{- {(x- mu )^2} over {2 sigma ^2}}'], [T('행렬식', 'Determinant'), 'dmatrix {a & b # c & d} = ad - bc'], [T('경우 나누기', 'Cases'), 'left | x right | = cases {x & (x >= 0) # -x & (x < 0)}'],
  [T('뉴턴의 제2법칙', 'Second law'), 'vec F = m vec a'], [T('질량-에너지', 'Mass and energy'), 'E = mc^2'], [T('슈뢰딩거 방정식', 'Wave equation'), 'i hbar {partial} over {partial t} PSI = hat H PSI'],
];

export async function equation({ script, size = 10, color = '#000000' }, host, { width, height }) {
  const tools = TOOLS(); const ready = READY();
  let tab = 'basic'; let side = 'ready'; let mode = recall('equationMode', 'script') === 'tex' ? 'tex' : 'script'; let answer = null; let round = 0;
  /** Takes in what was typed last (it is read a moment after each key). */
  let settle = async () => {};
  const now = { script, size, color };
  const lists = { favorite: recall('equationFavorites', []), recent: recall('equationRecent', []) };
  const itemsOf = () => (side === 'ready' ? ready : lists[side].map((s) => ['', s]));
  // Every small picture is drawn once.
  const faces = new Map();
  const ink = themeColor('--text');
  const face = (s) => { if (!faces.has(s)) faces.set(s, host.engine('equation', { script: s, size: 13, color: ink, scale: 2 }).then((r) => ({ url: URL.createObjectURL(new Blob([r.data], { type: 'image/png' })), w: r.value.w / 75, h: r.value.h / 75 })).catch(() => null)); return faces.get(s); };
  const sample = (s) => s.replace('¤', 'x').replace(/\{\}/g, '{□}');

  const r = await openDialog({
    id: 'equation', title: T('수식 편집기', 'Equation editor'), icon: 'equation', width, height, className: 'equation-dialog',
    body: `<div class="eq-layout"><div class="eq-toolbar"><div class="eq-tabs" role="tablist"></div><div class="eq-tools"></div></div>
      <aside class="eq-side" data-align-column><div class="eq-side-tabs"></div><div class="eq-items"></div></aside>
      <section class="eq-main">
        <div class="eq-source-head"><div class="eq-modes" role="tablist"><button type="button" data-mode="script">${icon('mdCode')}<span>${T('한글 수식', 'Script')}</span></button><button type="button" data-mode="tex">${icon('equation')}<span>TeX</span></button></div><span class="grow"></span>
          ${small('data-act="favorite"', 'star', T('즐겨찾기', 'Favourite'))}${small('data-act="copy"', 'copy', T('복사', 'Copy'))}${small('data-act="clear"', 'trash', T('지우기', 'Clear'))}</div>
        <textarea class="eq-source" spellcheck="false" autocomplete="off" aria-label="${T('수식', 'Equation')}" autofocus></textarea>
        <div class="eq-look">${row('fontUp', T('글자 크기', 'Size'), `<input type="number" data-size min="4" max="127" step="0.5" value="${size}" data-unit="pt"/>`)}${row('textColor', T('글자 색', 'Colour'), `<input type="color" data-color value="${esc(color)}"/>`)}</div>
        <div class="eq-preview-title">${icon('eye')}<span>${T('미리보기', 'Preview')}</span></div>
        <div class="eq-preview" aria-live="polite"><img alt="" hidden/><span class="muted"></span></div>
      </section></div>`,
    buttons: [{ id: 'cancel', label: T('취소', 'Cancel'), icon: 'close' }, { id: 'ok', label: T('넣기', 'Insert'), icon: 'check', primary: true, tip: 'Ctrl+Enter' }],
    onMount: (box) => {
      const q = (s) => box.querySelector(s);
      const source = q('.eq-source');
      const fill = (el, list, name) => { el.innerHTML = list; for (const f of el.querySelectorAll(`[data-face]`)) face(f.dataset.face).then((p) => { if (!p || !f.isConnected) return; const k = Math.min(1, 26 / p.h, (name === 'items' ? 176 : 92) / p.w); f.innerHTML = `<img src="${p.url}" width="${p.w * k}" height="${p.h * k}" alt=""/>`; }); };
      const drawTools = () => {
        q('.eq-tabs').innerHTML = `<div class="eq-tab-row">${tools.map(([id, glyph, name]) => `<button type="button" class="eq-tab ${id === tab ? 'on' : ''}" data-tab="${id}" role="tab" aria-selected="${id === tab}"><span class="eq-tab-glyph" aria-hidden="true">${glyph}</span><span>${esc(name)}</span></button>`).join('')}</div>`;
        fill(q('.eq-tools'), tools.find(([id]) => id === tab)[3].map((s) => `<button type="button" class="eq-tool" data-tool="${esc(s)}" title="${esc(s.replace('¤', ''))}"><span class="eq-tool-face" data-face="${esc(sample(s))}">${esc(s.slice(0, 6))}</span></button>`).join(''));
      };
      const drawSide = () => {
        q('.eq-side-tabs').innerHTML = [['ready', 'equation', T('준비된 수식', 'Ready')], ['favorite', 'star', T('즐겨찾기', 'Favourites')], ['recent', 'history', T('최근', 'Recent')]].map(([id, glyph, name]) => `<button type="button" class="eq-side-tab ${id === side ? 'on' : ''}" data-side="${id}">${icon(glyph)}<span>${name}</span></button>`).join('');
        const list = itemsOf();
        fill(q('.eq-items'), list.length ? list.map(([name, s], i) => `<div class="eq-item" data-item="${i}" role="button" tabindex="0" title="${esc(s)}">${name ? `<span class="eq-item-name">${esc(name)}</span>` : ''}<span class="eq-item-face" data-face="${esc(s)}"></span>${side === 'ready' ? '' : `<button type="button" class="eq-item-remove" data-remove="${i}" title="${T('빼기', 'Remove')}">${icon('close')}</button>`}</div>`).join('') : `<div class="panel-empty">${icon('info')}<span>${T('아직 없습니다', 'None yet')}</span></div>`, 'items');
      };
      const preview = async () => {
        const mine = ++round;
        const img = q('.eq-preview img'); const words = q('.eq-preview .muted');
        q('.popup-foot [data-dialog-button="ok"]').disabled = !now.script.trim();
        words.textContent = now.script.trim() ? '' : T('수식을 입력하거나 위에서 고르세요', 'Type an equation or pick one above');
        if (!now.script.trim()) { img.hidden = true; return; }
        try {
          const a = await host.engine('equation', { script: now.script, size: 24, color: now.color, scale: 2 });
          if (mine !== round) return;
          img.width = a.value.w / 75; img.hidden = false; show(img, a.data);
        } catch (error) { if (mine === round) { img.hidden = true; words.textContent = String(error.message ?? error); } }
      };
      /** What is typed as a script. */
      const typed = async () => { const s = source.value; now.script = mode === 'script' ? s : (await host.engine('latex', { latex: s })).value; if (source.value === s) preview(); };
      const soon = later(90, () => typed());
      settle = typed;
      const setMode = async (m) => { mode = m; remember('equationMode', m); for (const b of box.querySelectorAll('[data-mode]')) b.classList.toggle('on', b.dataset.mode === m); source.placeholder = m === 'script' ? 'x = {-b +- sqrt {b^2 -4ac}} over {2a}' : 'x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}'; source.value = m === 'script' ? now.script : now.script && (await host.engine('latex', { script: now.script })).value; source.focus(); };
      const put = async (s, whole = false) => {
        const [a, b] = [source.selectionStart, source.selectionEnd];
        let text = whole ? s : s.replace('¤', '\u0001');
        if (!whole) text = text.replace('\u0001', source.value.slice(a, b) || '\u0001');
        if (mode === 'tex') text = (await host.engine('latex', { script: text.replace('\u0001', '{□}') })).value.replace(/\{?□\}?/, '\u0001');
        const at = text.indexOf('\u0001'); text = text.replace('\u0001', '');
        if (!whole && /\w$/.test(source.value.slice(0, a)) && /^\w/.test(text)) source.setRangeText(' ', a, a, 'end');
        source.setRangeText(at < 0 && !whole ? `${text} ` : text, whole ? 0 : source.selectionStart, whole ? source.value.length : source.selectionEnd, 'end');
        if (at >= 0) source.setSelectionRange(source.selectionEnd - text.length + at, source.selectionEnd - text.length + at);
        source.focus(); typed();
      };
      drawTools(); drawSide(); setMode(mode).then(preview);
      source.addEventListener('input', soon);
      box.addEventListener('input', (e) => { if (e.target.matches('[data-color]')) { now.color = e.target.value; preview(); } if (e.target.matches('[data-size]')) now.size = Number(e.target.value) || size; });
      box.addEventListener('change', (e) => { if (e.target.matches('[data-size]')) now.size = Number(e.target.value) || size; });
      box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); typed().then(() => q('.popup-foot [data-dialog-button="ok"]').click()); } if (e.key === 'Tab' && !e.shiftKey && e.target === source) { const i = source.value.indexOf('{}', source.selectionEnd); if (i >= 0) { e.preventDefault(); source.setSelectionRange(i + 1, i + 1); } } });
      box.addEventListener('click', (e) => {
        // (Only within this window: the page itself has a data-mode too, for its light or dark look.)
        const d = (k) => { const el = e.target.closest(`[data-${k}]`); return el && box.contains(el) && el !== box ? el.dataset[k] : undefined; };
        if (d('tab')) { tab = d('tab'); drawTools(); } else if (d('tool')) put(d('tool')); else if (d('mode')) { const m = d('mode'); typed().then(() => setMode(m)); } else if (d('side')) { side = d('side'); drawSide(); } else if (d('remove')) { lists[side].splice(Number(d('remove')), 1); remember(side === 'favorite' ? 'equationFavorites' : 'equationRecent', lists[side]); drawSide(); } else if (d('item')) { const s = itemsOf()[Number(d('item'))][1]; now.script = s; if (mode === 'script') { source.value = s; source.focus(); preview(); } else setMode('tex').then(preview); } else if (d('act') === 'clear') { source.value = ''; now.script = ''; source.focus(); preview(); } else if (d('act') === 'copy') navigator.clipboard.writeText(source.value); else if (d('act') === 'favorite' && now.script.trim()) { lists.favorite = [now.script, ...lists.favorite.filter((s) => s !== now.script)].slice(0, 60); remember('equationFavorites', lists.favorite); side = 'favorite'; drawSide(); }
      });
    },
    onButton: async () => { await settle(); remember('equationRecent', [now.script, ...lists.recent.filter((s) => s !== now.script)].slice(0, 20)); answer = { ...now }; return Boolean(now.script.trim()); },
  });
  return r === 'ok' ? answer : null;
}
