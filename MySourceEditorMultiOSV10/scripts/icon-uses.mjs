// Which icon stands for which item: every icon name in the UI code is paired with the text key of the item
// it is drawn on (the command, row, tab, button or field), and an icon that stands for two different items
// is reported. The same item may show its icon in many places (the menu, the toolbar, the settings toggle).
//   node scripts/icon-uses.mjs          → the icons shared by different items (exit code 1 when any)
//   node scripts/icon-uses.mjs --all    → every icon and its items
//   node scripts/icon-uses.mjs --only src/tools/,src/panels/  → only icons drawn in those files
// test/unit/icons.test.js runs the same check.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Marks of a kind, not of an item: a notice's severity (info, warning, error), busy, scroll and pager arrows. */
export const KIND_ICONS = new Set(['info', 'warning', 'error', 'dot', 'chevronLeft', 'chevronRight', 'chevronUp', 'chevronDown', 'hourglass']);

/**
 * Texts that name the same item, so they may show the same icon: the command and its settings toggle, a tool and
 * its window, title and run button, a status chip and the setting it shows, the generic buttons of every list
 * (New, Edit, Delete, Save, Cancel …). Each group is [the item, its other keys …].
 */
export const SAME_ITEM_GROUPS = [
  // generic buttons and fields: the same action wherever it is
  ['common.ok', 'common.done', 'error.copied', 'status.savedShort', 'settings.contrastOk'],
  ['common.cancel'],
  ['common.close', 'window.close'],
  ['common.save', 'action.save'],
  ['macro.delete', 'clips.delete', 'script.delete', 'remote.deleteTitle', 'common.delete'],
  ['macro.edit', 'project.edit', 'project.editTitle'],
  ['usertools.new', 'remote.newAccount'],
  ['action.copy', 'results.copy', 'error.copy'],
  ['preview.refresh', 'explorer.refresh', 'symbols.refresh', 'relations.refresh', 'remote.refresh'],
  ['fif.browse'],
  // the same item under two texts
  ['action.openReadonly', 'action.readonly', 'settings.openReadonly', 'explorer.openReadonly', 'edit.readonlyShort', 'info.readonly', 'opts.yes'],
  ['tool.find', 'reader.find'],
  ['action.replace', 'find.replaceOne'],
  ['find.replaceAll'],
  ['tool.findfiles', 'fif.run', 'progress.findInFiles', 'explorer.findInFolder'],
  ['action.findNext'], ['action.findPrev'],
  ['find.listAll', 'bottom.results', 'results.none', 'results.summary'],
  ['edit.selectAllMatches', 'find.selectAll'],
  ['find.clearMarks'],
  ['fif.include', 'settings.projectInclude', 'fif.includeHint'],
  ['fif.exclude', 'settings.projectExclude', 'fif.excludeHint'],
  ['fif.folder', 'fif.folderHint', 'drop.folderTitle'],
  ['settings.backupOnSave', 'fif.backup'],
  ['tool.goto', 'goto.go'],
  ['tool.compare', 'compare.run', 'compare.chip', 'compare.equal', 'tab.compareActive', 'explorer.compareActive'],
  ['tool.foldercompare'],
  ['tool.sort', 'sort.run'],
  ['tool.columns'],
  ['tool.encoding', 'encoding.current', 'info.encoding'],
  ['tool.stats', 'info.countWords'],
  ['tool.hash', 'hash.run'],
  ['tool.charmap'],
  ['tool.macros', 'macro.summary'],
  ['tool.script'],
  ['tool.usertools'],
  ['tool.snippets', 'panel.clips', 'clips.manage'],
  ['tool.rename', 'rename.apply'],
  ['tool.languages'],
  ['tool.git', 'git.status'],
  ['tool.remote'],
  ['tool.console', 'bottom.console', 'console.none'],
  ['tool.runTools', 'bottom.output', 'output.none'],
  ['remote.password', 'remote.passwordFor', 'remote.passwordField'],
  ['ulang.importMenu', 'ulang.import'],
  ['macro.record', 'status.recording'],
  ['macro.play', 'macro.playEdited'],
  ['macro.repeat', 'macro.repeatMenu'],
  ['project.open', 'welcome.point1', 'project.title', 'project.openBtn', 'explorer.project', 'fif.project', 'start.projects', 'project.status', 'error.project'],
  ['project.new', 'project.create', 'explorer.asProject'],
  ['project.files', 'project.filesFind'],
  ['project.samples', 'start.samples', 'welcome.sample', 'welcome.point3', 'settings.startShowSamples'],
  ['explorer.openDocs', 'fif.open'],
  ['action.startPage', 'settings.startPage', 'menu.home', 'settings.startOpenButton', 'settings.startOpen', 'tip.home', 'settings.showStartPage'],
  ['action.recentFiles', 'settings.recent', 'start.recent', 'recent.title', 'start.recentCard', 'settings.startShowRecent'],
  ['action.settings', 'settings.title'],
  ['action.shortcuts', 'settings.shortcuts'],
  ['action.about', 'about.title'],
  ['action.themeChoose', 'settings.theme', 'theme.title'],
  ['action.language', 'settings.language', 'status.uiLanguage'],
  ['action.tutorial', 'welcome.start', 'start.tutorialStart', 'start.tutorialGo', 'tutorial.title', 'settings.tutorial'],
  ['action.tutorialDoc', 'tip.tutorialDoc'],
  ['action.userGuide', 'tip.userGuide'],
  ['action.tutorialVideo'],
  ['action.welcome', 'welcome.title', 'settings.showWelcome'],
  ['action.exit', 'confirm.exitTitle'],
  ['action.close'],
  ['action.bottomPanel', 'bottom.title'],
  ['action.rightPanel', 'panel.collapseRight'],
  ['action.leftPanel', 'panel.collapseLeft'],
  ['action.clearBackground', 'settings.bgClear'],
  ['action.backgroundImage', 'settings.bgImage'],
  ['action.shuffleBackground'],
  ['settings.animation', 'settings.background', 'start.background', 'start.bgKind', 'settings.bgKind', 'settings.startShowBackground'],
  ['settings.bgInterval', 'start.bgInterval'],
  ['settings.animationSpeed'],
  ['doc.unsavedShort', 'confirm.closeTitle', 'doc.unsaved'],
  ['error.unexpected', 'error.title'],
  ['bottom.messages', 'action.showMessages', 'bottom.noMessages'],
  ['bottom.clear', 'action.clearMessages'],
  ['bottom.context', 'context.hint'],
  ['context.toggle', 'context.off', 'context.turnOn'],
  ['panel.symbols', 'symbols.empty', 'welcome.point2'],
  ['panel.relations', 'relations.hint'],
  ['panel.bookmarks', 'bookmark.none'],
  ['nav.jumpDefinition', 'nav.choose', 'context.jump'],
  ['view.wordWrap'], ['view.lineNumbers'], ['view.folding'], ['view.showLineEnds'], ['view.showWhitespace'],
  ['view.splitView', 'view.splitShort'],
  ['view.preview', 'preview.of'],
  ['view.hexMode', 'hex.binary', 'hex.back', 'open.asHex'],
  ['view.fullscreen', 'reader.fullscreen'],
  ['view.useTabs'],
  ['settings.tabSize', 'status.indent', 'status.tabs', 'status.spaces'],
  ['crypt.encrypt', 'crypt.encryptTitle'],
  ['crypt.decrypt', 'crypt.decryptOk', 'crypt.openTitle', 'crypt.decryptAsk'],
  ['common.name', 'project.name', 'usertools.name', 'clips.name', 'remote.name', 'macro.name', 'script.name'],
  ['common.pickFile', 'compare.pickFile', 'compare.file', 'settings.bgChoose'],
  ['settings.startShowTools', 'start.toolsCard'],
  ['settings.startShowTutorialBanner', 'start.tutorialBanner'],
  ['settings.editorFont', 'settings.monoDefault'],
  ['settings.fontFamily', 'settings.font', 'settings.fontDefault'],
  ['action.leftPanel', 'panel.explorer'],
  ['print.color', 'print.colorColor'],
  ['settings.reset', 'style.default'],
  ['status.sel', 'status.bytes', 'status.selection'],
  ['action.selectAll', 'action.selectText'],
  ['action.commandPalette', 'palette.commands'],
  ['action.open', 'recent.open'],
  ['settings.themeDark', 'theme.darkGroup'],
  ['settings.themeLight', 'theme.lightGroup'],
  ['settings.themeCustom', 'settings.useCustom', 'theme.custom'],
  ['settings.syntaxPalette'],
  ['edit.overwrite', 'edit.overwriteShort'],
  ['edit.columnMode', 'edit.columnShort', 'edit.columnOn'],
  ['edit.complete', 'settings.autoComplete'],
  ['edit.insertDateTime'],
  ['eol.menu', 'status.eol'],
  ['encoding.bom', 'settings.writeBom'],
  ['textop.wrap', 'textop.wrapWidth'],
  ['print.printer', 'print.printerSection', 'print.default'],
  ['action.print', 'print.title', 'print.print', 'reader.print'],
  ['menu.help'],
  ['charmap.insert'],
  ['clips.insert'],
  ['symbols.kind', 'symbols.allKinds'],
  ['status.lineCol', 'status.position'],
];
/** key → the item it names (the first key of its group). */
export const SAME_ITEM = Object.fromEntries(SAME_ITEM_GROUPS.flatMap(([item, ...keys]) => [[item, item], ...keys.map((k) => [k, item])]));

const NON_ICON_FIRST = /\b(?:button|btn|toggle|check|sel|select|seg|segmented|numberField|textField|tool|open|run|showMenu|menuItems|setting|updateSettings|sub|openDocWindow|openTool|showRightTab|showBottomTab|openSample|popups.open|post|section|area|input)\(\s*$|\b(?:id|kind|value|data|name|type|key):\s*$/;
/** ['id', 'icon', 'text.key'] — the first string of such a tuple is its id. */
const TUPLE_ID = /\[\s*$/;
/** A setting key in second place (select('data-select', 'key', …)) or first (uiFontSelect('key', …)) is not an icon. */
const SETTING_KEY = /\b(?:select|sel|numberField|draftToggle)\(\s*'[^']*'\s*,\s*$|\buiFontSelect\(\s*$/;
const KEY_RE =/(?:\bt\(\s*|label:\s*|title:\s*|text:\s*|tip:\s*|placeholder:\s*)[`']([a-zA-Z][\w-]*\.[\w.:${}-]+)[`']/g;
const BOUNDARY = /\)\s*,\s*(?=[a-zA-Z_$][\w.]*\()|\]\s*,\s*\[|\}\s*,\s*\{|\}\]\s*,|\),\s*\n|;\s+(?=\S)/g;

const walk = (dir) => readdirSync(dir).flatMap((n) => { const p = path.join(dir, n); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.js') ? [p] : []; });

/** [{ icon, key, where }] for every icon name paired with the text key on its item. */
export async function iconUses() {
  globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
  const { hasIcon } = await import(pathToFileURL(path.join(root, 'src', 'icons.js')).href);
  for (const extra of ['icons-app.js', 'icons-src.js', 'icons-code.js', 'icons-enc.js', 'icons-lang.js', 'icons-items.js', 'icons-tools-items.js', 'icons-panel-items.js']) await import(pathToFileURL(path.join(root, 'src', extra)).href).catch(() => {});
  const files = walk(path.join(root, 'src')).filter((f) => !/[\\/](lib|print|i18n)[\\/]|[\\/]icons[^\\/]*\.js$|icon-tones\.js$|flags\.js$/.test(f));
  const out = [];
  for (const file of files) {
    const rel = path.relative(root, file).replace(/\\/g, '/');
    readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, index) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      const cuts = [0, ...[...line.matchAll(BOUNDARY)].map((m) => m.index + 1), line.length];
      for (let i = 0; i < cuts.length - 1; i += 1) {
        const seg = line.slice(cuts[i], cuts[i + 1]);
        const icons = [...seg.matchAll(/'([a-zA-Z][a-zA-Z0-9]+)'/g)].filter((m) => hasIcon(m[1]) && !NON_ICON_FIRST.test(seg.slice(0, m.index)) && !SETTING_KEY.test(seg.slice(0, m.index)) && !/[!=]==?\s*$/.test(seg.slice(0, m.index))
          && !(TUPLE_ID.test(seg.slice(0, m.index)) && /^\s*,\s*(?:'[a-zA-Z][a-zA-Z0-9]*'\s*,|t\()/.test(seg.slice(m.index + m[0].length))));
        if (!icons.length) continue;
        const keys = [...seg.matchAll(KEY_RE)].map((m) => ({ key: m[1], at: m.index }));
        for (const m of seg.matchAll(/'([a-z][\w]*\.[\w.:-]+)'/g)) if (!keys.some((k) => k.at <= m.index && m.index <= k.at + k.key.length + 12)) keys.push({ key: m[1], at: m.index });
        for (const m of icons) {
          let best = null;
          if (/\bicon\(\s*(?:[^'()]*\?\s*)?$/.test(seg.slice(Math.max(0, m.index - 40), m.index)) && /<|\$\{/.test(seg)) {
            // An icon in markup belongs to its element: the title of the tag it sits in, or the text right after it.
            const tagStart = seg.lastIndexOf('<', m.index);
            const own = keys.filter((k) => tagStart >= 0 && k.at > tagStart && k.at < m.index && !seg.slice(tagStart, m.index).includes('>'));
            const inTag = keys.filter((k) => tagStart >= 0 && k.at > tagStart && k.at < m.index && !/<\/|\$\{icon\(/.test(seg.slice(k.at, m.index)));
            const after = keys.filter((k) => k.at > m.index && k.at - m.index < 70 && !/icon\(/.test(seg.slice(m.index + m[0].length, k.at)));
            const k = own.at(-1) ?? after[0] ?? inTag.at(-1);
            if (k) best = { key: k.key };
          } else {
            for (const k of keys) { const d = Math.abs(k.at - m.index); if (!best || d < best.d) best = { key: k.key, d }; }
          }
          // A key made at run time (`x.${y}`) names many items: it counts only for the icon written right in its
          // object ({ icon: 'x', label: `a.${b}` }); a table of icons per entry beside it gives each entry its own.
          const direct = /\b(?:icon|glyph|okIcon):\s*$/.test(seg.slice(0, m.index));
          const key = best?.key?.includes('${') && !direct ? null : best?.key ?? null;
          out.push({ icon: m[1], key, where: `${rel}:${index + 1}` });
        }
      }
    });
  }
  return out;
}

/** Icons drawn for more than one item: [{ icon, items: [{ item, keys, where }] }]. A key made at run time (`x.${y}`) is many items. */
export async function sharedIcons({ all = false } = {}) {
  const byIcon = new Map();
  for (const use of await iconUses()) {
    if (!use.key || (!all && KIND_ICONS.has(use.icon))) continue;
    const item = SAME_ITEM[use.key] ?? use.key;
    if (!byIcon.has(use.icon)) byIcon.set(use.icon, new Map());
    const items = byIcon.get(use.icon);
    if (!items.has(item)) items.set(item, { item, keys: new Set(), where: [] });
    items.get(item).keys.add(use.key);
    items.get(item).where.push(use.where);
  }
  return [...byIcon].map(([icon, items]) => ({ icon, items: [...items.values()].map((x) => ({ ...x, keys: [...x.keys] })) }))
    .filter((x) => all || x.items.length > 1 || x.items.some((i) => i.item.includes('${')))
    .sort((a, b) => b.items.length - a.items.length || a.icon.localeCompare(b.icon));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const all = process.argv.includes('--all');
  const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].split(',') : null;
  const list = (await sharedIcons({ all })).filter((x) => !only || x.items.some((i) => i.where.some((w) => only.some((o) => w.startsWith(o)))));
  for (const { icon, items } of list) {
    console.log(`${icon} (${items.length})`);
    for (const x of items) console.log(`    ${x.item.padEnd(34)} ${[...new Set(x.where)].slice(0, 4).join(' ')}`);
  }
  if (!all) console.log(`${list.length} icons stand for more than one item`);
  process.exit(!all && list.length ? 1 : 0);
}
