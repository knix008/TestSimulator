// The writing assistant's window and its settings tab. The window works on the text selected in the page
// being written (or the whole page): summarize, rewrite, translate, find action items, continue it; ask a
// question about this page or the readable pages; or write a draft. The answer can replace the text, go
// under it, become a new page, or be copied. app.js does the asking (platform/data.js → the data service).

import { ASSIST_TASKS, assistSettings, DEFAULT_MODEL, TRANSLATE_TO } from '../domain/assist.js';
import { renderMarkdown } from '../domain/markdown.js';
import { esc, icon, L } from './bits.js';

const name = (item) => L(item.ko, item.en);

/** The assistant window (ui.modal.kind === 'assistant'). */
export function assistantPanel(ctx) {
  const modal = ctx.ui.modal || {};
  const scope = modal.scope === 'selection'
    ? L(`선택한 글 · ${modal.text.length.toLocaleString()}자`, `The selected text · ${modal.text.length.toLocaleString()} characters`)
    : modal.text ? L(`이 페이지 전체 · ${modal.text.length.toLocaleString()}자`, `The whole page · ${modal.text.length.toLocaleString()} characters`) : L('글이 없습니다', 'No text yet');
  const textTasks = ASSIST_TASKS.filter((task) => task.on === 'text').map((task) => {
    const button = `<button type="button" class="assist-task${modal.task === task.id ? ' active' : ''}" data-action="assist-run" data-id="${task.id}"${!modal.text || modal.busy ? ' disabled' : ''}>${icon(task.icon)}<span>${esc(name(task))}</span></button>`;
    if (task.id !== 'translate') return button;
    return `<span class="assist-translate">${button}<select id="assist-target" aria-label="${esc(L('번역할 언어', 'Translate into'))}">${TRANSLATE_TO.map((item) => `<option value="${item.id}"${item.id === modal.target ? ' selected' : ''}>${esc(name(item))}</option>`).join('')}</select></span>`;
  }).join('');
  const busy = modal.busy ? `<p class="assist-state muted">${icon('clock')}<span>${L('AI 가 쓰는 중…', 'The assistant is writing…')}</span></p>` : '';
  const error = modal.error ? `<p class="assist-state assist-error">${icon('alert')}<span>${esc(modal.error)}</span></p>` : '';
  const result = modal.result ? `<div class="assist-result">
      <div class="assist-result-head">${icon('sparkles')}<b>${esc(name(ASSIST_TASKS.find((task) => task.id === modal.task) || { ko: '답', en: 'Answer' }))}</b><small class="muted">${esc(modal.result.model || '')}</small>${modal.result.cut ? `<small class="assist-cut">${esc(L('길어서 중간에 끊겼습니다', 'Cut off: it ran long'))}</small>` : ''}</div>
      <div class="md doc-body assist-answer">${renderMarkdown(modal.result.text)}</div>
    </div>` : '';
  const apply = modal.result ? [
    modal.apply ? `<button type="button" class="button primary" data-action="assist-apply" data-id="replace">${icon('check')}<span>${modal.scope === 'selection' ? L('선택한 글 바꾸기', 'Replace the selection') : L('페이지 내용 바꾸기', 'Replace the page')}</span></button>` : '',
    modal.apply ? `<button type="button" class="button" data-action="assist-apply" data-id="below">${icon('plus')}<span>${L('아래에 넣기', 'Insert below')}</span></button>` : '',
    modal.canCreate ? `<button type="button" class="button" data-action="assist-apply" data-id="page">${icon('file')}<span>${L('새 페이지로', 'As a new page')}</span></button>` : '',
    `<button type="button" class="button" data-action="assist-apply" data-id="copy">${icon('copy')}<span>${L('복사', 'Copy')}</span></button>`,
  ].join('') : '';
  return `<div class="modal-back"><div class="modal assistant-modal" role="dialog" aria-label="${esc(L('AI 도우미', 'AI assistant'))}">
    <h2>${icon('sparkles')}<span class="grow">${L('AI 도우미', 'AI assistant')}</span><small class="muted assist-scope">${esc(scope)}</small><button type="button" class="icon-button" data-action="modal-cancel" aria-label="${esc(L('닫기', 'Close'))}">${icon('close')}</button></h2>
    <div class="assist-body">
      <section class="assist-tasks" aria-label="${esc(L('글로 하기', 'With the text'))}">${textTasks}</section>
      <form class="assist-ask" id="assist-ask">
        <label class="assist-line">${icon('search')}<input id="assist-question" value="${esc(modal.question || '')}" placeholder="${esc(L('이 페이지나 작업 공간에 대해 물어보세요', 'Ask about this page or the workspace'))}" autocomplete="off"></label>
        <label class="check"><input type="checkbox" id="assist-wide" ${modal.wide ? 'checked' : ''}><span>${L('읽을 수 있는 다른 페이지도', 'Other readable pages too')}</span></label>
        <button type="submit" class="button" data-assist-task="ask"${modal.busy ? ' disabled' : ''}>${icon('send')}<span>${L('묻기', 'Ask')}</span></button>
      </form>
      <form class="assist-ask" id="assist-draft">
        <label class="assist-line">${icon('sparkles')}<input id="assist-request" value="${esc(modal.request || '')}" placeholder="${esc(L('쓸 것을 말해 주세요 (예: 다음 주 출시 공지)', 'Say what to write (e.g. an announcement for next week’s launch)'))}" autocomplete="off"></label>
        <button type="submit" class="button" data-assist-task="draft"${modal.busy ? ' disabled' : ''}>${icon('pencil')}<span>${L('초안 쓰기', 'Write')}</span></button>
      </form>
      ${busy}${error}${result}
    </div>
    <div class="modal-foot assist-foot">${apply}<span class="grow"></span><small class="muted">${esc(L('AI 가 쓴 글은 틀릴 수 있습니다. 확인하고 쓰세요.', 'The assistant can be wrong. Check before you use it.'))}</small></div>
  </div></div>`;
}

const CLAUDE_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'];
const OLLAMA_MODELS = ['llama3.2', 'qwen2.5', 'gemma3', 'mistral'];

/** Settings → AI assistant (the administrator's): which model writes, and how to reach it. */
export function assistantSettings(ctx) {
  const settings = assistSettings(ctx.ws);
  const provider = settings.provider;
  const option = (id, label) => `<option value="${id}"${provider === id ? ' selected' : ''}>${esc(label)}</option>`;
  const models = provider === 'ollama' ? OLLAMA_MODELS : CLAUDE_MODELS;
  const claude = provider === 'claude' ? `
    <label class="form-row"><span>${L('API 키', 'API key')}</span><input data-assist-setting="apiKey" type="password" value="" autocomplete="new-password" placeholder="${esc(settings.hasKey ? L('저장됨', 'Saved') : 'sk-ant-…')}"></label>
    <p class="muted">${esc(settings.hasKey
      ? L('키는 이 서버에만 남습니다. 바꾸려면 새 키를 입력하세요.', 'The key stays on this server. Type a new one to replace it.')
      : L('키를 비워 두면 데이터 서비스가 도는 컴퓨터의 ANTHROPIC_API_KEY 환경 변수나 ant auth login 로그인을 씁니다.', 'Left empty, the data service uses the ANTHROPIC_API_KEY environment variable or the `ant auth login` sign-in of the computer it runs on.'))}</p>
    ${settings.hasKey ? `<button type="button" class="small-button" data-action="assist-clear-key">${icon('trash')}<span>${L('저장한 키 지우기', 'Remove the saved key')}</span></button>` : ''}` : '';
  const ollama = provider === 'ollama' ? `
    <label class="form-row"><span>${L('Ollama 주소', 'Ollama address')}</span><input data-assist-setting="url" value="${esc(settings.url)}" placeholder="http://127.0.0.1:11434"></label>
    <p class="muted">${esc(L('이 컴퓨터나 회사 안의 Ollama 서버에서 모델을 돌립니다. 글이 밖으로 나가지 않습니다. 먼저 ollama pull 로 모델을 받아 두세요.', 'Runs a model on an Ollama server on this computer or inside the company, so text does not leave it. Pull the model first with ollama pull.'))}</p>` : '';
  return `<section><h2>${icon('sparkles')}<span>${L('AI 도우미', 'AI assistant')}</span></h2>
    <p class="muted">${esc(L('페이지에서 요약, 다듬기, 번역, 할 일 뽑기, 질문, 초안 쓰기를 돕습니다. 글은 아래에서 고른 모델로 보내집니다.', 'Helps on pages: summarize, improve, translate, find action items, answer questions, write drafts. Text goes to the model chosen here.'))}</p>
    <label class="form-row"><span>${L('모델 제공', 'Provider')}</span><select data-assist-setting="provider">${option('off', L('끔', 'Off'))}${option('claude', 'Claude (Anthropic API)')}${option('ollama', L('Ollama (이 컴퓨터·사내)', 'Ollama (local or in-house)'))}</select></label>
    ${provider === 'off' ? '' : `<label class="form-row"><span>${L('모델', 'Model')}</span><input data-assist-setting="model" value="${esc(settings.model)}" list="assist-models" placeholder="${esc(DEFAULT_MODEL[provider] || '')}"></label><datalist id="assist-models">${models.map((model) => `<option value="${model}">`).join('')}</datalist>`}
    ${claude}${ollama}
    ${provider === 'off' ? '' : `<div class="inline"><button type="button" class="button" data-action="assist-test">${icon('play')}<span>${L('시험해 보기', 'Try it')}</span></button><span class="muted" id="assist-test-result"></span></div>`}
  </section>`;
}
