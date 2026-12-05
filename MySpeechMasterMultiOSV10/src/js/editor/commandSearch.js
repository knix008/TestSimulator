// Command search ("what do you want to do?"): a box on the menu bar (Alt+Q). Typing lists every
// command whose Korean or English name (or its menu) matches; Enter or a click runs it, ↑ ↓ move,
// Esc closes. Commands that cannot run now are shown greyed (their reason is the current state).
import { t, getLang } from '../core/i18n.js';
import { STRINGS } from '../core/strings.js';
import { COMMANDS, run, keyLabel } from './commands.js';
import { icon } from './uiIcons.js';

const RECENT_KEY = 'msm.cmdSearchRecent';
const MAX = 14;
let box = null, input = null, list = null, rows = [], sel = 0;

const norm = (s) => String(s || '').toLowerCase().normalize('NFC').replace(/[…().,:›/·]/g, ' ').replace(/\s+/g, ' ').trim();
// ids that are not things a person looks for
const HIDDEN = /^(noop|debug|test)/i;

function entries() {
  const out = [];
  for (const [id, c] of Object.entries(COMMANDS)) {
    if (!c.label || HIDDEN.test(id)) continue;
    const pair = STRINGS[c.label] || [t(c.label), t(c.label)];
    out.push({ id, label: t(c.label), ko: norm(pair[0]), en: norm(pair[1]), icon: c.icon, key: c.key, ok: !c.when || safe(c.when) });
  }
  return out;
}
function safe(f) { try { return !!f(); } catch { return false; } }

/** Best matches first: a name that starts with the words, then one that contains them all. */
export function searchCommands(q) {
  const words = norm(q).split(' ').filter(Boolean);
  const all = entries();
  if (!words.length) {
    let recent = [];
    try { recent = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch { /* */ }
    return recent.map((id) => all.find((e) => e.id === id)).filter(Boolean);
  }
  const scored = [];
  for (const e of all) {
    let best = -1;
    for (const name of [e.ko, e.en]) {
      if (!words.every((w) => name.includes(w))) continue;
      const s = (name.startsWith(words[0]) ? 3 : 0) + (name.split(' ').some((p) => p.startsWith(words[0])) ? 1 : 0) - name.length / 200;
      best = Math.max(best, s);
    }
    if (best >= 0) scored.push([best + (e.ok ? 0.5 : 0), e]);
  }
  return scored.sort((a, b) => b[0] - a[0]).map(([, e]) => e).slice(0, MAX);
}

function remember(id) {
  try {
    const r = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]').filter((x) => x !== id);
    localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...r].slice(0, 8)));
  } catch { /* */ }
}

function render() {
  rows = searchCommands(input.value);
  sel = Math.min(sel, Math.max(0, rows.length - 1));
  list.innerHTML = '';
  if (!rows.length) {
    const empty = document.createElement('div');
    empty.className = 'cs-empty';
    empty.textContent = input.value.trim() ? t('cmds.none') : t('cmds.hint');
    list.appendChild(empty);
    return;
  }
  rows.forEach((e, i) => {
    const r = document.createElement('div');
    r.className = `cs-row${i === sel ? ' sel' : ''}${e.ok ? '' : ' off'}`;
    r.dataset.cmd = e.id;
    r.innerHTML = `<span class="cs-ico">${icon(e.icon || 'find')}</span><span class="cs-label"></span><span class="cs-key"></span>`;
    r.querySelector('.cs-label').textContent = e.label;
    r.querySelector('.cs-key').textContent = e.key ? keyLabel(e.key) : '';
    r.addEventListener('mousemove', () => { if (sel !== i) { sel = i; mark(); } });
    r.addEventListener('mousedown', (ev) => { ev.preventDefault(); choose(i); });
    list.appendChild(r);
  });
}
function mark() { list.querySelectorAll('.cs-row').forEach((r, i) => r.classList.toggle('sel', i === sel)); list.children[sel]?.scrollIntoView({ block: 'nearest' }); }

function choose(i) {
  const e = rows[i];
  if (!e) return;
  if (!e.ok) return;   // greyed: nothing to run it on now
  close();
  remember(e.id);
  run(e.id);
}

export function openCommandSearch() {
  const field = document.getElementById('cmd-search');
  if (!box) {
    box = document.createElement('div');
    box.id = 'cmd-search-pop';
    box.className = 'cs-pop';
    box.setAttribute('role', 'dialog');
    input = document.createElement('input');
    input.type = 'search';
    input.className = 'cs-input';
    input.setAttribute('aria-label', t('cmds.title'));
    list = document.createElement('div');
    list.className = 'cs-list';
    list.setAttribute('role', 'listbox');
    box.append(input, list);
    document.body.appendChild(box);
    input.addEventListener('input', () => { sel = 0; render(); });
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(rows.length - 1, sel + 1); mark(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); mark(); }
      else if (e.key === 'Enter') { e.preventDefault(); choose(sel); }
      else if (e.key === 'Escape') { e.preventDefault(); close(); }
    });
    input.addEventListener('blur', () => setTimeout(() => { if (box && !box.contains(document.activeElement)) close(); }, 120));
  }
  input.placeholder = t('cmds.placeholder');
  // a pop-up under the tool bar's Find Command button (user rule 2026-12-05); without it (start screen …) at the top centre
  const btn = document.getElementById('tb-commandSearch') || field;
  const shown = btn && btn.getClientRects().length && btn.getBoundingClientRect().width > 0;
  const r = (shown ? btn : document.getElementById('menubar')).getBoundingClientRect();
  const w = 480;
  box.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, shown ? r.right - w : (innerWidth - w) / 2))}px`;
  box.style.top = `${shown ? r.bottom + 4 : r.top}px`;
  box.style.width = `${w}px`;
  box.hidden = false;
  input.value = '';
  sel = 0;
  render();
  input.focus();
}
export function closeCommandSearch() { close(); }
function close() { if (box) box.hidden = true; }

/** The box on the menu bar. */
export function initCommandSearch() {
  const field = document.getElementById('cmd-search');
  if (!field || field._cs) return;
  field._cs = true;
  const paint = () => {
    field.innerHTML = `<span class="cs-field-ico">${icon('find')}</span><span class="cs-field-text"></span>`;
    field.querySelector('.cs-field-text').textContent = t('cmds.placeholder');
    field.title = `${t('cmds.title')} (${keyLabel('Alt+Q')})`;
  };
  paint();
  field.addEventListener('click', () => openCommandSearch());
  window.__cmdSearch = { open: openCommandSearch, close, search: searchCommands, lang: () => getLang(), repaint: paint };
  return paint;
}
