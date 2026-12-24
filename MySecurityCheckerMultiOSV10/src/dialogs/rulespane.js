// Settings › Rules: which rules and standards the open project uses, or every new one starts with.
import { api } from '../core.js';
import { ctx, attempt, loadState } from '../context.js';
import { L } from '../i18n.js';
import { optionsHtml } from '../ui/formkit.js';
import { projectName } from '../sec/project.js';
import { rulePicker, standardPicker } from './rulepicker.js';

let scope = 'project'; let what = 'rules';
export async function rulesPane(host) {
  await loadState();
  const from = () => (scope === 'project' ? ctx.state.project : ctx.state.settings) ?? {};
  // One change after another, the last one wins.
  let last = Promise.resolve();
  const save = (patch) => { Object.assign(from(), patch); const at = scope; last = last.then(attempt(() => (at === 'project' ? api('projectEdit', patch) : api('saveSettings', { settings: patch })))); return last; };
  host.innerHTML = `<div class="rp-scope"><select data-scope data-icon="project" aria-label="${L('어디에 적용할까요', 'Applies to')}">${optionsHtml([['project', L(`이 프로젝트: ${projectName()}`, `This project: ${projectName()}`), 'project'], ['new', L('새 프로젝트의 기본값', 'Every new project'), 'fileNew']], scope)}</select><select data-what data-icon="rules" aria-label="${L('무엇을 고를까요', 'What to choose')}">${optionsHtml([['rules', L('검사 규칙', 'Rules'), 'rules'], ['standards', L('규정·표준', 'Standards'), 'standard']], what)}</select></div><div class="rp-host"></div>`;
  const draw = async () => {
    const old = host.querySelector('.rp-host');
    const box = document.createElement('div');
    box.className = 'rp-host';
    old.replaceWith(box);
    if (what === 'rules') await rulePicker(box, { off: from().rulesOff ?? [], standards: () => from().standards ?? [], onChange: (rulesOff) => save({ rulesOff }) });
    else await standardPicker(box, { chosen: from().standards ?? [], onChange: (standards) => save({ standards }) });
  };
  host.addEventListener('change', (event) => {
    event.stopPropagation();
    if (event.target.dataset.scope !== undefined) scope = event.target.value;
    else if (event.target.dataset.what !== undefined) what = event.target.value;
    else return;
    draw();
  });
  await draw();
}
