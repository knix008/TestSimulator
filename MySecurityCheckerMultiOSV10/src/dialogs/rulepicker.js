// Which rules and which standards apply: used by the project's settings and by the program's settings.
import { api } from '../core.js';
import { L, getLanguage } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as e } from '../ui/dom.js';
import { optionsHtml, textButton } from '../ui/formkit.js';
import { count, SEVERITIES, severityName, severityRank } from '../format.js';
import { ruleGroup, RULE_GROUPS } from '../sec/rulegroups.js';
import { severityMark } from '../sec/parts.js';
import { groupName } from '../sec/compliance.js';

let known = null; let language = '';
async function load() {
  if (known && language === getLanguage()) return known;
  language = getLanguage();
  const [rules, standards] = await Promise.all([api('rules', { language }), api('standards', { language })]);
  rules.sort((a, b) => severityRank(b.severity) - severityRank(a.severity) || a.title.localeCompare(b.title));
  known = { rules, standards };
  return known;
}

/** Draws the choice of rules in `host`. value() → the rules left out; standards() → those chosen elsewhere. */
export async function rulePicker(host, { off = [], standards = () => [], onChange = () => {} }) {
  const { rules } = await load();
  const out = new Set(off);
  let group = ''; let search = ''; let severity = '';
  const groups = Object.keys(RULE_GROUPS()).filter((g) => rules.some((r) => ruleGroup(r) === g));
  host.classList.add('rule-picker');
  host.innerHTML = `<div class="rp-bar"><label class="rp-search">${icon('search')}<input type="search" placeholder="${L('규칙 찾기', 'Search rules')}" aria-label="${L('규칙 찾기', 'Search rules')}" spellcheck="false" autocomplete="off"/></label>
    <select data-rp="severity" data-icon="filter" aria-label="${L('위험도', 'Severity')}">${optionsHtml([['', L('모든 위험도', 'Every severity')], ...SEVERITIES.map((s) => [s, severityName(s)])], '')}</select>
    ${textButton('rp-on', 'listCheck', L('보이는 것 켜기', 'Turn these on'))}${textButton('rp-off', 'close', L('보이는 것 끄기', 'Turn these off'))}${textButton('rp-standards', 'standard', L('규정에 필요한 것만', 'Only what standards need'), { tip: L('고른 규정·표준의 항목을 판정하는 데 쓰이는 규칙만 켭니다. 규정을 고르지 않았으면 모든 규정이 기준입니다.', 'Turns on only the rules that judge the chosen standards (all standards when none is chosen).') })}</div>
    <div class="rp-cols"><div class="rp-groups" role="listbox" tabindex="0"></div><div class="rp-list" tabindex="0"></div></div><p class="rp-sum muted" aria-live="polite"></p>`;
  const has = (r) => `${r.id} ${r.title} ${r.cwe}`.toLowerCase();
  const shown = () => { const words = search.toLowerCase().split(/\s+/).filter(Boolean); return rules.filter((r) => (!group || ruleGroup(r) === group) && (!severity || r.severity === severity) && words.every((w) => has(r).includes(w))); };
  const sums = () => {
    const line = (g, name, glyph) => { const l = rules.filter((r) => !g || ruleGroup(r) === g); const on = l.filter((r) => !out.has(r.id)).length; return `<div class="rp-group ${group === g ? 'on' : ''}" role="option" aria-selected="${group === g}" data-group="${g}"><input type="checkbox" data-group-all="${g}" ${on ? 'checked' : ''} ${on && on < l.length ? 'data-some' : ''} aria-label="${e(name)}"/>${icon(glyph)}<span class="grow ellipsis">${e(name)}</span><small>${count(on)}/${count(l.length)}</small></div>`; };
    const box = host.querySelector('.rp-groups');
    box.innerHTML = line('', L('모든 규칙', 'Every rule'), 'rules') + groups.map((g) => line(g, ...RULE_GROUPS()[g])).join('');
    for (const c of box.querySelectorAll('[data-some]')) c.indeterminate = true;
    const on = rules.filter((r) => !out.has(r.id)).length;
    host.querySelector('.rp-sum').textContent = L(`규칙 ${count(rules.length)}개 중 ${count(on)}개를 씁니다. 끈 규칙은 검사하지 않고, 규정·표준 판정에서도 "점검 안 함"이 됩니다.`, `${count(on)} of ${count(rules.length)} rules are used. A rule that is off is not checked, and standards show “Not checked” there.`);
  };
  const list = () => { host.querySelector('.rp-list').innerHTML = shown().map((r) => `<label class="rp-rule" title="${e(r.detail)}"><input type="checkbox" data-rule-on="${e(r.id)}" ${out.has(r.id) ? '' : 'checked'}/>${severityMark(r.severity)}<span class="grow ellipsis">${e(r.title)}</span><small class="muted">${e(r.id)}</small></label>`).join('') || `<p class="muted start-none">${L('조건에 맞는 규칙이 없습니다', 'Nothing matches')}</p>`; };
  const set = (l, on) => { for (const r of l) if (on) out.delete(r.id); else out.add(r.id); sums(); list(); onChange([...out]); };
  host.addEventListener('click', (event) => {
    const act = event.target.closest('[data-act]')?.dataset.act;
    if (act === 'rp-on' || act === 'rp-off') { set(shown(), act === 'rp-on'); return; }
    if (act === 'rp-standards') { const s = standards(); for (const r of rules) { const uses = Object.keys(r.standards ?? {}); if (s.length ? uses.some((x) => s.includes(x)) : uses.length) out.delete(r.id); else out.add(r.id); } sums(); list(); onChange([...out]); return; }
    if (event.target.matches('[data-group-all]')) return;
    const g = event.target.closest('[data-group]');
    if (g) { group = g.dataset.group; sums(); list(); host.querySelector('.rp-list').scrollTop = 0; }
  });
  host.addEventListener('change', (event) => {
    // The choices here are the picker's own: the window around it does not take them for its settings.
    event.stopPropagation();
    const t = event.target;
    if (t.dataset.rp) { severity = t.value; list(); }
    if (t.dataset.ruleOn) { if (t.checked) out.delete(t.dataset.ruleOn); else out.add(t.dataset.ruleOn); sums(); onChange([...out]); }
    if (t.dataset.groupAll !== undefined) { const g = t.dataset.groupAll; set(rules.filter((r) => !g || ruleGroup(r) === g), t.checked); }
  });
  host.addEventListener('input', (event) => { event.stopPropagation(); if (event.target.type === 'search') { search = event.target.value.trim(); list(); } });
  sums(); list();
  return { value: () => [...out], set(next) { out.clear(); for (const x of next) out.add(x); sums(); list(); } };
}

/** The standards as check boxes; none chosen: every one that fits. */
export async function standardPicker(host, { chosen = [], onChange = () => {} }) {
  const { standards } = await load();
  const on = new Set(chosen);
  host.classList.add('standard-picker');
  const draw = () => {
    host.innerHTML = `<p class="settings-note">${icon('standard')}<span class="grow">${L('고른 규정·표준만 화면과 보고서에서 판정합니다. 하나도 고르지 않으면 대상에 맞는 모든 것을 판정합니다.', 'Only the chosen standards are judged on the screens and in reports. With none chosen, every one that fits the target is.')}</span><button type="button" class="link-button" data-sp="all">${L('모두', 'All')}</button><button type="button" class="link-button" data-sp="none">${L('없음', 'None')}</button></p>
      <div class="standard-checks" tabindex="0">${['kr', 'web', 'world'].map((g) => [g, standards.filter((x) => x.group === g)]).filter(([, l]) => l.length).map(([g, l]) => `<h5>${e(groupName(g))}</h5>${l.map((x) => `<label><input type="checkbox" data-standard="${x.id}" ${on.has(x.id) ? 'checked' : ''}/><span>${e(x.name)} <small class="muted">${e(x.edition)}</small></span></label>`).join('')}`).join('')}</div>`;
  };
  host.addEventListener('click', (event) => { const b = event.target.closest('[data-sp]')?.dataset.sp; if (!b) return; on.clear(); if (b === 'all') for (const x of standards) on.add(x.id); draw(); onChange([...on]); });
  host.addEventListener('change', (event) => { event.stopPropagation(); const id = event.target.dataset.standard; if (!id) return; if (event.target.checked) on.add(id); else on.delete(id); onChange([...on]); });
  draw();
  return { value: () => [...on] };
}
