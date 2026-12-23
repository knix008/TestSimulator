// Settings › AI: the connections (which service, which model, the key), which one is used, and what may
// be sent. Everything else in the program works without any of them.
import { api, errorText } from '../core.js';
import { ctx, attempt } from '../context.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as e } from '../ui/dom.js';
import { showMenu } from '../ui/menu.js';
import { confirmDialog } from '../ui/dialog.js';
import { control, iconButton, optionsHtml, readForm, row, switchHtml, textButton } from '../ui/formkit.js';

const local = (url) => /^https?:\/\/(localhost|127\.|\[::1\])/i.test(url);
const presetName = (p) => p.name || L('직접 적기 (OpenAI 호환)', 'Other (OpenAI-compatible)');

export function aiPane(host) {
  let current = ctx.state.ai.chosen || ctx.state.ai.list[0]?.id || '';
  let presets = [];
  let said = null; // { good, text } under the form
  let models = [];
  const list = () => ctx.state.ai.list;
  const one = () => list().find((p) => p.id === current) ?? null;
  const take = (ai) => { ctx.state.ai = ai; };
  const others = () => ctx.reload();

  function draw() {
    const p = one();
    const { chosen } = ctx.state.ai;
    const sides = list().map((x) => `<button type="button" class="manager-row tall ${x.id === current ? 'on' : ''}" data-id="${x.id}">${icon(local(x.url) ? 'desktop' : 'online')}<span class="two-lines grow"><b>${e(x.name)}</b><small class="muted">${e(x.model || L('모델을 고르세요', 'Choose a model'))}</small></span>${x.id === chosen ? `<span title="${L('사용 중', 'In use')}">${icon('check')}</span>` : ''}</button>`).join('');
    host.innerHTML = `<div class="ai-top">${row('ai', L('사용할 AI', 'AI to use'), `<select data-use>${optionsHtml([['', L('사용 안 함', 'None'), 'aiOff'], ...list().filter((x) => x.model).map((x) => [x.id, x.name === x.model ? x.name : `${x.name} · ${x.model}`, 'ai'])], chosen)}</select>`)}${row('eye', L('보내기 전에 비밀 정보 가리기', 'Mask secrets before sending'), switchHtml('data-mask', ctx.state.settings.aiMaskSource !== false), { tip: L('암호, 키, 토큰으로 보이는 글자를 *로 바꿔 보냅니다', 'Passwords, keys and tokens are replaced with *') })}</div>
      <div class="manager ai-manager"><aside class="manager-side"><div class="manager-tools">${iconButton('add', 'plus', L('연결 추가', 'Add a connection'))}${iconButton('remove', 'trash', L('연결 삭제', 'Delete the connection'), { disabled: !p })}</div><div class="manager-list">${sides || `<p class="muted manager-none">${L('연결이 없습니다. + 를 눌러 추가하세요. AI 없이도 모든 검사를 할 수 있습니다.', 'No connections. Add one with +. Every check works without AI.')}</p>`}</div></aside>
      <section class="manager-form">${p ? `<div class="form-rows">${row('tag', L('이름', 'Name'), control({ id: 'name', label: L('이름', 'Name'), value: p.name }))}${row('hyperlink', L('주소', 'Address'), control({ id: 'url', label: L('주소', 'Address'), value: p.url }))}
        ${row('key', L('API 키', 'API key'), control({ id: 'key', label: L('API 키', 'API key'), type: 'password', value: '', placeholder: p.hasKey ? L('저장되어 있습니다 (바꾸려면 입력)', 'Stored (type to change it)') : local(p.url) ? L('대개 필요 없음', 'Usually not needed') : L('서비스에서 받은 키', 'The key from the service') }))}
        ${row('layers', L('모델', 'Model'), `${control({ id: 'model', label: L('모델', 'Model'), value: p.model })}${textButton('models', 'list', L('목록…', 'List…'), { tip: L('서비스에서 쓸 수 있는 모델을 가져옵니다', 'Fetches the models of the service') })}`)}
        ${p.kind === 'anthropic' || p.kind === 'openai' ? row('gauge', L('생각하는 정도', 'Effort'), `<select data-f="effort">${optionsHtml([['', L('모델의 기본값', 'The model’s own')], ['low', L('낮게', 'Low')], ['medium', L('보통', 'Medium')], ['high', L('높게', 'High')]], p.effort)}</select>`) : ''}</div>
        <div class="ai-form-foot">${textButton('test', 'plug', L('연결 시험', 'Test the connection'))}<div class="ai-said" aria-live="polite">${said ? `<p class="test-line ${said.wait ? '' : said.good ? 'good' : 'bad'}">${icon(said.wait ? 'sync' : said.good ? 'check' : 'error', said.wait ? 'icon spin' : 'icon')}<span>${e(said.text)}</span></p>` : ''}</div></div>
        <p class="settings-note">${icon('info')}<span>${local(p.url) ? L('이 컴퓨터에서 도는 모델입니다. 내용이 밖으로 나가지 않습니다.', 'This model runs on this computer. Nothing leaves it.') : L('AI 기능을 쓸 때만 발견 항목의 내용이 이 서비스로 갑니다. 요금과 보관 기간은 서비스의 약관을 따릅니다.', 'Findings are sent to this service only when you use an AI function. Its terms decide cost and retention.')}</span></p>` : `<div class="empty-state">${icon('ai')}<b>${L('AI 연결은 선택 사항입니다', 'AI is optional')}</b><span>${L('Claude, OpenAI, Gemini 같은 서비스나 이 컴퓨터의 Ollama를 연결할 수 있습니다.', 'Connect a service such as Claude, OpenAI or Gemini, or Ollama on this computer.')}</span></div>`}</section></div>`;
  }
  const say = (good, text, wait = false) => { said = { good, text, wait }; draw(); };
  /** Stores what the form says. */
  async function save(extra = {}) {
    const p = one();
    if (!p) return;
    const v = readForm(host.querySelector('.manager-form'));
    const { hasKey, ...provider } = { ...p, name: v.name, url: v.url, model: v.model.trim(), effort: v.effort ?? p.effort, ...extra };
    const { id, ai } = await api('aiSave', { provider, ...(v.key ? { key: v.key } : {}) });
    current = id;
    // The first connection that can be used is used.
    take(!ai.chosen && provider.model && !p.model ? await api('aiUse', { id }) : ai);
    others();
  }
  const add = (preset) => attempt(async () => {
    const { ai, id } = await api('aiSave', { provider: { id: '', kind: preset.kind, name: preset.name || L('새 연결', 'New connection'), url: preset.url || 'http://127.0.0.1:8000/v1', model: preset.model ?? '', effort: '' } });
    take(ai); current = id; said = null; others(); draw();
    host.querySelector('[data-f="key"]')?.focus();
  });
  host.addEventListener('change', attempt(async (event) => {
    const el = event.target;
    if (el.matches('[data-use]')) { take(await api('aiUse', { id: el.value })); others(); draw(); return; }
    if (el.matches('[data-mask]')) { ctx.state.settings.aiMaskSource = el.checked; await api('saveSettings', { settings: { aiMaskSource: el.checked } }); return; }
    if (el.closest('.manager-form')) { try { await save(); said = null; draw(); } catch (error) { say(false, errorText(error).split('\n')[0]); } }
  }));
  host.addEventListener('click', attempt(async (event) => {
    const id = event.target.closest('[data-id]')?.dataset.id;
    if (id) { current = id; said = null; draw(); return; }
    const button = event.target.closest('[data-act]');
    const a = button?.dataset.act;
    if (a === 'add') showMenu(presets.map((p) => ({ label: presetName(p), icon: p.local ? 'desktop' : p.own ? 'edit' : 'online', run: add(p) })), button);
    if (a === 'remove') { const p = one(); if (p && await confirmDialog({ title: L('연결 삭제', 'Delete the connection'), message: L(`"${p.name}" 연결과 저장한 키를 지울까요?`, `Delete “${p.name}” and its stored key?`), yes: L('삭제', 'Delete'), danger: true, icon: 'trash' }) === 'yes') { take(await api('aiDelete', { id: p.id })); current = list()[0]?.id ?? ''; said = null; others(); draw(); } }
    if (a === 'test') { await save(); say(true, L('시험하는 중…', 'Testing…'), true); try { await api('aiTest', { id: current }); say(true, L('연결됩니다. 모델이 대답했습니다.', 'It works: the model answered.')); } catch (error) { say(false, errorText(error).replace('\n', ' ')); } }
    if (a === 'models') {
      await save(); say(true, L('모델 목록을 가져오는 중…', 'Fetching the models…'), true);
      try { models = await api('aiModels', { id: current }); } catch (error) { say(false, errorText(error).replace('\n', ' ')); return; }
      said = null; draw();
      if (!models.length) { say(false, L('쓸 수 있는 모델이 없습니다', 'No models are available')); return; }
      showMenu(models.map((m) => ({ label: m, icon: 'layers', checked: m === one()?.model, run: attempt(async () => { await save({ model: m }); draw(); }) })), host.querySelector('[data-act="models"]'));
    }
  }));
  draw();
  api('aiPresets').then((l) => { presets = l; }).catch(ctx.fail);
}
