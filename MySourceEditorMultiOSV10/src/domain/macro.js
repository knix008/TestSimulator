// Keystroke macros (UltraEdit): what is typed in the editor (keys with their modifiers, text, input-method text) and
// the commands run while recording, played back in the same order. Saved macros live in localStorage. Pure data
// handling here; the app (src/app.js) records and plays.
import { MACROS_KEY } from './settings.js';

/** Commands that are not recorded: the macro commands themselves and ones that only open windows or change the look. */
export const NOT_RECORDED = new Set(['macroRecord', 'macroPlay', 'macroRepeat', 'macroSave', 'macroLoad', 'macros', 'commandPalette', 'settings', 'about', 'shortcuts', 'welcome',
  'tutorial', 'userGuide', 'tutorialDoc', 'startPage', 'exit', 'print', 'fullscreen', 'theme', 'themeMenu', 'language', 'leftPanel', 'rightPanel', 'bottomPanel', 'statusBar',
  'shuffleBackground', 'backgroundImage', 'clearBackground', 'zoomIn', 'zoomOut', 'zoomReset', 'showMessages', 'clearMessages']);
/** Keys a macro keeps besides characters (with or without modifiers). */
const KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', 'Tab', 'Enter', 'Escape', 'Backspace', 'Delete', 'Insert']);

export function createRecorder() {
  let steps = null;
  return {
    get recording() { return steps != null; },
    start() { steps = []; },
    /** The recorded steps (recording ends). */
    stop() { const out = steps ?? []; steps = null; return out; },
    /** A key the editor handles (with Ctrl/Alt, or a navigation/editing key); plain characters arrive as text. */
    key(event) {
      if (!steps || event.isComposing || ['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return false;
      const mod = event.ctrlKey || event.metaKey || event.altKey;
      if (!mod && event.key.length === 1) return this.text(event.key);
      if (!(mod || KEYS.has(event.key))) return false;
      steps.push({ type: 'key', key: event.key, code: event.code, ctrl: Boolean(event.ctrlKey), meta: Boolean(event.metaKey), alt: Boolean(event.altKey), shift: Boolean(event.shiftKey) });
      return true;
    },
    text(text) {
      if (!steps || !text) return false;
      const last = steps[steps.length - 1];
      if (last?.type === 'text') last.text += text; else steps.push({ type: 'text', text });
      return true;
    },
    command(id) {
      if (!steps || NOT_RECORDED.has(id) || id.startsWith('macro')) return false;
      steps.push({ type: 'command', id });
      return true;
    },
  };
}

/** A short description for menus and the log: "12 keys, 1 text, 2 commands". */
export function describeSteps(steps) {
  const n = { key: 0, text: 0, command: 0 };
  for (const s of steps ?? []) n[s.type] = (n[s.type] ?? 0) + 1;
  return n;
}

/** The steps as readable text (the macro window shows and edits it): one step per line. */
export function stepsToText(steps) {
  return (steps ?? []).map((s) => {
    if (s.type === 'text') return `Text ${JSON.stringify(s.text)}`;
    if (s.type === 'command') return `Command ${s.id}`;
    return `Key ${[s.ctrl && 'Ctrl', s.meta && 'Meta', s.alt && 'Alt', s.shift && 'Shift', s.key].filter(Boolean).join('+')}`;
  }).join('\n');
}

/** Reads the text form back (`Text "…"`, `Command id`, `Key Ctrl+Shift+Home`). Bad lines throw with their number. */
export function textToSteps(text) {
  const out = [];
  for (const [i, raw] of String(text ?? '').split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    const m = /^(\w+)\s+(.*)$/.exec(line);
    if (!m) throw new Error(`line ${i + 1}: ${line}`);
    const [, kind, rest] = m;
    if (/^text$/i.test(kind)) out.push({ type: 'text', text: JSON.parse(rest) });
    else if (/^command$/i.test(kind)) out.push({ type: 'command', id: rest.trim() });
    else if (/^key$/i.test(kind)) {
      const parts = rest.split('+');
      const key = parts.pop();
      const has = (k) => parts.some((p) => p.toLowerCase() === k);
      out.push({ type: 'key', key: key === 'Space' ? ' ' : key, ctrl: has('ctrl'), meta: has('meta'), alt: has('alt'), shift: has('shift') });
    } else throw new Error(`line ${i + 1}: ${line}`);
  }
  return out;
}

export function loadMacros(storage = globalThis.localStorage) {
  try {
    const list = JSON.parse(storage?.getItem(MACROS_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((m) => m && typeof m.name === 'string' && Array.isArray(m.steps)).map((m) => ({ name: m.name, steps: m.steps.filter(validStep), at: m.at ?? 0 })) : [];
  } catch { return []; }
}

export function saveMacros(list, storage = globalThis.localStorage) {
  storage?.setItem(MACROS_KEY, JSON.stringify(list.map((m) => ({ name: m.name, steps: m.steps, at: m.at ?? Date.now() }))));
}

/** Adds or replaces a macro by name (names are unique, case-insensitive). */
export function putMacro(list, name, steps) {
  const clean = String(name ?? '').trim() || 'macro';
  const out = list.filter((m) => m.name.toLowerCase() !== clean.toLowerCase());
  out.push({ name: clean, steps: steps.filter(validStep), at: Date.now() });
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function validStep(s) {
  if (s?.type === 'key') return typeof s.key === 'string' && s.key.length > 0;
  if (s?.type === 'text') return typeof s.text === 'string';
  if (s?.type === 'command') return typeof s.id === 'string';
  return false;
}
