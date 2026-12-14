// AI tab of the right panel: quick actions + chat about the current deck.
import { t } from '../core/i18n.js';
import { escapeHtml } from '../core/util.js';
import { store } from '../core/store.js';
import { settings } from '../core/settings.js';
import { icon } from '../editor/uiIcons.js';
import { chat, testConnection } from './ai.js';
import * as F from './aiFeatures.js';
import * as ops from '../editor/ops.js';
import { toast } from '../editor/dialogs.js';

const history = [];
let ctl = null;

export function renderAiPanel() {
  const root = document.createElement('div');
  root.className = 'ai-panel';
  const quick = document.createElement('div');
  quick.className = 'ai-quick';
  const Q = [['magic', 'ai.quick.rewrite', () => F.textAction('rewrite')], ['magic', 'ai.quick.shorten', () => F.textAction('shorten')], ['magic', 'ai.quick.expand', () => F.textAction('expand')], ['spell', 'ai.quick.fix', () => F.textAction('fix')],
    ['notes', 'ai.quick.notes', () => F.notesForSlides(false)], ['translate', 'ai.quick.translate', () => F.textAction(document.documentElement.lang === 'ko' ? 'toEn' : 'toKo')], ['document', 'ai.quick.summary', () => F.summarize()], ['lightbulb', 'ai.quick.titles', () => F.titleIdeas()]];
  for (const [ic, key, fn] of Q) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'ibtn';
    b.innerHTML = `${icon(ic)}<span>${escapeHtml(t(key))}</span>`;
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', fn);
    quick.appendChild(b);
  }
  const gen = document.createElement('button');
  gen.type = 'button'; gen.className = 'ibtn primary'; gen.style.gridColumn = '1 / -1';
  gen.innerHTML = `${icon('ai')}<span>${escapeHtml(t('cmd.aiGenerate'))}</span>`;
  gen.addEventListener('click', () => F.generateDeckDialog());
  quick.appendChild(gen);
  const status = document.createElement('div');
  status.className = 'ai-status';
  const log = document.createElement('div');
  log.className = 'ai-log';
  const input = document.createElement('div');
  input.className = 'ai-input';
  input.innerHTML = `<textarea placeholder="${escapeHtml(t('ai.placeholder'))}"></textarea><div style="display:flex;flex-direction:column;gap:4px"><button type="button" class="ibtn primary" data-send>${icon('upload')}</button><button type="button" class="ibtn" data-clear title="${escapeHtml(t('ai.clear'))}">${icon('trash')}</button></div>`;
  const ta = input.querySelector('textarea');
  root.append(quick, status, log, input);

  const drawStatus = async () => {
    const ai = settings.get('ai');
    status.innerHTML = `<span class="ai-dot"></span>${escapeHtml(ai.provider)} · ${escapeHtml(ai.provider === 'localAi' ? ai.localAiModel || 'auto' : ai.provider === 'openai' ? ai.openaiModel : ai.claudeModel)}<button type="button" class="ibtn" style="margin-left:auto;height:22px">${icon('settings')}</button>`;
    status.querySelector('button').addEventListener('click', () => import('../editor/settingsDialog.js').then((m) => m.openSettings('ai')));
    const r = await testConnection();
    status.querySelector('.ai-dot').classList.add(r.ok ? 'ok' : 'bad');
    status.title = r.info;
    import('../editor/ui.js').then((m) => m.ui.setAiStatus(r.ok ? 'ok' : 'bad', r.info));
  };
  drawStatus();

  const draw = () => {
    log.innerHTML = '';
    for (const m of history) {
      const d = document.createElement('div');
      d.className = `ai-msg ${m.role}${m.error ? ' error' : ''}`;
      d.textContent = m.content;
      if (m.role === 'assistant' && !m.error && m.content) {
        const acts = document.createElement('div');
        acts.className = 'ai-actions';
        const mk = (ic, label, fn) => { const b = document.createElement('button'); b.className = 'ibtn'; b.innerHTML = `${icon(ic)}<span>${escapeHtml(label)}</span>`; b.addEventListener('click', fn); acts.appendChild(b); };
        mk('copy', t('btn.copyText'), () => { navigator.clipboard?.writeText(m.content); toast(t('msg.copied')); });
        mk('text', t('cmd.textBox'), () => ops.insertText(m.content));
        mk('notes', t('btn.toNotes'), () => store.change(t('bottom.notes'), () => { store.slide.notes = (store.slide.notes ? `${store.slide.notes}\n` : '') + m.content; }));
        mk('newSlide', t('btn.insertSlide'), () => { const lines = m.content.split('\n').map((l) => l.replace(/^\s*[-•*\d.)]+\s*/, '').trim()).filter(Boolean); ops.insertOutlineSlides([{ title: lines[0].slice(0, 90), bullets: lines.slice(1, 8) }]); });
        d.appendChild(acts);
      }
      log.appendChild(d);
    }
    log.scrollTop = log.scrollHeight;
  };
  const send = async () => {
    const q = ta.value.trim();
    if (!q || ctl) return;
    ta.value = '';
    history.push({ role: 'user', content: q });
    const ans = { role: 'assistant', content: '' };
    history.push(ans);
    draw();
    ctl = new AbortController();
    try {
      await chat(history.filter((m) => m !== ans && !m.error).slice(-12).map(({ role, content }) => ({ role, content })), {
        system: F.deckContext(), signal: ctl.signal,
        onText: (_, all) => { ans.content = all; const last = log.lastElementChild; if (last) { last.firstChild ? (last.firstChild.textContent = all) : (last.textContent = all); } log.scrollTop = log.scrollHeight; },
      });
    } catch (e) { ans.content = t('ai.failed', { msg: e.message || e }); ans.error = true; } finally { ctl = null; draw(); }
  };
  ta.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
  input.querySelector('[data-send]').addEventListener('click', send);
  input.querySelector('[data-clear]').addEventListener('click', () => { ctl?.abort(); history.length = 0; draw(); });
  draw();
  return root;
}
