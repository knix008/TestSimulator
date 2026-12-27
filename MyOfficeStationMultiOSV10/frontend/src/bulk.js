// Many people at once: from a file and into one, their faces, to the terminals.
import { L, problem } from './i18n.js';
import { icon } from './icons.js';
import { $, button, confirm, dialog, esc, say } from './ui.js';
import { get, post } from './api.js';
import { saveFile, table } from './kit.js';

/** A file as text. Spreadsheets in Korea still write CP949. */
async function read(file) {
  const b = await file.arrayBuffer();
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('euc-kr').decode(b); }
}
const choose = (accept, many = false) => new Promise((done) => { const i = Object.assign(document.createElement('input'), { type: 'file', accept, multiple: many }); i.onchange = () => done([...i.files]); i.oncancel = () => done([]); i.click(); });
const refusals = (r) => (r.refused.length ? `<h3>${L('넣지 못하는 줄', 'Lines that cannot be taken')}</h3><div class="scroll tall">${table([{ label: L('줄', 'Line'), cell: (x) => x.line }, { label: L('번호', 'Number'), cell: (x) => esc(x.pin || '–') }, { label: L('이름', 'Name'), cell: (x) => esc(x.name || '–') }, { label: L('이유', 'Why'), cell: (x) => esc(problem(x.why)) }], r.refused.slice(0, 200), 'line')}</div>` : '');
const counts = (r) => `<dl class="sums"><div><dt>${L('줄', 'Lines')}</dt><dd>${r.total}</dd></div><div><dt>${L('새로 등록', 'New')}</dt><dd>${r.added}</dd></div><div><dt>${L('바뀜', 'Changed')}</dt><dd>${r.changed}</dd></div><div><dt>${L('그대로', 'As before')}</dt><dd>${r.same}</dd></div><div><dt>${L('건너뜀', 'Skipped')}</dt><dd>${r.skipped}</dd></div><div><dt>${L('출입 중지', 'Stopped')}</dt><dd>${r.stopped}</dd></div><div class="${r.refused.length ? 'bad' : ''}"><dt>${L('못 넣음', 'Refused')}</dt><dd>${r.refused.length}</dd></div></dl>`;

const SAMPLE = () => `\ufeff${L('번호,이름,부서1,부서2,부서3,직위,카드,출입 그룹,시작일,종료일,사용\r\n2001,홍길동,본사,연구소,1팀,책임,702001,전 직원,,,1\r\n', 'pin,name,department1,department2,department3,title,card,groups,starts,ends,active\r\n2001,Alex Doe,Head office,Laboratory,Team 1,Engineer,702001,Everybody,,,1\r\n')}`;
/** From a file (CSV, or JSON): first what it would do, then for real. True when something changed. */
export async function importPeople(given) {
  let text = given; let name = ''; let report = null; let changed = false;
  await dialog({
    id: 'import', icon: 'import', title: L('사용자 대량 등록·업데이트', 'Import or update many people'), width: 720,
    body: `<div class="pair">${button('file', 'open', L('파일 고르기', 'Choose a file'), { cls: 'primary' })}${button('sample', 'export', L('빈 양식 받기', 'Get a template'))}<span class="hint file"></span></div>
      <p class="note">${icon('info')}<span>${L('CSV(쉼표, 세미콜론, 탭)나 JSON 파일입니다. ‘번호’ 열은 꼭 있어야 하고, 번호가 같은 사람은 바뀝니다. 파일에 없는 열과 빈 비밀번호는 그대로 둡니다. 부서는 ‘본사/연구소/1팀’처럼 쓰거나 부서1, 부서2, … 열로 나눕니다. 출입 그룹이 여럿이면 ;로 나눕니다.', 'A CSV file (comma, semicolon or tab) or JSON. The column pin is needed; people with the same number are changed. Columns that are not there stay as they are. Departments are written Head office/Laboratory/Team 1, or in columns department1, department2, … Several access groups are divided by ;.')}</span></p>
      <label class="field"><span>${L('무엇을 할까요', 'What to do')}</span><select data-k="mode"><option value="both">${L('새로 등록하고, 있는 사람은 바꾸기', 'Add new people and change the others')}</option><option value="add">${L('새 사람만 등록', 'Only add new people')}</option><option value="update">${L('있는 사람만 바꾸기', 'Only change people who are there')}</option></select></label>
      <label class="tick"><input type="checkbox" data-k="missing"><span>${L('파일에 없는 사람은 출입 중지 (퇴사자 정리)', 'Stop everybody who is not in the file')}</span></label><p class="error" role="alert"></p><div class="report"></div>`,
    buttons: [['cancel', 'close', L('닫기', 'Close')], ['go', 'import', L('가져오기', 'Import'), true]],
    mount: (box) => {
      const go = $('[data-b=go]', box); go.disabled = true;
      const look = async () => {
        if (text == null) return;
        const bad = $('.error', box); bad.textContent = ''; $('.report', box).innerHTML = `<p class="hint">${L('살펴보는 중…', 'Looking…')}</p>`; go.disabled = true;
        try { report = await post('people/bulk', { text, dry: true, mode: $('[data-k=mode]', box).value, missing: $('[data-k=missing]', box).checked ? 'stop' : 'keep' }); $('.report', box).innerHTML = `${counts(report)}${refusals(report)}`; go.disabled = !(report.added + report.changed + report.stopped); } catch (x) { $('.report', box).innerHTML = ''; bad.textContent = problem(x); }
        box.edited = false;
      };
      box.addEventListener('change', look); look();
      box.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-act]')?.dataset.act;
        if (b === 'sample') await saveFile(L('사용자-양식.csv', 'people-template.csv'), SAMPLE());
        if (b === 'file') { const [f] = await choose('.csv,.tsv,.txt,.json,text/csv,application/json'); if (f) { text = await read(f); name = f.name; $('.file', box).textContent = name; await look(); } }
      });
    },
    press: async (b, box) => {
      if (b !== 'go') return true;
      const missing = $('[data-k=missing]', box).checked ? 'stop' : 'keep';
      if (report.stopped && !(await confirm(L('출입 중지', 'Stop people'), L(`파일에 없는 ${report.stopped}명은 더 이상 들어올 수 없습니다. 계속할까요?`, `${report.stopped} people who are not in the file can no longer come in. Go on?`), L('계속', 'Go on')))) return false;
      try { const r = await post('people/bulk', { text, mode: $('[data-k=mode]', box).value, missing }); changed = true; say(L(`새로 ${r.added}명, 바뀜 ${r.changed}명, 못 넣음 ${r.refused.length}줄`, `${r.added} new, ${r.changed} changed, ${r.refused.length} refused`), r.refused.length > 0); return true; } catch (x) { $('.error', box).textContent = problem(x); return false; }
    },
  });
  return changed;
}

/** `chosen`: marked people; `shown`: those in the list; `all`: how many there are. */
export async function exportPeople(chosen, shown, all) {
  const scopes = [...(chosen.length ? [['chosen', L(`고른 사람 ${chosen.length}명`, `The ${chosen.length} marked`)]] : []), ...(shown.length !== all ? [['shown', L(`목록에 보이는 ${shown.length}명`, `The ${shown.length} in the list`)]] : []), ['all', L(`모두 ${all}명`, `All ${all}`)]];
  await dialog({
    id: 'export', icon: 'export', title: L('사용자 내보내기', 'Export people'), width: 520,
    body: `<label class="field"><span>${L('누구를', 'Whom')}</span><select data-k="who">${scopes.map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select></label><label class="field"><span>${L('형식', 'Format')}</span><select data-k="format"><option value="csv">${L('CSV (엑셀에서 열기)', 'CSV (for spreadsheets)')}</option><option value="json">${L('JSON (다른 프로그램, 다른 서버)', 'JSON (for programs and other servers)')}</option></select></label>
      <label class="tick faces-too" hidden><input type="checkbox" data-k="faces"><span>${L('얼굴 사진과 얼굴 특징 포함', 'With face photos and face numbers')}</span></label><p class="hint warn" hidden>${icon('shield')}<span>${L('얼굴 정보는 생체 정보입니다. 파일은 암호화되지 않으니 옮긴 뒤 꼭 지우세요.', 'Faces are biometric data. The file is not encrypted: delete it once it has served its purpose.')}</span></p><p class="error" role="alert"></p>`,
    buttons: [['cancel', 'close', L('취소', 'Cancel')], ['ok', 'export', L('내보내기', 'Export'), true]],
    mount: (box) => { const show = () => { const j = $('[data-k=format]', box).value === 'json'; $('.faces-too', box).hidden = !j; $('.warn', box).hidden = !j || !$('[data-k=faces]', box).checked; }; box.addEventListener('change', () => { show(); box.edited = false; }); show(); },
    press: async (b, box) => {
      if (b !== 'ok') return true;
      const who = $('[data-k=who]', box).value; const format = $('[data-k=format]', box).value;
      try { const f = await post('people/export', { format, faces: format === 'json' && $('[data-k=faces]', box).checked, ids: { chosen, shown }[who] ?? [] }); await saveFile(f.name, f.text); return true; } catch (x) { $('.error', box).textContent = problem(x); return false; }
    },
  });
}

/** A picture small enough for terminals: a JPEG, at most 640 on the longer side. */
export async function small(source) {
  const img = source instanceof HTMLVideoElement ? source : await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('photo')); i.src = source; });
  const [w, h] = [img.videoWidth ?? img.naturalWidth, img.videoHeight ?? img.naturalHeight];
  if (!w) throw new Error('photo');
  const k = Math.min(1, 640 / Math.max(w, h));
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(w * k), height: Math.round(h * k) });
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.88).split(',')[1];
}
/** Photos named by number (1001.jpg, 1001_Kim.png): each becomes the face of that person. */
export async function facesFromFiles(given) {
  let files = given ?? []; let changed = false; let stop = false;
  await dialog({
    id: 'faces', icon: 'face', title: L('얼굴 사진 여러 장 등록', 'Register many faces'), width: 620,
    body: `<div class="pair">${button('file', 'open', L('사진 고르기', 'Choose photos'), { cls: 'primary' })}<span class="hint file"></span></div><p class="note">${icon('info')}<span>${L('파일 이름이 사용자 번호로 시작해야 합니다. 예: 1001.jpg, 1001_홍길동.png. 서버가 사진에서 얼굴 특징을 뽑아 얼굴 인식기로 보냅니다.', 'The name of each file begins with the person’s number: 1001.jpg, 1001_Doe.png. The server takes the face from the photo and sends it to the face terminals.')}</span></p><label class="tick"><input type="checkbox" data-k="consent"><span>${L('모두 본인이 얼굴 사진 사용에 동의했습니다.', 'All of them consent to the use of their photo.')}</span></label><progress max="1" value="0" hidden></progress><p class="error" role="alert"></p><div class="report"></div>`,
    buttons: [['cancel', 'close', L('닫기', 'Close')], ['go', 'face', L('등록', 'Register'), true]],
    mount: (box) => {
      const show = () => { $('.file', box).textContent = files.length ? L(`${files.length}장`, `${files.length} photos`) : ''; $('[data-b=go]', box).disabled = !files.length || !$('[data-k=consent]', box).checked; box.edited = false; };
      box.addEventListener('change', show); show();
      box.addEventListener('click', async (e) => { if (e.target.closest('[data-act=file]')) { const f = await choose('image/*', true); if (f.length) { files = f; show(); } } });
    },
    press: async (b, box) => {
      if (b !== 'go') { stop = true; return true; }
      const go = $('[data-b=go]', box); const bar = $('progress', box); go.disabled = true; bar.hidden = false;
      const sum = { total: files.length, added: 0, changed: 0, same: 0, skipped: 0, stopped: 0, refused: [] };
      try {
        for (let i = 0; i < files.length && !stop; i += 50) {
          const rows = []; const lines = [];
          for (const [n, f] of files.slice(i, i + 50).entries()) {
            const pin = /^\d+/.exec(f.name)?.[0] ?? ''; const url = URL.createObjectURL(f);
            try { if (!pin) throw new Error('pin'); rows.push({ pin, photo: await small(url), consent: true }); lines.push([i + n + 1, f.name]); } catch (x) { sum.refused.push({ line: i + n + 1, pin, name: f.name, why: x.message }); } finally { URL.revokeObjectURL(url); }
          }
          const r = rows.length ? await post('people/bulk', { rows, mode: 'update' }) : null;
          if (r) { sum.changed += r.changed; sum.same += r.same; sum.skipped += r.skipped; for (const x of r.refused) sum.refused.push({ ...x, line: lines[x.line - 1][0], name: lines[x.line - 1][1] }); changed ||= r.changed > 0; }
          bar.value = Math.min(1, (i + 50) / files.length);
        }
        if (box.isConnected) $('.report', box).innerHTML = `${counts(sum)}${sum.skipped ? `<p class="hint">${L('건너뜀: 그 번호의 사용자가 없습니다.', 'Skipped: there is nobody with that number.')}</p>` : ''}${refusals(sum)}`;
      } catch (x) { if (box.isConnected) $('.error', box).textContent = problem(x); }
      files = []; go.disabled = true; bar.hidden = true;
      return false;
    },
  });
  return changed;
}

/** To every terminal, or some: everybody, or those marked. */
export async function sendPeople(ids = []) {
  const devices = (await get('devices')).filter((d) => d.approved);
  if (!devices.length) { say(L('승인된 단말기가 없습니다.', 'There is no approved terminal.'), true); return; }
  await dialog({
    id: 'send', icon: 'send', title: L('단말기로 보내기', 'Send to terminals'), width: 520,
    body: `<p>${ids.length ? L(`고른 ${ids.length}명의 정보, 권한, 얼굴을 다시 보냅니다.`, `Sends data, rights and faces of the ${ids.length} marked people again.`) : L('모든 사용자의 정보, 권한, 얼굴을 다시 보냅니다. 평소에는 바뀔 때마다 저절로 보냅니다.', 'Sends data, rights and faces of everybody again. Changes are sent by themselves as they happen.')}</p><div class="ticks tall">${devices.map((d) => `<label class="tick"><input type="checkbox" data-sn="${esc(d.sn)}" checked><span>${esc(d.name || d.sn)}</span>${d.fast ? `<small>${L('한 번에 받음', 'takes all at once')}</small>` : ''}${d.online ? '' : `<small>${L('끊김: 다시 연결되면 받음', 'offline: gets it later')}</small>`}</label>`).join('')}</div><p class="error" role="alert"></p>`,
    buttons: [['cancel', 'close', L('취소', 'Cancel')], ['ok', 'send', L('보내기', 'Send'), true]],
    press: async (b, box) => {
      if (b !== 'ok') return true;
      const sns = [...box.querySelectorAll('[data-sn]:checked')].map((i) => i.dataset.sn); if (!sns.length) return false;
      try { const r = await post('people/send', { ids, sns }); say(L(`단말기 ${r.devices}대로 보냅니다.`, `Sending to ${r.devices} terminals.`)); return true; } catch (x) { $('.error', box).textContent = problem(x); return false; }
    },
  });
}
