// The AI connection: which AI is chosen, connecting to it by itself, the windows that ask for what is missing (a key, an address, a
// sign-in, a program), the drop-down in the top bar and the page in the Preferences.
import { AiError, PROVIDERS, chat, cleanUrl, flatten, listModels, normalizeAi, pickModel, providerById } from '../ai/providers.js';
import { aiSend, askProgram, hasKey, programModels, programState, setKey, signIn, startServer } from '../platform/ai.js';
import { isTauri, openExternal } from '../platform/native.js';
import { openDialog } from './dialogs.js';
import { h } from './dom.js';
import { t } from './i18n.js';
import { icon } from './icons.js';
import { openMenuBelow } from './menus.js';
import { button, row, select, toggle } from './widgets.js';

const about = (p) => t(p.en, p.ko);
const nameOf = (p) => (p.id === 'custom' ? t('Other Server', '다른 서버') : p.name);
const modelName = (p, m) => (m === '' ? t('Its own default', '프로그램 기본값') : m);
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** What went wrong, for the user. */
export function aiErrorText(error, p) {
  const detail = error?.message ?? String(error);
  switch (error?.code) {
    case 'auth': return t(`${nameOf(p)} did not accept the key or the account: ${detail}`, `${nameOf(p)}에서 키나 계정을 받아들이지 않았습니다: ${detail}`);
    case 'offline': return !isTauri && p.kind === 'server'
      ? t(`Could not reach ${nameOf(p)}. A local server must allow this page's address (for Ollama: the OLLAMA_ORIGINS setting); the desktop program needs no such setting.`, `${nameOf(p)}에 연결할 수 없습니다. 로컬 서버는 이 페이지의 주소를 허용해야 합니다(Ollama는 OLLAMA_ORIGINS 설정). 데스크톱 프로그램에서는 필요 없습니다.`)
      : t(`Could not reach ${nameOf(p)}: ${detail}`, `${nameOf(p)}에 연결할 수 없습니다: ${detail}`);
    case 'noModel': return t('No model is chosen.', '모델을 선택하지 않았습니다.');
    case 'refusal': return t('The AI declined this request.', 'AI가 이 요청을 거절했습니다.');
    case 'shape': return t(`The answer could not be read: ${detail}`, `답을 읽을 수 없습니다: ${detail}`);
    default: return detail;
  }
}

export function createAi(app) {
  const { settings } = app;
  settings.ai = normalizeAi(settings.ai);
  const state = { status: 'off', models: [], error: '' };
  const listeners = new Set();
  let turn = 0;
  const current = () => providerById(settings.ai.provider);
  const config = (p = current()) => settings.ai.providers[p.id];
  const changed = () => { for (const f of listeners) f(); };
  const set = (status, more = {}) => { Object.assign(state, { status, error: '' }, more); changed(); };

  // ── Asking for what is missing
  /** A window with a few lines, fields and buttons. Resolves to the values, or null when closed. `check` may say what is wrong. */
  function prompt({ p, lines, fields = [], link = null, action, check = async () => null, poll = null }) {
    return new Promise((resolve) => {
      // Closing waits for the window to have opened: a quick press must not be lost.
      let opened = null;
      const close = () => opened?.then((d) => d?.close());
      let result = null;
      const problem = h('p', { className: 'ai-problem', dataset: { testid: 'ai-problem' } });
      const inputs = fields.map((f) => h('input', { type: f.secret ? 'password' : 'text', className: 'text-field', value: f.value ?? '', placeholder: f.placeholder, spellcheck: false, autocomplete: 'off', dataset: { testid: f.testid }, onKeydown: (e) => { if (e.key !== 'Escape') e.stopPropagation(); if (e.key === 'Enter') go(); } }));
      const accept = button(action, () => go(), { className: 'primary', icon: 'check', testid: 'ai-prompt-ok' });
      const finish = (values) => { result = values; close(); };
      async function go() {
        if (accept.disabled) return;
        accept.disabled = true;
        problem.textContent = '';
        const values = Object.fromEntries(fields.map((f, i) => [f.name, inputs[i].value.trim()]));
        let wrong;
        try { wrong = await check(values); } catch (e) { wrong = aiErrorText(e, p); }
        accept.disabled = false;
        if (wrong) problem.textContent = wrong;
        else finish(values);
      }
      const timer = poll && setInterval(async () => { if (!result && await poll().catch(() => false)) finish({}); }, 2500);
      opened = openDialog({
        id: 'ai-connect', title: t(`Connect to ${nameOf(p)}`, `${nameOf(p)} 연결`), icon: 'ai', width: 500, height: 190 + lines.length * 22 + fields.length * 32,
        body: h('div', { className: 'ai-prompt' }, lines.map((l) => h('p', { className: 'ask-text' }, l)), fields.map((f, i) => row(f.label, inputs[i])), problem),
        actions: [link ? button(link[0], () => openExternal(link[1]), { icon: 'import', testid: 'ai-prompt-link' }) : null, accept, button(t('Cancel', '취소'), close, { icon: 'close', testid: 'ai-prompt-cancel' })].filter(Boolean),
        onClose: () => { if (timer) clearInterval(timer); resolve(result); },
      });
      opened.then(() => inputs[0]?.focus());
    });
  }

  const askKey = (p, why = null) => prompt({
    p,
    lines: [why, t(`${nameOf(p)} needs an API key.`, `${nameOf(p)}에는 API 키가 필요합니다.`), isTauri ? t('It is kept in the credential store of your system.', '키는 시스템의 자격 증명 저장소에 보관됩니다.') : t('In a browser it is kept until this tab is closed.', '브라우저에서는 이 탭을 닫을 때까지만 보관됩니다.')].filter(Boolean),
    fields: [
      ...(p.editUrl ? [{ name: 'url', label: t('Address', '주소'), value: config(p).url, testid: 'ai-url' }] : []),
      { name: 'key', label: t('API Key', 'API 키'), secret: true, placeholder: p.key === 'optional' ? t('Only when the server asks for one', '서버가 요구할 때만') : '', testid: 'ai-key' },
    ],
    link: p.get ? [t('Get a Key', '키 받기'), p.get] : null,
    action: t('Connect', '연결'),
    check: async ({ key, url }) => {
      if (p.key === 'required' && !key) return t('Enter the key.', '키를 입력하세요.');
      if (p.editUrl) { const clean = cleanUrl(url); if (!clean) return t('This is no address.', '주소가 올바르지 않습니다.'); config(p).url = clean; app.saveSettings(); }
      if (key || !p.editUrl) await setKey(p.id, key);
      await listModels(p, config(p), aiSend);
      return null;
    },
  });

  // ── Connecting
  async function reachServer(p, interactive) {
    if (p.key === 'required' && !await hasKey(p.id)) {
      if (!interactive) throw new AiError(t('An API key is needed.', 'API 키가 필요합니다.'), 'noKey');
      if (!await askKey(p)) return null;
    }
    try {
      return await listModels(p, config(p), aiSend);
    } catch (e) {
      if (p.id === 'ollama' && e.code === 'offline') return startLocal(p, interactive, e);
      if (!interactive || !(e.code === 'auth' || p.editUrl)) throw e;
      if (!await askKey(p, aiErrorText(e, p))) return null;
      return listModels(p, config(p), aiSend);
    }
  }

  /** The local server is not running: start it, and wait until it answers. */
  async function startLocal(p, interactive, cause) {
    const local = /\/\/(127\.0\.0\.1|localhost|\[::1\])[:/]?/.test(`${config(p).url}/`);
    if (!isTauri || !local) throw cause;
    if (!await startServer()) {
      if (!interactive) throw cause;
      const found = await prompt({
        p, lines: [t('Ollama is not installed on this computer. It runs AI models here, without an account and without sending anything out.', '이 컴퓨터에 Ollama가 없습니다. 계정 없이, 밖으로 내보내는 것 없이 이 컴퓨터에서 AI 모델을 실행하는 프로그램입니다.'), t('Install it, then press Check Again.', '설치한 뒤 다시 확인을 누르세요.')],
        link: [t('Download Page', '내려받기 페이지'), p.get], action: t('Check Again', '다시 확인'),
        check: async () => ((await programState('ollama')).found ? null : t('It was not found yet.', '아직 찾지 못했습니다.')),
      });
      if (!found) return null;
      await startServer();
    }
    for (let i = 0; ; i++) {
      await wait(500);
      try { return await listModels(p, config(p), aiSend); } catch (e) { if (i >= 40 || e.code !== 'offline') throw e; }
    }
  }

  async function reachProgram(p, interactive) {
    if (!isTauri) throw new AiError(t(`${p.name} works in the desktop program only.`, `${p.name}는 데스크톱 프로그램에서만 쓸 수 있습니다.`), 'offline');
    let s = await programState(p.id);
    if (!s.found) {
      if (!interactive) throw new AiError(t('The program is not installed.', '프로그램이 설치되어 있지 않습니다.'), 'offline');
      const ok = await prompt({
        p, lines: [t(`The command line program of ${p.name} was not found on this computer.`, `이 컴퓨터에서 ${p.name}의 명령줄 프로그램을 찾지 못했습니다.`), t('Install it, then press Check Again.', '설치한 뒤 다시 확인을 누르세요.')],
        link: [t('How to Install', '설치 방법'), p.get], action: t('Check Again', '다시 확인'),
        check: async () => ((await programState(p.id)).found ? null : t('It was not found yet.', '아직 찾지 못했습니다.')),
      });
      if (!ok) return null;
      s = await programState(p.id);
    }
    if (!s.signedIn) {
      if (!interactive) throw new AiError(t('Not signed in.', '로그인되어 있지 않습니다.'), 'auth');
      const ok = await prompt({
        p, lines: [t(`${p.name} is installed but not signed in.`, `${p.name}가 설치되어 있지만 로그인되어 있지 않습니다.`), t('Sign In opens its own window. This window closes by itself when you are in.', '로그인을 누르면 그 프로그램의 창이 열립니다. 로그인이 끝나면 이 창은 저절로 닫힙니다.')],
        action: t('Sign In', '로그인'),
        check: async () => { await signIn(p.id); return t('Waiting for the sign-in...', '로그인을 기다리는 중...'); },
        poll: async () => (await programState(p.id)).signedIn,
      });
      if (!ok) return null;
    }
    const listed = await programModels(p.id).catch(() => []);
    return [...new Set([...p.models, ...listed])];
  }

  async function connect(interactive = true) {
    const p = current();
    const mine = ++turn;
    if (!p) { set('off', { models: [] }); return false; }
    set('connecting', { models: [] });
    try {
      const models = await (p.kind === 'server' ? reachServer(p, interactive) : reachProgram(p, interactive));
      if (mine !== turn) return false;
      if (!models) { set('error', { error: t('Not connected.', '연결하지 않았습니다.') }); return false; }
      if (!models.length) {
        set('error', { error: p.id === 'ollama' ? t('Ollama has no model yet. Get one in Ollama, for example with: ollama pull qwen2.5-coder', 'Ollama에 모델이 없습니다. Ollama에서 모델을 받으세요. 예: ollama pull qwen2.5-coder') : t('The server offers no model.', '서버에 쓸 수 있는 모델이 없습니다.') });
        if (interactive) app.showError(t(`Connect to ${nameOf(p)}`, `${nameOf(p)} 연결`), state.error);
        return false;
      }
      config(p).model = p.kind === 'server' ? pickModel(p, models, config(p).model) : models.includes(config(p).model) ? config(p).model : models[0];
      app.saveSettings();
      set('ready', { models });
      return true;
    } catch (e) {
      if (mine !== turn) return false;
      set('error', { error: aiErrorText(e, p) });
      if (interactive) app.showError(t(`Could not connect to ${nameOf(p)}`, `${nameOf(p)}에 연결하지 못했습니다`), state.error);
      return false;
    }
  }

  const ai = {
    state, connect, current, config, nameOf, modelName,
    onChange(f) { listeners.add(f); return () => listeners.delete(f); },
    /** Choosing an AI connects to it, and opens the assistant to talk to it. */
    async select(id, open = true) {
      settings.ai.provider = id;
      app.saveSettings();
      const ok = await connect(true);
      if (ok && open && !settings.aiOpen) app.toggleAssistant(true);
      return ok;
    },
    disconnect() { turn++; settings.ai.provider = null; app.saveSettings(); set('off', { models: [] }); },
    setModel(m) { config().model = m; app.saveSettings(); changed(); },
    /** { text, cut } */
    async ask(request, options) {
      const p = current();
      if (!p) throw new AiError(t('Choose an AI first.', 'AI를 먼저 선택하세요.'), 'noModel');
      if (state.status !== 'ready' && !await connect(true)) throw new AiError(state.error || t('Not connected.', '연결되지 않았습니다.'), 'http');
      if (p.kind === 'server') return chat(p, config(p), request, aiSend, options);
      return { text: await askProgram(p.id, { model: config(p).model, system: request.system, prompt: flatten(request.messages) }, options), cut: false };
    },
    /** Pictures go to servers only: the programs take text. */
    takesPictures: () => current()?.kind === 'server',
  };

  // ── The drop-down in the top bar
  const usable = (p) => isTauri || p.kind === 'server';
  const menuItems = () => {
    const p = current();
    return [
      { heading: t('Choose an AI', 'AI 선택') },
      ...PROVIDERS.map((x) => ({ label: `${nameOf(x)} — ${usable(x) ? about(x) : t('desktop program only', '데스크톱 프로그램 전용')}`, icon: x.kind === 'program' ? 'ed-console' : x.local ? 'data' : 'world', checked: x.id === p?.id, disabled: !usable(x), testid: `ai-pick-${x.id}`, onClick: () => ai.select(x.id) })),
      null,
      p && state.status === 'ready' ? { label: `${t('Model', '모델')}: ${modelName(p, config(p).model)}`, icon: 'ai', testid: 'ai-models', items: state.models.slice(0, 60).map((m) => ({ label: modelName(p, m), icon: 'ai', checked: m === config(p).model, onClick: () => ai.setModel(m) })) } : null,
      p && state.status !== 'ready' && state.status !== 'connecting' ? { label: t('Connect Again', '다시 연결'), icon: 'sync', testid: 'ai-reconnect', onClick: () => connect(true) } : null,
      p ? { label: t('Disconnect', '연결 해제'), icon: 'power', testid: 'ai-disconnect', onClick: () => ai.disconnect() } : null,
      { label: t('AI Assistant', 'AI 도우미'), icon: 'ed-text', checked: Boolean(settings.aiOpen), testid: 'ai-open', onClick: () => app.toggleAssistant() },
      { label: t('AI Settings...', 'AI 설정...'), icon: 'settings', testid: 'ai-settings', onClick: () => app.openSettings('ai') },
    ].filter((x, i, all) => x !== null || (i > 0 && all[i - 1] !== null));
  };
  const dot = h('span', { className: 'ai-dot' });
  const label = h('span', { className: 'ai-name' });
  const pick = h('button', { type: 'button', className: 'top-btn ai-pick', dataset: { testid: 'ai-pick' }, onClick: () => openMenuBelow(pick, menuItems()) }, icon('ai', 15), dot, label, icon('down', 9));
  const statusText = () => ({ off: t('No AI is chosen', 'AI를 선택하지 않았습니다'), connecting: t('Connecting...', '연결하는 중...'), ready: t('Connected', '연결됨'), error: state.error }[state.status]);
  ai.statusText = statusText;
  ai.button = pick;
  ai.syncButton = () => {
    const p = current();
    label.textContent = p ? nameOf(p) : t('AI', 'AI');
    dot.dataset.state = state.status;
    pick.dataset.state = state.status;
    pick.title = p ? `${nameOf(p)}${state.status === 'ready' ? ` · ${modelName(p, config(p).model)}` : ''}\n${statusText()}` : t('Choose the AI to work with', '함께 쓸 AI 선택');
  };
  ai.onChange(ai.syncButton);

  // ── The page in the Preferences
  ai.settingsPage = () => {
    const page = h('div', { className: 'pref-ai', dataset: { testid: 'pref-ai' } });
    const save = (key) => (v) => { settings.ai[key] = v; app.saveSettings(); };
    const check = (key, text) => toggle({ value: settings.ai[key], label: text, testid: `pref-ai-${key}`, onChange: save(key) });
    let keyState = '';
    const fill = () => {
      const p = current();
      const s = p && config(p);
      page.replaceChildren(...[
        row(t('AI', 'AI'), select({ value: p?.id ?? '', options: [['', t('None', '없음')], ...PROVIDERS.filter(usable).map((x) => [x.id, `${nameOf(x)} — ${about(x)}`])], testid: 'pref-ai-provider', onChange: (v) => { if (v) ai.select(v, false); else ai.disconnect(); } })),
        p?.kind === 'server' ? row(t('Address', '주소'), h('input', {
          type: 'text', className: 'text-field', value: s.url, spellcheck: false, dataset: { testid: 'pref-ai-url' },
          onKeydown: (e) => { e.stopPropagation(); if (e.key === 'Enter') e.target.blur(); },
          onChange: (e) => { const url = cleanUrl(e.target.value) ?? p.url; e.target.value = url; if (url !== s.url) { s.url = url; app.saveSettings(); connect(true); } },
        })) : null,
        p?.key ? row(t('API Key', 'API 키'), h('div', { className: 'ai-line' }, h('span', { className: 'ai-keystate', dataset: { testid: 'pref-ai-keystate' } }, keyState),
          button(t('Change...', '바꾸기...'), async () => { if (await askKey(p)) connect(false); readKey(); }, { icon: 'pencil', testid: 'pref-ai-key' }),
          button(t('Remove', '지우기'), async () => { await setKey(p.id, ''); await readKey(); connect(false); }, { icon: 'delete', testid: 'pref-ai-key-remove' }))) : null,
        p ? row(t('Model', '모델'), select({ value: s.model, options: state.models.length ? state.models.map((m) => [m, modelName(p, m)]) : [[s.model, s.model || '—']], testid: 'pref-ai-model', onChange: (v) => ai.setModel(v) })) : null,
        p ? row(t('State', '상태'), h('div', { className: 'ai-line' }, h('span', { className: 'ai-dot', dataset: { state: state.status } }), h('span', { className: 'ai-state', title: statusText(), dataset: { testid: 'pref-ai-state' } }, statusText()),
          button(t('Connect', '연결'), () => connect(true), { icon: 'sync', testid: 'pref-ai-connect', disabled: state.status === 'connecting' }))) : null,
        check('autoConnect', t('Connect at startup', '시작할 때 자동 연결')),
        check('autoRun', t('Run the scripts of the AI at once (one undo step each)', 'AI가 만든 스크립트를 바로 실행 (한 번에 실행 취소 가능)')),
        check('autoFix', t('When a script fails, send the error back and try again', '스크립트가 실패하면 오류를 보내 다시 시도')),
        check('sendScene', t('Send the list of objects in the scene with each question', '질문할 때 장면의 오브젝트 목록도 보내기')),
        check('sendView', t('Send a picture of the 3D view with each question', '질문할 때 3D 뷰 그림도 보내기')),
      ].filter(Boolean));
    };
    async function readKey() {
      const p = current();
      if (p?.key) keyState = await hasKey(p.id).catch(() => false) ? t('Saved', '저장됨') : t('None', '없음');
      fill();
    }
    let seen = false;
    const off = ai.onChange(() => { if (page.isConnected) seen = true; else if (seen) { off(); return; } readKey(); });
    fill();
    readKey();
    return page;
  };

  ai.syncButton();
  return ai;
}
