// The settings of the AI models: a list on the left, the chosen one on the right.
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { esc, $, button } from '../ui.js';
import { desktop, invoke } from '../desktop.js';
import { SERVICES, service, serviceName, models, ready } from './services.js';

/** `patch`: the settings being changed: { models, model }. */
export function setup(patch) {
  const found = {};
  const gone = [];
  let at = patch.models.length ? Math.max(0, patch.models.findIndex((m) => m.id === patch.model)) : -1;
  let told = null;
  const add = (kind) => { const s = service(kind); patch.models.push({ id: `m${Date.now().toString(36)}${patch.models.length}`, kind, name: serviceName(kind), url: s.url, key: '', model: s.model }); at = patch.models.length - 1; told = null; };
  const html = () => {
    const m = patch.models[at];
    const line = (g, ko, en, inside) => `<label class="set">${icon(g)}<span>${L(ko, en)}</span>${inside}</label>`;
    const text = (k, more = '') => `<input data-ai="${k}" value="${esc(m[k] ?? '')}" spellcheck="false" autocomplete="off" ${more}>`;
    const list = m && found[m.id];
    const one = !m ? `<p class="lead">${L('연결할 AI를 고르세요. 여러 개를 넣어 두고 툴바에서 바꿔 쓸 수 있습니다.', 'Choose an AI to connect. Set up as many as you like and change between them in the toolbar.')}</p><div class="kinds">${SERVICES.map((s) => `<button type="button" class="tile" data-ai-add="${s.id}">${icon(s.id === 'ollama' ? 'window' : s.id === 'server' ? 'tree' : 'webaddress')}<b>${esc(serviceName(s.id))}</b><small>${s.key ? L('온라인, API 키 필요', 'Online, needs an API key') : s.id === 'ollama' ? L('이 컴퓨터에서, 키 없이', 'On this computer, no key') : L('이 컴퓨터나 회사 안의 서버', 'A server here or in your office')}</small></button>`).join('')}</div>`
      : `${line('options', '종류', 'Service', `<select data-ai="kind">${SERVICES.map((s) => `<option value="${s.id}" ${s.id === m.kind ? 'selected' : ''}>${esc(serviceName(s.id))}</option>`).join('')}</select>`)}
        ${line('name', '이름', 'Name', text('name', 'maxlength="40"'))}${line('webaddress', '주소', 'Address', text('url'))}
        ${line('key', 'API 키', 'API key', text('key', `type="password" placeholder="${m.kept ? L('저장되어 있음 (바꾸려면 새로 입력)', 'Kept (type a new one to change it)') : service(m.kind).key ? L('여기에 붙여 넣으세요', 'Paste it here') : L('필요 없으면 비워 두세요', 'Leave empty if none is needed')}"`))}
        ${line('brain', '모델', 'Model', list?.length ? `<select data-ai="model">${[...new Set([m.model, ...list])].filter(Boolean).map((x) => `<option ${x === m.model ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>` : text('model', `placeholder="${L('‘연결 확인’으로 목록을 불러옵니다', '‘Test’ brings the list')}"`))}
        <div class="pair even">${button('', 'sync', L('연결 확인', 'Test'), { cls: 'ai-test' })}${button('', 'check', L('이 모델 쓰기', 'Use this one'), { cls: 'ai-use', on: patch.model === m.id })}${button('', 'trash', L('지우기', 'Delete'), { cls: 'ai-drop' })}</div>
        <p class="result ${told ? (told.ok ? 'good' : 'bad') : ''}">${esc(told?.text ?? '')}</p>`;
    return `<div class="ai-pane"><div class="ai-list">${patch.models.map((x, i) => `<button type="button" class="${i === at ? 'on' : ''}" data-ai-at="${i}"><i class="dot ${ready(x) ? 'set' : ''}"></i><span><b>${esc(x.name || serviceName(x.kind))}</b><small>${esc(x.model || L('모델 없음', 'no model'))}</small></span>${x.id === patch.model ? icon('check') : ''}</button>`).join('')}${button('', 'plus', L('AI 추가', 'Add an AI'), { cls: `ai-more ${at < 0 ? 'on' : ''}` })}</div><div class="ai-one">${one}</div></div>
      <p class="note">${icon('info')}<span>${desktop ? L('키는 운영 체제의 암호 저장소에만 보관합니다. 요청할 때 도면의 내용이 고른 AI로 보내집니다.', 'Keys are kept only in the credential store of your system. With a wish, what is drawn goes to the AI you chose.') : L('키는 이 브라우저에만 저장됩니다. 함께 쓰는 컴퓨터라면 저장하지 마세요. 요청할 때 도면의 내용이 고른 AI로 보내집니다.', 'Keys are kept in this browser: do not leave them on a shared computer. With a wish, what is drawn goes to the AI you chose.')}</span></p>`;
  };
  const input = (t) => {
    const k = t.dataset.ai;
    const m = patch.models[at];
    if (!k || !m) return;
    if (k !== 'kind') { m[k] = t.value.trim(); if (k === 'key' || k === 'url') delete found[m.id]; return; }
    const s = service(t.value);
    if (m.kept) { gone.push(m.id); m.id = `m${Date.now().toString(36)}k`; }
    Object.assign(m, { kind: s.id, name: serviceName(s.id), url: s.url, model: s.model, key: '', kept: false });
    told = null;
    return true;
  };
  /** Answers true when the pane has to be drawn again. */
  const click = async (b, redraw) => {
    const m = patch.models[at];
    if (b.dataset.aiAdd) { add(b.dataset.aiAdd); return true; }
    if (b.dataset.aiAt) { at = Number(b.dataset.aiAt); told = null; return true; }
    if (b.matches('.ai-more')) { at = -1; return true; }
    if (b.matches('.ai-use')) { patch.model = m.id; return true; }
    if (b.matches('.ai-drop')) { if (m.kept) gone.push(m.id); patch.models.splice(at, 1); if (patch.model === m.id) patch.model = ''; at = Math.min(at, patch.models.length - 1); told = null; return true; }
    if (!b.matches('.ai-test')) return false;
    b.disabled = true;
    try {
      found[m.id] = await models(m, AbortSignal.timeout(15000));
      const n = found[m.id].length;
      if (!m.model && n) [m.model] = found[m.id];
      told = { ok: true, text: n ? L(`연결되었습니다. 모델 ${n}개 가운데 고르세요.`, `Connected. Choose one of ${n} models.`) : L('연결되었지만 모델이 없습니다. 서버에 모델을 먼저 내려받으세요.', 'Connected, but there is no model yet: download one on the server first.') };
      if (m.model && n && !found[m.id].includes(m.model) && m.kind === 'ollama') [m.model] = found[m.id];
    } catch (e) { told = { ok: false, text: e.name === 'TimeoutError' ? L('제때 답이 없습니다.', 'No answer in time.') : e.message }; }
    if (patch.models[at] === m) redraw();
    return false;
  };
  /** Before the settings are kept: keys go where they belong, and a model that can be used is in use. */
  const finish = async () => {
    if (desktop) {
      for (const id of gone) await invoke('ai_key', { model: id, key: '' });
      for (const m of patch.models) if (m.key) { await invoke('ai_key', { model: m.id, key: m.key }); m.key = ''; m.kept = true; }
    }
    if (!patch.models.some((m) => m.id === patch.model && ready(m))) patch.model = patch.models.find(ready)?.id ?? '';
  };
  const reset = () => { gone.push(...patch.models.filter((m) => m.kept).map((m) => m.id)); at = -1; told = null; };
  return { html, input, click, finish, reset };
}
