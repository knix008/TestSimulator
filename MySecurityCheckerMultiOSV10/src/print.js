// What is printed: the report of a scan, one standard's checklist, the assets, the rules. Each becomes
// one page of HTML and is handed to the print window (ui/printwindow.js: printer, page setup, preview).
import { api } from './core.js';
import { L, getLanguage } from './i18n.js';
import { escapeHtml as e } from './ui/dom.js';
import { openPrint } from './ui/printwindow.js';
import { openDialogKind } from './dialogs/open.js';
import { findingOf } from './context.js';
import { count, fullTime, severityName, standardsOf, targetAddress } from './format.js';
import { STATES, stateWords } from './sec/parts.js';

const CSS = `@page{size:A4;margin:15mm} *{box-sizing:border-box} body{margin:0;font:10pt/1.5 'Segoe UI','Malgun Gothic','Apple SD Gothic Neo',sans-serif;color:#1b1f24;background:#fff}
h1{font-size:16pt;margin:0 0 4pt} h2{font-size:12pt;margin:14pt 0 4pt} .muted{color:#59636e} table{width:100%;border-collapse:collapse} th{border-bottom:1pt solid #1b1f24;text-align:left;padding:3pt 6pt} td{border-bottom:.5pt solid #d6d3d1;padding:3pt 6pt;vertical-align:top;overflow-wrap:anywhere} tr{break-inside:avoid} thead{display:table-header-group}
.sums span{display:inline-block;margin:0 10pt 8pt 0} .fail{color:#b3122f;font-weight:700} .pass{color:#1a7f37} .rule{break-inside:avoid;border-bottom:.5pt solid #d6d3d1;padding:5pt 0} .rule p{margin:2pt 0} .nowrap{white-space:nowrap}`;
const print = (title, body) => openPrint({ kind: 'document', title, html: `<!doctype html><html><head><meta charset="utf-8"><title>${e(title)}</title><style>${CSS}</style></head><body>${body}</body></html>` });
const about = (scan) => `<p class="muted">${e(scan.name)} · ${e(targetAddress(scan))} · ${e(fullTime(scan.started))}</p>`;

/** The whole report, after asking what goes into it. */
export async function printReport(scan) {
  const options = await openDialogKind('report', { scan: scan.id, kind: scan.kind, print: true });
  if (!options) return;
  const { text } = await api('export', { scan: scan.id, language: getLanguage(), ...options, format: 'html' });
  await openPrint({ kind: 'document', title: `${scan.name} — ${L('보안 점검 보고서', 'Security report')}`, html: text });
}
export function printStandard(scan, st) {
  const line = (c) => {
    const found = c.findings.map(findingOf).filter(Boolean);
    return `<tr><td class="nowrap">${e(c.code)}</td><td>${e(c.name)}${found.slice(0, 8).map((f) => `<div class="muted">· [${e(severityName(f.severity))}] ${e(f.title)}</div>`).join('')}${found.length > 8 ? `<div class="muted">+${found.length - 8}</div>` : ''}</td>${c.state === 'manual' ? '' : `<td class="nowrap ${c.state}">${e(stateWords(c.state))}</td>`}</tr>`;
  };
  const table = (l, judged) => `<table><thead><tr><th>${L('번호', 'No.')}</th><th>${L('항목', 'Requirement')}</th>${judged ? `<th>${L('결과', 'Result')}</th>` : ''}</tr></thead><tbody>${l.map((c, i) => `${c.part && c.part !== l[i - 1]?.part ? `<tr><th colspan="${judged ? 3 : 2}">${e(c.part)}</th></tr>` : ''}${line(c)}`).join('')}</tbody></table>`;
  const judged = st.controls.filter((c) => c.state !== 'manual'); const people = st.controls.filter((c) => c.state === 'manual');
  return print(st.name, `<h1>${e(st.name)}</h1><p class="muted">${e(st.edition)}</p>${about(scan)}<p class="sums">${STATES.map((k) => `<span>${e(stateWords(k))} <b>${st.sums[k] ?? 0}</b></span>`).join('')}</p>${judged.length ? table(judged, true) : ''}${people.length ? `<h2>${L('사람이 확인할 항목', 'For people to check')}</h2>${table(people, false)}` : ''}<p class="muted">${L('자동 점검 결과를 정리한 자료이며, 인증이나 적합성을 증명하지 않습니다.', 'This sheet collects automatic checks. It proves no certification or compliance.')}</p>`);
}
export const printAssets = (scan, rows, kind) => print(L('자산 목록', 'Assets'), `<h1>${L('자산 목록', 'Assets')}</h1>${about(scan)}<p>${L(`${count(rows.length)}개`, `${count(rows.length)} items`)}</p><table><thead><tr><th>${L('종류', 'Kind')}</th><th>${L('이름', 'Name')}</th><th>${L('버전', 'Version')}</th><th>${L('위치', 'Location')}</th></tr></thead><tbody>${rows.map((a) => `<tr><td class="nowrap">${e(kind(a.kind)[0])}</td><td>${e(a.name)}</td><td>${e(a.version)}</td><td>${e(a.location)}</td></tr>`).join('')}</tbody></table>`);
export const printRules = (rules, names) => print(L('점검 규칙', 'Rules'), `<h1>${L('점검 규칙', 'Rules')} ${count(rules.length)}</h1>${rules.map((r) => `<div class="rule"><b>${e(r.title)}</b> <span class="muted">${e(severityName(r.severity))} · ${e(r.id)} · ${e(r.cwe)}</span><p>${e(r.detail)}</p><p>→ ${e(r.fix)}</p><p class="muted">${e(standardsOf(r).map(([id, codes]) => `${names[id] ?? id}: ${codes.join(', ')}`).join(' / '))}</p></div>`).join('')}`);
