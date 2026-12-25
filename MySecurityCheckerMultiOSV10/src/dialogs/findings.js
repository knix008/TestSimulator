// A finding in a window of its own, its status and note, two results side by side, and what goes into
// a report.
import { api } from '../core.js';
import { ctx, aiInUse, attempt, findingOf, loadScan, scanOf } from '../context.js';
import { L, getLanguage } from '../i18n.js';
import { icon } from '../icons.js';
import { openDialog } from '../ui/dialog.js';
import { escapeHtml as e } from '../ui/dom.js';
import { formHtml, optionsHtml, readForm, row, switchHtml } from '../ui/formkit.js';
import { SEVERITIES, STATUSES, STATUS_ICONS, count, fullTime, listDate, severityName, severityRank, statusName } from '../format.js';
import { severityMark } from '../sec/parts.js';
import { stateHtml } from '../sec/trend.js';
import { aiHtml, ask, detailsHtml, loadNotes, onAiChange, standardNames, wireDetails } from '../sec/details.js';
import { groupName } from '../sec/compliance.js';

export async function findingDialog({ id, scan }, size) {
  if (ctx.data?.scan.id !== scan) await loadScan(scan);
  await standardNames();
  if (aiInUse()) await loadNotes(findingOf(id)).catch(() => {});
  let watch = 0; let before = null;
  await openDialog({
    id: 'finding', icon: 'warning', ...size, className: 'finding-dialog',
    body: `<div class="finding-columns ${aiInUse() ? '' : 'one'}"><div class="finding-main" tabindex="0"></div>${aiInUse() ? '<div class="finding-ai" tabindex="0"></div>' : ''}</div>`,
    buttons: [{ id: 'ok', label: L('닫기', 'Close'), icon: 'check', primary: true }],
    onMount: (box) => {
      const main = box.querySelector('.finding-main'); const ai = box.querySelector('.finding-ai');
      let drawn = '';
      const draw = () => { const f = findingOf(id); if (!f) return; const html = detailsHtml(f); if (html !== drawn) { drawn = html; main.innerHTML = html; } if (ai) ai.innerHTML = aiHtml(f); };
      wireDetails(box, () => [findingOf(id)].filter(Boolean));
      before = onAiChange(draw);
      ai?.addEventListener('click', attempt(async (event) => { const a = event.target.closest('[data-act]')?.dataset.act; if (a === 'explain' || a === 'weigh') await ask(a, findingOf(id)); }));
      draw();
      // A judgement made here or in the main window shows at once.
      watch = setInterval(() => { if (findingOf(id)) draw(); }, 700);
    },
  });
  clearInterval(watch);
  onAiChange(before);
  ctx.selectionChanged?.();
}

/** A defect of the results database: what is known of it, and its course. */
export async function storedDialog({ defect: d }, size) {
  const [f] = await Promise.all([api('resultsDbFinding', { uid: d.uid, num: d.num, language: getLanguage() }), standardNames()]);
  const page = document.createElement('template');
  page.innerHTML = detailsHtml(f);
  // It is judged in the list; its code may be on another computer.
  for (const el of page.content.querySelectorAll('.d-status, .answer-note, [data-act="note"], [data-act="open-code"]')) el.remove();
  const facts = [[L('상태', 'State'), stateHtml(d.state)], [L('대상', 'Target'), e(d.targetName)], [L('처음 발견', 'First seen'), e(fullTime(d.first))], [L('마지막 발견', 'Last seen'), e(fullTime(d.last))], ...(d.state === 'gone' ? [[L('없어진 때', 'Gone since'), e(fullTime(d.ended))]] : []), [L('발견 횟수', 'Times seen'), `${count(d.times)}${d.again ? L(` (없어졌다가 ${d.again}번 다시 생김)`, ` (came back ${d.again} time(s))`) : ''}`], [L('담당자', 'Owner'), e(d.owner || '–')], [L('기한', 'Due'), e(d.due || '–')], ...(d.todo ? [[L('조치 계획', 'What to do'), e(d.todo)]] : []), ...(d.note ? [[L('메모', 'Note'), e(d.note)]] : [])];
  await openDialog({
    id: 'stored', icon: 'trend', ...size, className: 'finding-dialog stored-dialog',
    body: `<div class="finding-columns one"><div class="finding-main" tabindex="0"><dl class="tv-facts">${facts.map(([k, v]) => `<dt>${e(k)}</dt><dd>${v}</dd>`).join('')}</dl></div></div>`,
    buttons: [{ id: 'ok', label: L('닫기', 'Close'), icon: 'check', primary: true }],
    onMount: (box) => { box.querySelector('.finding-main').append(page.content); wireDetails(box, () => [f]); },
  });
}

export async function judgeDialog({ count: n = 1, title = '', status, note }, size) {
  let v = null;
  const answer = await openDialog({
    id: 'judge', icon: 'notes', ...size,
    body: `<p class="judge-title"><b>${e(n === 1 ? title : L(`발견 항목 ${n}개`, `${n} findings`))}</b></p><div class="form-rows">${formHtml([{ id: 'status', label: L('상태', 'Status'), icon: 'flag', type: 'select', value: status, options: STATUSES.map((s) => [s, statusName(s), STATUS_ICONS[s]]) }, { id: 'note', label: L('메모', 'Note'), icon: 'edit', type: 'textarea', rows: 4, value: note, placeholder: L('판단한 근거, 담당자, 조치 계획…', 'Why, who, and what is planned…') }])}</div><p class="settings-note">${icon('info')}<span>${L('같은 문제는 다음 검사에서도 이 상태와 메모를 이어받습니다.', 'The same problem keeps this status and note in later checks.')}</span></p>`,
    buttons: [{ id: 'cancel', label: L('취소', 'Cancel'), icon: 'close' }, { id: 'ok', label: L('저장', 'Save'), icon: 'check', primary: true }],
    onButton: (id, box) => { v = readForm(box); return true; },
  });
  return answer === 'ok' ? { status: v.status, note: v.note.trim() } : null;
}

export async function reportDialog({ kind, print = false }, size) {
  const list = (await api('standards', { language: getLanguage() })).filter((s) => s.kinds.includes(kind));
  const s = ctx.settings();
  // A project with standards of its own proposes those; the last choice is kept for the others.
  const own = ctx.state.project?.standards ?? [];
  const first = own.length ? own : s.reportStandards;
  let out = null;
  const formats = [['html', L('HTML 문서', 'HTML document'), 'reportHtml'], ['md', 'Markdown', 'reportMarkdown'], ['csv', L('CSV (표 계산)', 'CSV (spreadsheet)'), 'csvFile'], ['json', L('JSON (자료)', 'JSON (data)'), 'exportData'], ['sarif', L('SARIF (개발 도구)', 'SARIF (developer tools)'), 'source'], ['cdx', L('SBOM (CycloneDX 부품 목록)', 'SBOM (CycloneDX list of parts)'), 'package']];
  const groups = ['kr', 'web', 'world'].map((g) => [g, list.filter((x) => x.group === g)]).filter(([, l]) => l.length);
  const answer = await openDialog({
    id: 'report', icon: print ? 'print' : 'exportReport', ...size, className: 'report-dialog',
    body: `<div class="form-rows">${print ? '' : formHtml([{ id: 'format', label: L('형식', 'Format'), icon: 'file', type: 'select', value: s.reportFormat, options: formats }])}
      ${row('warning', L('위험도', 'Severity'), `<select data-f="from">${optionsHtml([...SEVERITIES].reverse().map((x) => [x, x === 'info' ? L('모두', 'All') : L(`${severityName(x)} 이상`, `${severityName(x)} and above`)]), 'info')}</select>`)}
      ${row('check', L('오탐·수용·조치한 항목도 넣기', 'Include closed findings'), switchHtml('data-f="closed"', false))}${row('package', L('자산 목록 넣기', 'Include the assets'), switchHtml('data-f="assets"', !print))}</div>
      <h4 class="form-title">${icon('standard')}<span class="grow">${L('함께 넣을 규정·표준 점검표', 'Checklists of standards to include')}</span><button type="button" class="link-button" data-all>${L('모두', 'All')}</button><button type="button" class="link-button" data-none>${L('없음', 'None')}</button></h4>
      <div class="standard-checks" tabindex="0">${groups.map(([g, l]) => `<h5>${e(groupName(g))}</h5>${l.map((x) => `<label><input type="checkbox" data-standard="${x.id}" ${first.includes(x.id) ? 'checked' : ''}/><span>${e(x.name)} <small class="muted">${e(x.edition)}</small></span></label>`).join('')}`).join('')}</div>`,
    buttons: [{ id: 'cancel', label: L('취소', 'Cancel'), icon: 'close' }, { id: 'ok', label: print ? L('인쇄 미리 보기…', 'Print preview…') : L('저장…', 'Save…'), icon: print ? 'print' : 'save', primary: true }],
    onMount: (box) => box.addEventListener('click', (event) => { const all = event.target.closest('[data-all]'); if (all || event.target.closest('[data-none]')) for (const c of box.querySelectorAll('[data-standard]')) c.checked = Boolean(all); }),
    onButton: (id, box) => {
      const v = readForm(box);
      const shown = [...box.querySelectorAll('[data-standard]')];
      out = { ...(print ? {} : { format: v.format }), from: v.from, closed: v.closed, assets: v.assets, standards: shown.filter((c) => c.checked).map((c) => c.dataset.standard) };
      // Choices for other kinds of targets are kept.
      ctx.updateSettings({ ...(print ? {} : { reportFormat: v.format }), ...(own.length ? {} : { reportStandards: [...s.reportStandards.filter((x) => !shown.some((c) => c.dataset.standard === x)), ...out.standards] }) }, { quiet: true });
      return true;
    },
  });
  return answer === 'ok' ? out : null;
}

export async function compareDialog({ old, new: now }, size) {
  const r = await api('compare', { old, new: now, language: getLanguage() });
  const [a, b] = [scanOf(old), scanOf(now)];
  let tab = 'new'; let picked = null;
  const tabs = [['new', 'error', L('새로 생김', 'New')], ['gone', 'check', L('없어짐', 'Gone')], ['same', 'minus', L('그대로', 'Still there')]];
  await openDialog({
    id: 'compare', icon: 'compare', ...size, className: 'compare-dialog',
    body: `<p class="compare-head">${icon('clock')}<span>${e(a?.name ?? '')}: ${e(listDate(a?.started))} → ${e(listDate(b?.started))}</span></p><div class="compare-tabs"></div><div class="compare-list" tabindex="0"></div>`,
    buttons: [{ id: 'ok', label: L('닫기', 'Close'), icon: 'check', primary: true }],
    onMount: (box, close) => {
      const draw = () => {
        box.querySelector('.compare-tabs').innerHTML = tabs.map(([id, glyph, name]) => `<button type="button" class="pane-tab ${tab === id ? 'on' : ''}" data-tab="${id}">${icon(glyph)}<span>${e(name)}</span><b>${count(r[id].length)}</b></button>`).join('');
        box.querySelector('.compare-list').innerHTML = [...r[tab]].sort((x, y) => severityRank(y.severity) - severityRank(x.severity)).slice(0, 1000).map((f) => `<button type="button" class="pick-row" ${tab === 'gone' ? 'disabled' : `data-finding="${f.id}"`}>${severityMark(f.severity)}<span class="grow ellipsis">${e(f.title)}</span><small class="ellipsis">${e(f.location)}</small></button>`).join('') || `<p class="muted start-none">${L('없습니다', 'None')}</p>`;
      };
      draw();
      box.addEventListener('click', (event) => { const t = event.target.closest('[data-tab]')?.dataset.tab; if (t) { tab = t; draw(); } const f = event.target.closest('[data-finding]')?.dataset.finding; if (f) { picked = Number(f); close('ok'); } });
    },
  });
  return picked ? { finding: picked } : null;
}
