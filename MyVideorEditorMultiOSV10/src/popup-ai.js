// The AI popups (popup.js runs them, like popup-video.js): the options of automatic captions, caption
// translation, a script or a title written by an AI server, the progress of an AI task, and the body
// of Settings › AI (the offline AI pack and the connection to an AI server).
//
// One popup kind, "ai", in several modes (params.mode): captions, translate, script, title, titles,
// progress. Controls carry data-video="<what>" (buttons) or data-video-field="<field>" (inputs).
import { languageOptions as languagesIn } from './ai/languages.js';
import { getLanguage } from './i18n.js';
import { listModels, PROVIDER_IDS, PROVIDERS, testConnection } from './ai/providers.js';
import { send } from './ai/transport.js';
import { packBytes, packStatus, SPEECH_SIZES } from './ai/pack.js';
import { engineClick } from './popup-tools.js';

export const formatBytes = (bytes) => (bytes >= 1073741824 ? `${(bytes / 1073741824).toFixed(1)} GB` : bytes >= 1048576 ? `${Math.round(bytes / 1048576)} MB` : bytes >= 1024 ? `${Math.round(bytes / 1024)} KB` : `${Math.round(bytes)} B`);

function draft(h, initial) {
  if (!h.state.draft) h.state.draft = typeof initial === 'function' ? initial() : { ...initial };
  return h.state.draft;
}

const segments = (h, field, options, current) => `<span class="segmented" role="radiogroup">${options.map(([value, label, glyph, disabled]) => `
  <button class="segment ${String(current) === String(value) ? 'active' : ''}" role="radio" aria-checked="${String(current) === String(value)}" data-video="seg" data-field="${field}" data-value="${h.escapeHtml(value)}" title="${h.escapeHtml(label)}" ${disabled ? 'disabled' : ''}>${glyph ? h.icon(glyph) : ''}${h.escapeHtml(label)}</button>`).join('')}</span>`;

const fieldSelect = (h, field, options, current, label, glyph = 'globe') => `<select data-video-field="${field}" data-icon="${glyph}" title="${h.escapeHtml(label)}" aria-label="${h.escapeHtml(label)}">${options.map(([value, text]) => `<option value="${h.escapeHtml(value)}" ${String(current) === String(value) ? 'selected' : ''}>${h.escapeHtml(text)}</option>`).join('')}</select>`;

const languageOptions = () => languagesIn(getLanguage());
const note = (h, text, glyph = 'info', cls = 'muted') => `<div class="row ${cls} ai-note">${h.icon(glyph)}<span>${h.escapeHtml(text)}</span></div>`;

// ───────────────────────── the "ai" popup

const MODES = {
  captions(h, p, d) {
    const sources = [['clip', h.t('ai.sourceClip'), 'menuClip', !p.clip], ['timeline', h.t('ai.sourceTimeline'), 'playhead']];
    const langs = [['auto', h.t('ai.lang.auto')], ...languageOptions()];
    const engine = p.engine === 'server' ? h.t('ai.engineServerNote', { model: p.serverModel || '—' })
      : p.installed ? h.t('ai.engineLocalReady', { size: h.t(`ai.speechSize.${p.size}`) }) : h.t('ai.engineLocalDownload', { size: formatBytes(p.download ?? 0) });
    return {
      glyph: 'captions', title: h.t('ai.captionsTitle'),
      body: `${h.row('menuClip', h.t('ai.source'), segments(h, 'source', sources, d.source))}
        ${p.clip ? `<div class="row muted"><span class="row-label"></span><span class="path">${h.escapeHtml(p.clip)}</span></div>` : ''}
        ${h.row('globe', h.t('ai.language'), fieldSelect(h, 'language', langs, d.language, h.t('ai.language')))}
        ${note(h, engine, p.engine === 'server' ? 'server' : 'speech')}
        ${note(h, h.t('ai.captionsNote'))}`,
      go: ['captions', h.t('ai.captionsGo'), 'captions', true],
    };
  },
  translate(h, p, d) {
    const modes = [['add', h.t('ai.translateAdd'), 'trackAdd'], ['replace', h.t('ai.translateReplace'), 'refresh']];
    return {
      glyph: 'globe', title: h.t('ai.translateTitle'),
      body: `${h.row('globe', h.t('ai.target'), fieldSelect(h, 'target', languageOptions(h), d.target, h.t('ai.target')))}
        ${h.row('captions', h.t('ai.result'), segments(h, 'mode', modes, d.mode))}
        ${note(h, h.t('ai.translateCount', { count: p.count ?? 0 }), 'captions')}
        ${note(h, h.t('ai.viaServer', { server: p.server ?? '', model: p.model || '—' }), 'server')}`,
      go: ['translate', h.t('ai.translateGo'), 'globe', (p.count ?? 0) > 0],
    };
  },
  script(h, p, d) {
    const lengths = ['short', 'medium', 'long'].map((x) => [x, h.t(`ai.length.${x}`)]);
    return {
      glyph: 'captionScript', title: h.t('ai.scriptTitle'),
      body: `<textarea class="ai-topic" data-video-field="topic" rows="4" placeholder="${h.escapeHtml(h.t('ai.topicPlaceholder'))}" aria-label="${h.escapeHtml(h.t('ai.topic'))}">${h.escapeHtml(d.topic)}</textarea>
        ${h.row('globe', h.t('ai.language'), fieldSelect(h, 'language', languageOptions(h), d.language, h.t('ai.language')))}
        ${h.row('clock', h.t('ai.length'), segments(h, 'length', lengths, d.length))}
        ${note(h, h.t('ai.viaServer', { server: p.server ?? '', model: p.model || '—' }), 'server')}`,
      go: ['script', h.t('ai.scriptGo'), 'edit', Boolean(d.topic.trim())],
    };
  },
  title(h, p, d) {
    return {
      glyph: 'textTitle', title: h.t('ai.titleTitle'),
      body: `${h.row('edit', h.t('ai.topic'), `<input type="text" data-video-field="topic" value="${h.escapeHtml(d.topic)}" placeholder="${h.escapeHtml(h.t('ai.titleTopicPlaceholder'))}" aria-label="${h.escapeHtml(h.t('ai.topic'))}" />`)}
        ${h.row('globe', h.t('ai.language'), fieldSelect(h, 'language', languageOptions(h), d.language, h.t('ai.language')))}
        ${note(h, h.t('ai.titleNote'))}
        ${note(h, h.t('ai.viaServer', { server: p.server ?? '', model: p.model || '—' }), 'server')}`,
      go: ['title', h.t('ai.titleGo'), 'sparkles', true],
    };
  },
  titles(h, p) {
    const list = p.titles ?? [];
    return {
      glyph: 'textTitle', title: h.t('ai.titlesTitle'),
      body: `<div class="ai-choices">${list.map((title, i) => `<button class="button ai-choice" data-video="pick" data-value="${i}" title="${h.escapeHtml(title)}">${h.icon('textTitle')}<span>${h.escapeHtml(title)}</span></button>`).join('')}</div>
        ${note(h, h.t('ai.titlesNote'))}`,
      go: null,
    };
  },
  progress(h, p) {
    const r = h.state.aiProgress ?? {};
    const percent = r.total ? Math.min(100, Math.round((r.done / r.total) * 100)) : null;
    const amount = r.total ? (r.bytes ? h.t('progress.bytes', { done: formatBytes(r.done), total: formatBytes(r.total) }) : h.t('progress.steps', { done: r.done, total: r.total })) : '';
    return {
      glyph: 'hourglass', title: p.title ?? h.t('progress.wait'),
      body: `<div class="progress-view">
        <div class="row">${h.icon(p.icon ?? 'sparkles')}<span class="path" id="ai-stage" title="${h.escapeHtml(r.text ?? '')}">${h.escapeHtml(r.text ?? p.text ?? h.t('progress.wait'))}</span></div>
        <div class="progress-bar ${percent == null ? 'indeterminate' : ''}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent ?? 0}"><i style="width:${percent ?? 30}%"></i></div>
        <div class="row muted"><span id="ai-amount">${h.escapeHtml(amount)}</span><span class="grow"></span><b id="ai-percent">${percent == null ? '' : `${percent}%`}</b></div>
      </div>`,
      go: null,
      cancel: true,
    };
  },
};

const DEFAULTS = {
  captions: (p) => ({ source: p.clip ? 'clip' : 'timeline', language: p.language ?? 'auto' }),
  translate: (p) => ({ target: p.target ?? 'en', mode: 'add' }),
  script: (p) => ({ topic: p.topic ?? '', language: p.language ?? 'ko', length: 'medium' }),
  title: (p) => ({ topic: '', language: p.language ?? 'ko' }),
};

const aiPopup = {
  render(h) {
    const p = h.P();
    const mode = MODES[p.mode] ? p.mode : 'captions';
    const d = draft(h, () => DEFAULTS[mode]?.(p) ?? {});
    const view = MODES[mode](h, p, d);
    const foot = view.cancel
      ? `<span class="grow"></span>${h.button('ai-cancel', h.t('common.cancel'), 'stop', 'danger', '', 'data-video="cancel"')}`
      : `<span class="grow"></span>${h.button('close', h.t(view.go ? 'common.cancel' : 'common.close'), 'close')}${view.go ? h.button(`ai-${view.go[0]}`, view.go[1], view.go[2], 'primary', '', `data-video="go" ${view.go[3] ? '' : 'disabled'}`) : ''}`;
    h.root.innerHTML = h.frame({ glyph: view.glyph, title: view.title, body: `<div class="editor ai-view ai-${mode}">${view.body}</div>`, foot });
    h.root.querySelector('.ai-topic, [data-video-field="topic"]')?.focus();
    h.fitHeight();
    h.ready();
  },
  click(target, event, h) {
    const d = h.state.draft;
    const what = target.dataset.video;
    if (what === 'seg') { d[target.dataset.field] = target.dataset.value; return h.render(); }
    if (what === 'go') return h.close({ ...d });
    if (what === 'pick') return h.close({ title: h.P().titles?.[Number(target.dataset.value)] ?? '' });
    if (what === 'cancel') { h.action('ai-cancel'); return h.close({ cancelled: true }); }
    return undefined;
  },
  input(target, event, h) {
    const field = target.dataset.videoField;
    if (field !== 'topic') return;
    h.state.draft.topic = target.value;
    const go = h.root.querySelector('[data-video="go"]');
    if (go && h.P().mode === 'script') go.disabled = !target.value.trim();
  },
  change(target, event, h) {
    const field = target.dataset.videoField;
    if (field && h.state.draft) h.state.draft[field] = target.value;
  },
  key(event, h) {
    if (event.key === 'Escape' && h.P().mode === 'progress') h.action('ai-cancel');
  },
  primary: 'ai-go',
  message(message, h) {
    if (message?.type !== 'ai-progress') return false;
    h.state.aiProgress = { ...(h.state.aiProgress ?? {}), ...message };
    const r = h.state.aiProgress;
    // Update in place (no redraw: the cancel button keeps working under the pointer).
    const bar = h.root.querySelector('.progress-bar');
    if (!bar) { h.render(); return true; }
    const percent = r.total ? Math.min(100, Math.round((r.done / r.total) * 100)) : null;
    bar.classList.toggle('indeterminate', percent == null);
    bar.setAttribute('aria-valuenow', String(percent ?? 0));
    bar.querySelector('i').style.width = `${percent ?? 30}%`;
    const stage = h.root.querySelector('#ai-stage');
    if (stage && r.text) { stage.textContent = r.text; stage.title = r.text; }
    h.root.querySelector('#ai-amount').textContent = r.total ? (r.bytes ? h.t('progress.bytes', { done: formatBytes(r.done), total: formatBytes(r.total) }) : h.t('progress.steps', { done: r.done, total: r.total })) : '';
    h.root.querySelector('#ai-percent').textContent = percent == null ? '' : `${percent}%`;
    return true;
  },
};

// ───────────────────────── Settings › AI

const PROVIDER_ICONS = { ollama: 'server', compatible: 'plug', messages: 'globe', generate: 'globe' };

/** The pack's state on disk, read once per opening of the tab (and after a download or removal). */
function loadStatus(h) {
  if (h.state.aiStatusLoading) return;
  h.state.aiStatusLoading = true;
  h.state.aiStatusAt = Date.now();
  packStatus().then((status) => { h.state.aiStatus = status; }).catch((error) => { h.state.aiStatus = { error: String(error?.message ?? error) }; })
    .finally(() => { h.state.aiStatusLoading = false; if (h.state.tab === 'ai') h.render(); });
}

export function aiSettingsHtml(h) {
  const t = h.t;
  const ai = h.s().ai;
  const status = h.state.aiStatus;
  // Read again when the tab is opened anew (the popup window is kept between openings).
  if ((!status || Date.now() - (h.state.aiStatusAt ?? 0) > 5000) && !h.state.aiStatusLoading) loadStatus(h);
  const section = (glyph, title) => `<h3 class="settings-section">${h.icon(glyph)}<span>${h.escapeHtml(title)}</span></h3>`;
  const installed = status?.installed?.[ai.speechSize];
  const busy = h.state.aiBusy;
  const statusText = !status ? t('ai.checking') : status.error ? status.error
    : installed ? t('ai.packInstalled', { size: formatBytes(status.bytes) }) : status.bytes ? t('ai.packPartial', { size: formatBytes(status.bytes) }) : t('ai.packMissing');
  const sizes = SPEECH_SIZES.map((size) => [size, `${t(`ai.speechSize.${size}`)} · ${formatBytes(packBytes(size))}${status?.installed?.[size] ? ' ✓' : ''}`]);
  const provider = ai.provider;
  const cfg = ai.providers[provider];
  const models = h.state.aiModels?.[provider];
  const custom = h.state.aiCustomModel || !models?.length;
  const modelControl = custom
    ? `<input type="text" data-video-field="ai-model" value="${h.escapeHtml(cfg.model)}" placeholder="${h.escapeHtml(t('ai.modelPlaceholder'))}" aria-label="${h.escapeHtml(t('ai.model'))}" />`
    : fieldSelect(h, 'ai-model', [...(cfg.model && !models.includes(cfg.model) ? [[cfg.model, cfg.model]] : []), ...(cfg.model ? [] : [['', t('ai.modelChoose')]]), ...models.map((m) => [m, m]), ['__custom__', t('ai.modelOther')]], cfg.model, t('ai.model'), 'sparkles');
  const needsKey = PROVIDERS[provider].key;
  const test = h.state.aiTest;
  const serverSpeech = ai.speechEngine === 'server';
  const speechModels = h.state.aiModels?.compatible;
  return [
    section('download', t('ai.packSection')),
    h.row('info', t('ai.packStatus'), `<span id="ai-pack-status" class="${installed ? 'ok' : 'muted'}">${h.escapeHtml(statusText)}</span>`),
    h.row('speech', t('ai.speechSize'), segments(h, 'ai-size', sizes, ai.speechSize)),
    h.row('download', t('ai.packActions'), `<span class="ai-buttons">${h.button('ai-download', t('ai.download'), 'download', 'small', '', `data-video="ai-download" ${installed || busy ? 'disabled' : ''}`)}${h.button('ai-remove', t('ai.remove'), 'trash', 'small danger', '', `data-video="ai-remove" ${status?.bytes && !busy ? '' : 'disabled'}`)}</span>`),
    `<div class="row muted ai-note">${h.icon('info')}<span>${h.escapeHtml(t('ai.packNote'))}</span></div>`,
    section('speech', t('ai.speechSection')),
    h.row('speech', t('ai.speechEngine'), segments(h, 'ai-engine', [['local', t('ai.engineLocal'), 'download'], ['server', t('ai.engineServer'), 'server', provider !== 'compatible']], ai.speechEngine)),
    serverSpeech ? h.row('sparkles', t('ai.serverSpeechModel'), speechModels?.length
      ? fieldSelect(h, 'ai-speech-model', [...(ai.serverSpeechModel ? [] : [['', t('ai.modelChoose')]]), ...speechModels.map((m) => [m, m])], ai.serverSpeechModel, t('ai.serverSpeechModel'), 'speech')
      : `<input type="text" data-video-field="ai-speech-model" value="${h.escapeHtml(ai.serverSpeechModel)}" placeholder="${h.escapeHtml(t('ai.modelPlaceholder'))}" aria-label="${h.escapeHtml(t('ai.serverSpeechModel'))}" />`) : '',
    section('server', t('ai.connectionSection')),
    h.row(PROVIDER_ICONS[provider], t('ai.provider'), fieldSelect(h, 'ai-provider', PROVIDER_IDS.map((id) => [id, t(`ai.provider.${id}`)]), provider, t('ai.provider'), PROVIDER_ICONS[provider])),
    h.row('link', t('ai.url'), `<input type="text" data-video-field="ai-url" value="${h.escapeHtml(cfg.url)}" spellcheck="false" aria-label="${h.escapeHtml(t('ai.url'))}" />`),
    needsKey ? h.row('key', t(needsKey === 'required' ? 'ai.key' : 'ai.keyOptional'), `<input type="password" data-video-field="ai-key" value="${h.escapeHtml(cfg.key)}" autocomplete="off" spellcheck="false" aria-label="${h.escapeHtml(t('ai.key'))}" />`) : '',
    h.row('sparkles', t('ai.model'), `<span class="ai-model">${modelControl}${h.button('ai-models', t('ai.loadModels'), 'refresh', 'small', '', 'data-video="ai-models"')}</span>`),
    h.row('plug', t('ai.test'), `<span class="ai-buttons">${h.button('ai-test', t('ai.testGo'), 'plug', 'small', '', `data-video="ai-test" ${test?.running ? 'disabled' : ''}`)}</span>`),
    test && !test.running ? `<div class="row ai-test ${test.ok ? 'ok' : 'warn'}" id="ai-test-result">${h.icon(test.ok ? 'check' : 'warning')}<span>${h.escapeHtml(test.text)}</span></div>` : test?.running ? `<div class="row muted" id="ai-test-result">${h.icon('hourglass')}<span>${h.escapeHtml(t('ai.testing'))}</span></div>` : '',
    needsKey ? `<div class="row muted ai-note">${h.icon('lock')}<span>${h.escapeHtml(t(h.desktop ? 'ai.keyNoteDesktop' : 'ai.keyNoteWeb'))}</span></div>` : '',
  ].join('');
}

function setAi(h, patch) {
  h.update({ ai: { ...h.s().ai, ...patch } });
}

function setProvider(h, patch) {
  const ai = h.s().ai;
  setAi(h, { providers: { ...ai.providers, [ai.provider]: { ...ai.providers[ai.provider], ...patch } } });
}

async function loadModels(h, quiet = false) {
  const ai = h.s().ai;
  const id = ai.provider;
  try {
    const models = await listModels(id, ai.providers[id], (request) => send(request, { timeout: 15 }));
    h.state.aiModels = { ...(h.state.aiModels ?? {}), [id]: models };
    h.state.aiCustomModel = false;
    if (!quiet) h.state.aiTest = { ok: true, text: h.t('ai.modelsFound', { count: models.length }) };
  } catch (error) {
    if (!quiet) h.state.aiTest = { ok: false, text: `${h.t('ai.testFailed')}: ${errorText(error, h)}` };
  }
  h.render();
}

const errorText = (error, h) => {
  const text = String(error?.message ?? error);
  return /Failed to fetch|NetworkError|Load failed/i.test(text) ? `${text} — ${h.t('ai.networkHint')}` : text;
};

async function runTest(h) {
  const ai = h.s().ai;
  const id = ai.provider;
  h.state.aiTest = { running: true };
  h.render();
  try {
    const result = await testConnection(id, ai.providers[id], (request) => send(request, { timeout: 60 }));
    h.state.aiModels = { ...(h.state.aiModels ?? {}), [id]: result.models };
    const reply = result.reply ? h.t('ai.testReply', { reply: result.reply.slice(0, 60) }) : h.t('ai.testNoModel');
    h.state.aiTest = { ok: true, text: `${h.t('ai.testOk', { count: result.models.length })} ${reply}` };
  } catch (error) {
    h.state.aiTest = { ok: false, text: `${h.t('ai.testFailed')}: ${errorText(error, h)}` };
  }
  h.render();
}

/** Settings › AI events (popup.js hands the settings popup's data-video controls here). */
const settingsAi = {
  click(target, event, h) {
    const what = target.dataset.video;
    if (engineClick(what, h)) return undefined;
    if (what === 'seg' && target.dataset.field === 'ai-size') return setAi(h, { speechSize: target.dataset.value });
    if (what === 'seg' && target.dataset.field === 'ai-engine') {
      setAi(h, { speechEngine: target.dataset.value });
      if (target.dataset.value === 'server' && !h.state.aiModels?.compatible) loadModels(h, true);
      return undefined;
    }
    if (what === 'ai-download') { h.state.aiBusy = true; h.render(); return h.action('ai-download', { size: h.s().ai.speechSize }); }
    if (what === 'ai-remove') return h.action('ai-remove');
    if (what === 'ai-models') return loadModels(h);
    if (what === 'ai-test') return runTest(h);
    return undefined;
  },
  change(target, event, h) {
    const field = target.dataset.videoField;
    if (field === 'ai-provider') { h.state.aiTest = null; h.state.aiCustomModel = false; setAi(h, { provider: target.value }); return undefined; }
    if (field === 'ai-url') return setProvider(h, { url: target.value.trim() });
    if (field === 'ai-key') return setProvider(h, { key: target.value.trim() });
    if (field === 'ai-model') {
      if (target.value === '__custom__') { h.state.aiCustomModel = true; return h.render(); }
      return setProvider(h, { model: target.value.trim() });
    }
    if (field === 'ai-speech-model') return setAi(h, { serverSpeechModel: target.value.trim() });
    return undefined;
  },
  message(message, h) {
    if (message?.type !== 'ai-status') return false;
    h.state.aiBusy = false;
    h.state.aiStatus = message.status ?? null;
    if (!message.status) loadStatus(h);
    if (h.state.tab === 'ai') h.render();
    return true;
  },
};

export const AI_POPUPS = { ai: aiPopup, settings: settingsAi };
