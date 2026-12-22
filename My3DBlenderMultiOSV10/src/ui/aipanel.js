// The assistant at the right of the main window: questions, answers, and what each script did to the scene.
import { createConversation, describeScene, runAnswer } from '../ai/assistant.js';
import { getLanguage, t } from './i18n.js';
import { serialize } from '../core/doc.js';
import { aiErrorText } from './ai.js';
import { h, replace } from './dom.js';
import { icon } from './icons.js';
import { button, sidePanel, toggle } from './widgets.js';

const IDEAS = () => [
  t('Make a wooden table with four chairs', '나무 탁자와 의자 네 개를 만들어 줘'),
  t('Light the scene with three lights and aim the camera at it', '조명 세 개로 장면을 비추고 카메라를 맞춰 줘'),
  t('Give the selected object a shiny red metal material', '선택한 오브젝트에 반짝이는 빨간 금속 재질을 줘'),
  t('Make the active object turn once around in 120 frames', '활성 오브젝트가 120프레임 동안 한 바퀴 돌게 해 줘'),
];

/** The picture of the 3D view, at most 768 px wide, as PNG in base64. */
async function viewPicture(app) {
  const view = app.editorsOf('view3d')[0];
  if (!view?.api?.capture) return null;
  const image = new Image();
  image.src = view.api.capture();
  await image.decode();
  const scale = Math.min(1, 768 / image.width);
  const canvas = h('canvas', { width: Math.round(image.width * scale), height: Math.round(image.height * scale) });
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png').split(',')[1];
}

/** `allowed`: ids of the operators the AI's scripts may use. */
export function createAiPanel(app, { allowed }) {
  const { settings, ai } = app;
  const list = h('div', { className: 'ai-list', dataset: { testid: 'ai-list' } });
  const input = h('textarea', {
    className: 'ai-input', rows: 3, spellcheck: false, dataset: { testid: 'ai-input' },
    onKeydown: (e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } },
    onKeyup: (e) => e.stopPropagation(),
  });
  const foot = h('div', { className: 'ai-foot' });
  const state = h('div', { className: 'ai-statusline', dataset: { testid: 'ai-status' } });
  const body = h('div', { className: 'ai-panel' }, state, list, h('div', { className: 'ai-compose' }, input, foot));

  const run = (code) => {
    const result = runAnswer(app.ctx, code, { allowed, label: 'AI Script' });
    for (const line of result.output) app.log(line, 'info');
    if (result.ok) {
      app.hideStart?.();
      app.log(t('Ran the script of the AI', 'AI 스크립트 실행 완료'), 'report');
      app.invalidate();
    } else {
      app.log(result.error, 'error');
      // The document was put back as it was: the editors have to take hold of it again.
      app.replaceDocument(serialize(app.ctx.doc));
    }
    app.syncSceneButton?.();
    app.updateTitle();
    return result;
  };

  let frame = 0;
  const talk = createConversation({
    ask: (request, options) => ai.ask(request, options),
    run,
    context: () => (settings.ai.sendScene ? describeScene(app.ctx.doc) : null),
    language: getLanguage,
    autoRun: () => settings.ai.autoRun,
    autoFix: () => settings.ai.autoFix,
    change: () => { frame ||= requestAnimationFrame(() => { frame = 0; draw(); }); },
  });

  async function send(text = input.value) {
    if (talk.busy || !text.trim()) return;
    input.value = '';
    const picture = settings.ai.sendView && ai.takesPictures() ? await viewPicture(app).catch(() => null) : null;
    await talk.send(text.trim(), picture);
  }

  // ── Messages. Each keeps its element until something in it changes, so that a button is never replaced under the pointer.
  const drawn = new Map();
  const resultLine = (m) => {
    if (!m.result) return null;
    const notes = m.result.output.slice(-8);
    return h('div', { className: `ai-result ${m.result.ok ? 'ok' : 'bad'}`, dataset: { testid: 'ai-result' } },
      h('div', { className: 'ai-result-head' }, icon(m.result.ok ? 'check' : 'close', 12), m.result.ok ? t('Done', '실행 완료') : t('Failed; the scene was left as it was', '실패: 장면은 그대로 두었습니다')),
      m.result.ok ? null : h('pre', null, m.result.error), notes.length ? h('pre', null, notes.join('\n')) : null);
  };
  const codeBox = (m) => h('details', { className: 'ai-code', dataset: { testid: 'ai-code' } },
    h('summary', null, t(`Script, ${m.code.split('\n').length - 1} lines`, `스크립트 ${m.code.split('\n').length - 1}줄`)), h('pre', null, m.code));
  const codeButtons = (m) => h('div', { className: 'ai-buttons' },
    button(m.result ? t('Run Again', '다시 실행') : t('Run', '실행'), () => { talk.execute(m); }, { icon: 'run', testid: 'ai-run', disabled: talk.busy }),
    button(t('Copy', '복사'), () => navigator.clipboard?.writeText(m.code), { icon: 'duplicate', testid: 'ai-copy' }),
    m.result?.ok ? button(t('Undo', '실행 취소'), () => app.undo(), { icon: 'undo', testid: 'ai-undo' }) : null);
  function bubble(m) {
    if (m.role === 'user') return h('div', { className: 'ai-msg user' }, m.text, m.image ? h('img', { src: `data:image/png;base64,${m.image}`, alt: '' }) : null);
    const writing = m.state === 'writing';
    return h('div', { className: 'ai-msg assistant', dataset: { testid: 'ai-answer', state: m.state } },
      m.words ? h('div', { className: 'ai-words' }, m.words.replace(/\*\*(.+?)\*\*/g, '$1')) : null,
      m.code ? codeBox(m) : null,
      writing ? h('div', { className: 'ai-busy' }, m.code ? t('Writing the script...', '스크립트 작성 중...') : ai.current()?.local ? t('Thinking... A model on this computer takes longer the first time, while it loads.', '생각하는 중... 이 컴퓨터의 모델은 처음에 불러오느라 더 오래 걸립니다.') : t('Thinking...', '생각하는 중...')) : null,
      m.cut ? h('div', { className: 'ai-note' }, t('The answer was cut off for its length, so its script was not run.', '답이 너무 길어 중간에 끊겼습니다. 스크립트는 실행하지 않았습니다.')) : null,
      m.state === 'failed' ? h('div', { className: 'ai-problem' }, aiErrorText(m.error, ai.current() ?? { name: 'AI' })) : null,
      m.state === 'stopped' ? h('div', { className: 'ai-note' }, t('Stopped', '중지했습니다')) : null,
      resultLine(m), m.code && !writing ? codeButtons(m) : null);
  }

  function draw() {
    const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
    const shown = talk.items.filter((m) => !m.hidden);
    for (const m of [...drawn.keys()]) if (!shown.includes(m)) drawn.delete(m);
    const els = shown.map((m) => {
      const key = [m.text.length, m.state, m.result ? m.result.ok : '', m.result?.output.length, talk.busy && Boolean(m.code), getLanguage()].join('|');
      const old = drawn.get(m);
      if (old?.key === key && old.result === m.result) return old.el;
      const el = bubble(m);
      if (old?.el.querySelector('details')?.open) el.querySelector('details')?.setAttribute('open', '');
      drawn.set(m, { key, el, result: m.result });
      return el;
    });
    if (!els.length) {
      els.push(h('div', { className: 'ai-empty' }, h('p', null, t('Say what to make or change. The AI writes a script, and it runs here as one step you can undo.', '만들거나 바꿀 것을 말해 보세요. AI가 스크립트를 만들고, 여기서 한 번에 되돌릴 수 있는 한 단계로 실행합니다.')),
        IDEAS().map((text, i) => h('button', { type: 'button', className: 'ai-idea', dataset: { testid: `ai-idea-${i}` }, onClick: () => send(text) }, text))));
    }
    const same = list.children.length === els.length && els.every((el, i) => list.children[i] === el);
    if (!same) list.replaceChildren(...els);
    if (atEnd) list.scrollTop = list.scrollHeight;
    drawFoot();
  }

  let footKey = null;
  function drawFoot() {
    const key = [talk.busy, talk.items.length > 0, getLanguage(), ai.takesPictures(), settings.ai.sendView].join('|');
    if (key === footKey) return;
    footKey = key;
    input.placeholder = t('Enter sends, Shift+Enter starts a new line', 'Enter로 보내기, Shift+Enter로 줄바꿈');
    replace(foot,
      ai.takesPictures() ? toggle({ value: settings.ai.sendView, label: t('With the view', '화면 그림 포함'), testid: 'ai-with-view', onChange: (v) => { settings.ai.sendView = v; app.saveSettings(); } }) : null,
      h('span', { className: 'ai-space' }),
      talk.items.length ? button(t('New', '새 대화'), () => talk.clear(), { icon: 'new', testid: 'ai-new' }) : null,
      talk.busy ? button(t('Stop', '중지'), () => talk.stop(), { icon: 'stop', testid: 'ai-stop' }) : button(t('Send', '보내기'), () => send(), { icon: 'send', className: 'primary', testid: 'ai-send' }));
  }

  const drawState = () => {
    const p = ai.current();
    replace(state, h('span', { className: 'ai-dot', dataset: { state: ai.state.status } }),
      h('span', { className: 'ai-state', title: ai.statusText() }, p ? `${ai.nameOf(p)} · ${ai.state.status === 'ready' ? ai.modelName(p, ai.config(p).model) : ai.statusText()}` : t('Choose an AI in Preferences', '환경 설정에서 AI를 선택하세요')),
      h('button', { type: 'button', className: 'icon-btn', title: t('AI Settings', 'AI 설정'), dataset: { testid: 'ai-settings' }, onClick: () => app.openSettings('ai') }, icon('settings', 13)));
    drawFoot();
  };
  ai.onChange(drawState);

  const holder = h('div', { className: 'ai-holder' });
  const panel = {
    root: holder, talk, send,
    rebuild() { footKey = null; drawn.clear(); holder.replaceChildren(sidePanel({ id: 'ai', side: 'right', icon: 'ai', title: () => t('AI Assistant', 'AI 도우미'), body, store: settings, onChange: () => { app.saveSettings(); app.invalidate(); } })); drawState(); draw(); panel.sync(); },
    sync() { holder.style.display = settings.aiOpen ? '' : 'none'; app.invalidate(); },
    focus() { input.focus(); },
    /** Puts words in the box for the user to finish, the cursor after them. */
    prefill(text) { input.value = text; input.focus(); input.setSelectionRange(text.length, text.length); },
    /** Whether a question sent now would reach an AI. */
    ready: () => Boolean(ai.current()) && ai.state.status === 'ready',
  };
  panel.rebuild();
  return panel;
}
