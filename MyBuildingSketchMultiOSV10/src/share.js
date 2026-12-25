// Time, choices and people: phases, design options, worksets, linked buildings, merging, files of
// other programs, and changing the building in words.
import { ask, bytes } from './engine.js';
import { L, problem } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, dialog, form, grid, pickFile, say } from './ui.js';
import * as ai from './ai.js';

export async function manage(app, first = 'phases') {
  let tab = first;
  const i = app.state.info;
  const phases = (i.phases ?? [L('기존', 'Existing'), L('신축', 'New')]).map((name) => ({ name }));
  const options = (i.options ?? []).map((o) => ({ ...o, names: o.names.join(', ') }));
  const worksets = (i.worksets ?? []).map((name) => ({ name, on: !app.look.worksets_off?.includes(name) }));
  let phase = app.look.phase ?? '';
  const tabs = [['phases', 'phases', '공정 단계', 'Phases'], ['options', 'options', '설계 옵션', 'Design options'], ['worksets', 'worksets', '작업 세트', 'Worksets']];
  const write = () => {
    const info = { phases: phases.map((p) => p.name).filter(Boolean), worksets: worksets.map((w) => w.name).filter(Boolean), options: options.filter((o) => o.set).map((o) => { const names = o.names.split(',').map((x) => x.trim()).filter(Boolean); return { set: o.set, names, now: names.includes(o.now) ? o.now : names[0] ?? '' }; }) };
    app.look = { ...app.look, phase: phase === '' ? null : Number(phase), worksets_off: worksets.filter((w) => !w.on).map((w) => w.name) };
    app.do(() => ask('info', { info }));
  };
  const r = await dialog({
    id: 'manage', icon: 'phases', title: L('단계·옵션·작업 세트', 'Phases, options and worksets'), width: 680, body: '<div data-pane></div>',
    buttons: [['cancel', 'close', L('취소', 'Cancel')], ['ok', 'check', L('적용', 'Apply'), true]],
    mount: (box) => {
      const pane = $('[data-pane]', box);
      const draw = () => {
        pane.innerHTML = `<div class="tabs">${tabs.map(([id, g, k, e]) => `<button type="button" class="${id === tab ? 'on' : ''}" data-tab="${id}">${icon(g)}<span>${L(k, e)}</span></button>`).join('')}</div>${tab === 'phases' ? `<p class="note">${icon('info')}<span>${L('부재마다 세워지는 단계와 철거되는 단계를 속성에서 정합니다. 보는 단계에서 철거되는 것은 빨갛게 나옵니다.', 'Each element has a phase it is built in and one it is taken down in. What goes in the phase shown is red.')}</span></p><label class="field"><span>${L('보는 단계', 'Phase shown')}</span><select data-phase><option value="">${L('모두 함께', 'All together')}</option>${phases.map((p, k) => `<option value="${k}" ${String(phase) === String(k) ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>` : `<p class="note">${icon('info')}<span>${tab === 'options' ? L('한 묶음의 옵션 가운데 ‘보임’만 도면, 물량, 3D에 나옵니다. ‘확정’하면 나머지는 지워집니다.', 'Of each set only the option shown is in drawings, quantities and 3D. Accepting it deletes the others.') : L('부재를 작업 세트로 나누어 함께 켜고 끕니다. 파일을 나누어 일한 뒤에는 ‘병합’으로 합칩니다.', 'Groups elements by who works on them, to switch on and off together. After working in separate files bring them together with Merge.')}</span></p>`}<div data-g></div>`;
        const host = $('[data-g]', pane);
        if (tab === 'phases') { $('[data-phase]', pane).onchange = (e) => { phase = e.target.value; }; grid(host, [{ k: 'name', label: L('단계 (앞에서부터)', 'Phases in order') }], phases, { blank: (x) => ({ name: L(`${x.length + 1}단계`, `Phase ${x.length + 1}`) }) }); }
        if (tab === 'options') { grid(host, [{ k: 'set', label: L('묶음', 'Set') }, { k: 'names', label: L('옵션 (쉼표로)', 'Options, separated by commas') }, { k: 'now', label: L('보임', 'Shown') }], options, { blank: (x) => ({ set: L(`옵션 묶음 ${x.length + 1}`, `Set ${x.length + 1}`), names: 'A, B', now: 'A' }) }); if (i.options?.length) host.insertAdjacentHTML('beforeend', `<h3>${L('확정', 'Accept')}</h3><div class="chips flow">${i.options.map((o) => `<button type="button" class="btn" data-accept="${esc(o.set)}">${icon('check')}<span>${esc(`${o.set}: ${o.now}`)}</span></button>`).join('')}</div>`); }
        if (tab === 'worksets') grid(host, [{ k: 'name', label: L('이름', 'Name') }, { k: 'on', label: L('보임', 'Shown'), type: 'check', width: 70 }], worksets, { blank: (x) => ({ name: L(`작업 세트 ${x.length + 1}`, `Workset ${x.length + 1}`), on: true }) });
      };
      pane.addEventListener('click', (e) => { const t = e.target.closest('[data-tab]'); if (t) { tab = t.dataset.tab; draw(); } const a = e.target.closest('[data-accept]'); if (a) { app.do(() => ask('accept', { set: a.dataset.accept })); $('[data-x]', box).click(); } });
      draw();
    },
  });
  if (r === 'ok') write();
}

export async function links(app) {
  const rows = structuredClone(app.state.links);
  const was = structuredClone(rows);
  const r = await dialog({
    id: 'links', icon: 'link', title: L('연결된 건물', 'Linked buildings'), width: 720,
    body: `<p class="note">${icon('info')}<span>${L('다른 건물 파일을 제자리에 겹쳐 봅니다. 3D, 평면, 간섭 검토에 함께 나오지만 여기서 고치지는 않습니다.', 'Shows other building files in place. They appear in 3D and plans but are not changed here.')}</span></p><div data-g></div>`,
    buttons: [['add', 'open', L('파일 연결…', 'Link a file…')], ['cancel', 'close', L('취소', 'Cancel')], ['ok', 'check', L('적용', 'Apply'), true]],
    mount: (box) => {
      const f = (k, label) => ({ k, label, type: 'number', width: 116 });
      const draw = () => { grid($('[data-g]', box), [{ k: 'name', label: L('건물', 'Building') }, f('x', 'X'), f('y', 'Y'), f('z', 'Z'), f('rot', L('회전(°)', 'Turn (°)'))], rows); $('[data-plus]', box)?.remove(); };
      box.draw = draw; draw();
    },
    press: async (b, box) => {
      if (b !== 'add') return true;
      const f = await pickFile('.mbs,.ifc,.json');
      if (f) { const id = app.do(() => ask('link', { text: f.text, name: f.name.replace(/\.\w+$/, ''), format: /\.ifc$/i.test(f.name) ? 'ifc' : '' })); if (id) { const l = app.state.links.find((x) => x.id === id); rows.push({ ...l }); was.push({ ...l }); box.draw(); } }
      return false;
    },
  });
  if (r !== 'ok') return;
  app.do(() => { for (const l of was) { const now = rows.find((x) => x.id === l.id); if (!now) ask('unlink', { id: l.id }); else if (JSON.stringify(now) !== JSON.stringify(l)) ask('moveLink', { id: l.id, x: now.x ?? 0, y: now.y ?? 0, z: now.z ?? 0, rot: now.rot ?? 0 }); } });
}

/** Brings in what somebody else did since both started from the same file. */
export async function merge(app) {
  const r = await dialog({ id: 'merge', icon: 'merge', title: L('병합', 'Merge'), width: 540, body: `<p>${L('같은 파일에서 나뉘어 따로 고친 두 건물을 하나로 합칩니다. 먼저 나뉘기 전의 파일, 다음에 상대의 파일을 고르세요. 같은 값을 둘 다 고친 곳은 내 것을 남기고 알려 줍니다.', 'Brings together two buildings that were changed separately from one file. Choose the file from before, then the other person’s file. Where both changed the same value mine stays, and you are told.')}</p>`, buttons: [['cancel', 'close', L('취소', 'Cancel')], ...(app.base ? [['mine', 'open', L('연 파일이 원본', 'Opened file is the base')]] : []), ['pick', 'open', L('파일 고르기…', 'Choose files…'), true]] });
  if (!r || r === 'cancel') return;
  const base = r === 'mine' ? app.base : (await pickFile('.mbs,.json'))?.text;
  if (!base) return;
  const theirs = await pickFile('.mbs,.json');
  if (theirs) merged(app, base, theirs.text);
}
export function merged(app, base, theirs) {
  const both = app.do(() => ask('merge', { base, theirs }));
  if (!both) return false;
  if (both.length) dialog({ id: 'both', icon: 'merge', title: L('둘 다 고친 곳', 'Changed on both sides'), width: 520, body: `<p>${L(`${both.length}곳에서 내 값을 남겼습니다.`, `Mine was kept in ${both.length} places.`)}</p><ul class="plain">${both.slice(0, 100).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` });
  else say(L('합쳤습니다. 겹친 곳이 없습니다.', 'Merged. Nothing was changed on both sides.'));
  return true;
}

export async function importFile(app, format) {
  if (format === 'ifc' && !(await app.leave())) return;
  const f = await pickFile(`.${format}`);
  if (f) await imported(app, format, f.text);
}
export async function imported(app, format, text) {
  if (format === 'ifc') {
    say(L('읽고 있습니다…', 'Reading…'));
    await new Promise((r) => setTimeout(r, 30));
    try { ask('import', { format, text }); app.opened(); app.saved = false; app.arrange(); say(L('IFC를 열었습니다.', 'The IFC file is open.')); } catch (e) { say(problem(e), true); }
    return;
  }
  // A drawing needs a plan to lie in.
  if (app.view === 'start') app.show('plan');
  const layers = [...new Set([...text.matchAll(/\r?\n\s*8\r?\n([^\r\n]+)/g)].map((m) => m[1].trim()))].slice(0, 200);
  const v = await form({ id: 'dxf', icon: 'import', title: L('DXF 가져오기', 'Import DXF'), note: L('지금 층의 평면에 상세선으로 놓입니다. 벽으로 만들 레이어를 고를 수 있습니다.', 'It is laid into the plan of this level as detail lines. One layer can become walls.'), fields: [{ k: 'unit', label: L('한 단위의 길이', 'One unit is'), type: 'select', options: [['0', L('파일이 말하는 대로', 'As the file says')], ['1', '1 mm'], ['10', '1 cm'], ['1000', '1 m'], ['25.4', '1 in'], ['304.8', '1 ft']] }, { k: 'walls', label: L('벽으로 만들 레이어', 'Layer to turn into walls'), type: 'select', options: [['', L('없음', 'None')], ...layers.map((x) => [x, x])] }] });
  if (!v) return;
  const n = app.do(() => ask('import', { format, text, level: app.level, unit: Number(v.unit), walls: v.walls }));
  if (n) { app.plan.fit(); say(L(`선과 글 ${n}개를 가져왔습니다.`, `${n} lines and texts came in.`)); }
}

/** Changing the building in words, with the AI model chosen in the toolbar. */
export async function editByWords(app) {
  const m = app.model;
  if (!m) { say(L('말로 고치려면 도구 모음에서 AI 모델을 고르세요.', 'Choose an AI model in the toolbar to change the building in words.'), true); app.settings('ai'); return; }
  const ids = [...app.selected];
  const wishes = L(['선택한 벽을 600 높이고 바깥쪽 벽마다 창을 두 개씩 내 줘', '이 층의 빈 방에 회의실 가구를 놓아 줘', '남쪽 벽을 1 m 밖으로 옮기고 실을 다시 만들어 줘'], ['Raise the chosen walls by 600 and put two windows into each outside wall', 'Furnish the empty rooms of this level as meeting rooms', 'Move the south wall 1 m outwards and make the rooms again']);
  let stop = null;
  await dialog({
    id: 'aiedit', icon: 'wand', title: L('말로 고치기', 'Change in words'), width: 620,
    body: `<p class="note">${icon('link')}<span>${esc(m.name)} · ${esc(m.model)} — ${ids.length ? L(`선택한 부재 ${ids.length}개를 보냅니다.`, `sends the ${ids.length} chosen elements.`) : L('이 층의 부재를 보냅니다.', 'sends the elements of this level.')}</span></p><label class="wide"><span>${L('무엇을 바꿀까요?', 'What should change?')}</span><textarea rows="4" data-wish autofocus></textarea></label><div class="chips">${wishes.map((w) => `<button type="button" class="btn" data-w>${esc(w)}</button>`).join('')}</div><p class="error" data-error hidden></p>`,
    buttons: [['cancel', 'close', L('취소', 'Cancel')], ['go', 'wand', L('고치기', 'Change it'), true]],
    mount: (box) => box.addEventListener('click', (e) => { const w = e.target.closest('[data-w]'); if (w) $('[data-wish]', box).value = w.textContent; }),
    press: async (b, box) => {
      if (b !== 'go') { stop?.abort(); return true; }
      if (stop) return false;
      const fail = (t) => { const p = $('[data-error]', box); p.textContent = t; p.hidden = false; };
      const wish = $('[data-wish]', box).value.trim();
      if (!wish) { fail(L('바꿀 것을 적어 주세요.', 'Say what should change.')); return false; }
      stop = new AbortController();
      const go = $('[data-b=go]', box);
      go.disabled = true;
      try {
        const r = ask('aiEdit', { answer: await ai.edit(m, wish, ids, app.level, stop.signal) });
        app.changed();
        say(r.say || L(`${r.steps}가지를 바꾸었습니다.`, `${r.steps} changes made.`));
        return true;
      } catch (e) { if (e.name !== 'AbortError') fail(problem(e)); return false; } finally { stop = null; go.disabled = false; }
    },
  });
  stop?.abort();
}
export const text = () => new TextDecoder().decode(bytes('save'));
