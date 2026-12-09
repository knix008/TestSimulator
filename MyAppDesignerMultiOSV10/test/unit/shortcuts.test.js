// Keyboard shortcuts: every key combination runs one command, every shortcut a command shows in
// its menu entry and tooltip really works, tool letters and plain shortcuts never clash, and the
// Shortcuts list of Help shows them all.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { commands, SHORTCUTS, PLAIN_SHORTCUTS, toolForKey } = await import('../../src/commands.js');
const { TOOLS } = await import('../../src/editor/canvas.js');

const combo = ([key, shift, alt]) => `${shift ? 'Shift+' : ''}${alt ? 'Alt+' : ''}${key}`;
/** Keys that type a different character with Shift on a US keyboard ('+' is Shift+'='). */
const SHIFTED = { '+': '=', '}': ']', '{': '[', '>': '.', '<': ',', '?': '/', ')': '0', '!': '1', '@': '2' };

/** A shortcut label ('Ctrl+Shift+E', 'Shift+A', 'Alt+1') as [ctrl, key, shift, alt]. */
function parseLabel(label) {
  const parts = label.split('+');
  const key = parts.pop().toLowerCase();
  return [parts.includes('Ctrl'), key === '' ? '+' : key, parts.includes('Shift'), parts.includes('Alt')];
}

test('every shortcut runs a command that exists', () => {
  for (const entry of [...SHORTCUTS, ...PLAIN_SHORTCUTS]) assert.ok(commands[entry[3]], `${combo(entry)} → ${entry[3]}`);
});

test('no key combination runs two different commands', () => {
  for (const [name, table] of [['Ctrl', SHORTCUTS], ['plain', PLAIN_SHORTCUTS]]) {
    const seen = new Map();
    for (const entry of table) {
      const k = combo(entry);
      if (seen.has(k)) assert.equal(seen.get(k), entry[3], `${name} ${k}: ${seen.get(k)} and ${entry[3]}`);
      seen.set(k, entry[3]);
    }
  }
});

test('the shortcut a menu entry shows is the one that works', () => {
  // Shown but handled elsewhere: Delete and Esc on the canvas, Enter into a group, the system's Alt+F4 and Cmd+Q.
  const elsewhere = new Set(['Delete', 'Esc', 'Enter', 'Shift+Enter', 'Alt+F4', 'Ctrl+Q']);
  for (const [id, c] of Object.entries(commands)) {
    if (!c.key || elsewhere.has(c.key)) continue;
    const [ctrl, key, shift, alt] = parseLabel(c.key);
    if (id.startsWith('tool:')) {
      // Tool letters go through the canvas's own key handler.
      assert.equal(toolForKey(key, shift), id.slice(5), `${id} shows ${c.key} but that key picks another tool`);
      continue;
    }
    const table = ctrl ? SHORTCUTS : PLAIN_SHORTCUTS;
    const found = table.find(([k, s, a, cmd]) => cmd === id && s === shift && a === alt && (k === key || SHIFTED[k] === key || k === SHIFTED[key]));
    assert.ok(found, `${id} shows ${c.key} but no such shortcut runs it`);
  }
});

test('tool letters: one tool per key, never taken by a plain shortcut', () => {
  const keys = Object.values(TOOLS).map((t) => t.key).filter(Boolean);
  assert.equal(new Set(keys).size, keys.length, 'each tool has its own key');
  for (const [id, tool] of Object.entries(TOOLS)) {
    if (!tool.key) continue;
    const shift = tool.key !== tool.key.toLowerCase();
    assert.equal(toolForKey(tool.key.toLowerCase(), shift), id, `${tool.key} picks ${id}`);
    const clash = PLAIN_SHORTCUTS.find(([k, s, a]) => k === tool.key.toLowerCase() && s === shift && !a);
    assert.equal(clash, undefined, `${tool.key} is the ${id} tool, not ${clash?.[3]}`);
  }
  assert.deepEqual(['v', 'f', 'r', 'o', 't', 'p', 'h', 'c', 'k'].map((k) => toolForKey(k, false)), ['move', 'frame', 'rect', 'ellipse', 'text', 'pen', 'hand', 'comment', 'scale']);
});

test('Help › Shortcuts lists every command that has a shortcut', () => {
  const popup = fs.readFileSync(path.join(root, 'src', 'popup.js'), 'utf8');
  const list = /export const SHORTCUT_LIST = \[([\s\S]*?)\n\];/.exec(popup)[1];
  const rows = [...list.matchAll(/\[(?:'((?:[^'\\]|\\.)*)'|"([^"]*)"), '([\w.]+)'\]/g)].map((m) => [(m[1] ?? m[2]).replace(/\\\\/g, '\\'), m[3]]);
  const labels = new Set(rows.map((r) => r[1]));
  const shown = new Set(rows.map(([key, label]) => `${key}|${label}`));
  const missing = Object.entries(commands).filter(([, c]) => c.key && c.label && !shown.has(`${c.key}|${c.label}`)).map(([id, c]) => `${id} (${c.key})`);
  assert.deepEqual(missing, []);
  for (const tool of Object.keys(TOOLS)) if (TOOLS[tool].key) assert.ok(labels.has(`tool.${tool}`), `tool ${tool}`);
});
