# MyTextMaster plugin developer guide

A MyTextMaster plugin is **one JavaScript module file**. It adds commands to the menu (**Tools › Plugins**) and can step in when a document is opened or saved. This guide describes plugin interface **version 2**.

## 1. A plugin in five minutes

1. **Tools › Plugins › New plugin (template)** — an example using every feature opens as a new document (`my-plugin.js`).
2. Edit it. `name` is the name in the menu; installing again with the same name replaces the plugin.
3. **Tools › Plugins › Install this document as a plugin** — the document need not be saved. A syntax error shows as a notice and in the **Log** with its line.
4. Run its commands from **Tools › Plugins › (plugin name)**. After more edits, step 3 again loads the new code.

If you develop in a file on disk, install it with **Plugin manager › Add from file**, then after each edit **Tools › Plugins › Reload plugins from their files** updates every plugin installed from a file (desktop app; the file path is remembered).

## 2. The shape of a plugin

```js
export default {
  name: 'Line tools',            // required: the menu name and the plugin's identity
  version: '1.0.0',              // optional: shown in the manager
  description: 'Reverse lines …', // optional: shown in the manager
  apiVersion: 2,                 // optional: the interface of this guide (missing means 1 — everything of 1 is in 2)

  commands: [
    { id: 'reverse', label: 'Reverse lines', key: 'Ctrl+Alt+1', run(ctx) { return { text: ctx.text.split('\n').reverse().join('\n') }; } },
  ],

  onOpen(ctx) { return {}; },   // optional: after a document is opened
  onSave(ctx) { return {}; },   // optional: just before a document is saved
};
```

- Each command: `id` (unique in the plugin), `label` (menu text), `run(ctx)`, and optionally `key` (a shortcut).
- `run`, `onOpen` and `onSave` return a **result object**, or a `Promise` of one (`async` functions are fine).
- A plugin may have only `onOpen` / `onSave` and no `commands`.

## 3. Where it runs (security)

- Every call runs in a **new Web Worker**. A plugin cannot touch the page (DOM), the files or the program; it works only with the **`ctx` it gets and the result it returns**.
- One call must finish within **15 seconds** (it is stopped otherwise, with a notice).
- What a worker has is available (`fetch`, `crypto`, `TextEncoder`, `Intl`, `setTimeout` …). Other modules can be loaded with `import('https://…')`, which fails offline — keep a plugin in one file where you can.
- To remember values between calls use **`ctx.storage` / the result's `storage`**, not globals (the worker is new every time).

## 4. `ctx` — what a plugin gets

| Name | Type | Meaning |
|---|---|---|
| `apiVersion` | number | The program's interface version (`2`) |
| `event` | string | `'command'`, `'onOpen'` or `'onSave'` |
| `text` | string | The whole document (line ends are always `\n`) |
| `selection` | `{ from, to, text }` | The main selection (`from` / `to` are positions in `text`) |
| `selections` | `[{ from, to }]` | Every selection (multiple cursors) |
| `cursor` | `{ offset, line, col }` | The cursor (`line` / `col` from 1) |
| `fileName` | string | The file name (`notes.md`; a new document `Untitled-1.txt` …) |
| `filePath` | string \| `null` | The path on disk (desktop, saved documents only) |
| `kind` | string | `'markdown'`, `'html'` or `'text'` |
| `language` | string | The highlighting language (`'JavaScript'`, `'Python'`, `'text'` …) |
| `encoding` | string | The save encoding (`'utf-8'`, `'euc-kr'`, `'shift_jis'` …) |
| `eol` | string | The line end of `ctx.text` (always `'\n'`; the file's own line end is applied on save) |
| `uiLanguage` | string | The interface language `'ko'` / `'en'` — for messages |
| `documents` | `[{ name, path, kind, active, modified }]` | The open documents (no text) |
| `storage` | object | What this plugin stored last time (starts as `{}`) |

## 5. The result — what a plugin returns

Return `{}` to change nothing. Several entries can come together (of the text changes, **only one** applies, in this order).

**Text changes (one of)**

| Name | Type | Effect |
|---|---|---|
| `text` | string | The whole document becomes this (only the changed part is applied: **one undo** reverts it) |
| `replaceSelection` | string | The selection(s) become this |
| `insert` | string | Inserted at the cursor |
| `replacements` | `[{ from, to, insert }]` | Several changes at once (positions in `ctx.text` **before** the change, not overlapping) |

**Others**

| Name | Type | Effect |
|---|---|---|
| `select` | `{ from, to }` or an array | Sets the selection (an array: multiple cursors) |
| `goto` | number or `{ line, col }` | Goes to that line |
| `results` | `[{ line, col, length, text? }]` | Listed in the bottom panel's **Find results** (a click goes there) |
| `open` | `{ name, text, kind? }` | Opens a new document (`kind`: `'markdown'`, `'html'`, `'text'`) |
| `copy` | string | Copied to the clipboard |
| `storage` | object | Replaces this plugin's stored value (the next `ctx.storage`; kept as JSON, 1 MB for all plugins) |
| `message` | string | A notice in the status bar |
| `error` | string | An error notice (red) |
| `log` | string | One line in the bottom panel's **Log** |

The results of `onOpen` and `onSave` apply the same way. A `text` from `onSave` is **what gets saved** (a formatter, trailing-space removal …).

## 6. Shortcut keys

- Write a command's `key` like `'Ctrl+Alt+U'`, `'Ctrl+Shift+F9'`, `'Alt+F12'`; the order of the modifiers does not matter.
- When the program's own command has the same key, **the program's command wins** — pick a free key (**Help › Shortcuts** lists the keys in use).
- The keys work while an editable document is open.

## 7. Examples

### Sort the selected lines (replacements)

```js
export default {
  name: 'Sort selected lines', apiVersion: 2,
  commands: [{
    id: 'sort', label: 'Sort the selected lines', key: 'Ctrl+Alt+S',
    run(ctx) {
      const { text, selection } = ctx;
      const start = text.lastIndexOf('\n', selection.from - 1) + 1;
      let end = text.indexOf('\n', selection.to);
      if (end < 0) end = text.length;
      const sorted = text.slice(start, end).split('\n').sort((a, b) => a.localeCompare(b)).join('\n');
      return { replacements: [{ from: start, to: end, insert: sorted }] };
    },
  }],
};
```

### List the links (Find results)

```js
export default {
  name: 'Find links', apiVersion: 2,
  commands: [{
    id: 'links', label: 'Show every link of the document',
    run(ctx) {
      const results = [];
      ctx.text.split('\n').forEach((line, i) => {
        for (const m of line.matchAll(/https?:\/\/\S+/g)) results.push({ line: i + 1, col: m.index + 1, length: m[0].length });
      });
      return { results, message: ctx.uiLanguage === 'ko' ? `링크 ${results.length}개` : `${results.length} links` };
    },
  }],
};
```

### Tidy JSON on save (onSave)

```js
export default {
  name: 'Tidy JSON', apiVersion: 2,
  onSave(ctx) {
    if (!ctx.fileName.endsWith('.json')) return {};
    try { return { text: JSON.stringify(JSON.parse(ctx.text), null, 2) + '\n' }; }
    catch (e) { return { error: 'JSON error: ' + e.message }; }   // the save still goes ahead
  },
};
```

### Remember a count (storage)

```js
export default {
  name: 'Counter', apiVersion: 2,
  commands: [{ id: 'count', label: 'How many times?', run: (ctx) => {
    const n = (ctx.storage.n ?? 0) + 1;
    return { storage: { n }, message: `Run ${n}` };
  } }],
};
```

## 8. Debugging

- Errors (syntax errors too) show as a status bar notice and in the bottom panel's **Log**, with where they happened (the top of the stack).
- To look at a value, return `{ log: JSON.stringify(value) }`.
- In the plugin manager a plugin can be switched off and on or removed. A switched-off plugin's commands, keys, onOpen and onSave do nothing.

## 9. Sharing

- A plugin is one `.js` file: hand it out as it is. It is installed with **Tools › Plugins › Plugin manager › Add from file**.
- Plugins are kept with the program's data (per user) and shared by every window.

## 10. Interface versions

| Version | Contents |
|---|---|
| 1 | `name`, `commands[].run(ctx)`; `ctx`: `text`, `selection`, `selections`, `fileName`, `language`, `eol`; results: `text`, `replaceSelection`, `insert`, `message`, `log` |
| 2 | everything of 1 + `version`, `description`, `apiVersion`, command `key`, `onOpen`, `onSave`; `ctx`: `cursor`, `filePath`, `kind`, `encoding`, `uiLanguage`, `documents`, `storage`, `event`, `apiVersion`; results: `replacements`, `select`, `goto`, `results`, `open`, `copy`, `storage`, `error` |

Version 1 plugins keep working unchanged.
