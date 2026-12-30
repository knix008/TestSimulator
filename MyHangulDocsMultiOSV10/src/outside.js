// Other AI programs on this computer (desktop): they start the program once more with `--mcp`, which hands what
// they ask to this window (src-tauri/src/mcp.rs). Here it runs the same tools as the assistant in the panel.
import * as native from './platform/native.js';
import { T } from './i18n.js';
import { runTool, toolList, changesOf } from './ai/tools.js';

export function makeOutside(app) {
  if (!native.desktop) return { apply() {} };
  let on = null; let last = Promise.resolve(); let said = false;
  native.invokeCommand('link_tools', { tools: toolList() }).catch(() => {});
  native.listenHere('tool-asked', ({ id, tool, args }) => {
    // One after the other: two programs do not write into the same sentence.
    last = last.then(async () => {
      if (!said) { said = true; app.notice(T('다른 AI 프로그램이 이 창에서 작업합니다', 'Another AI program works in this window'), 'info'); }
      const changes = changesOf(tool, args ?? {});
      const answer = changes.length && !app.settings.mcpWrite ? { text: 'The user lets other programs look but not change anything (Settings → Other AI programs).', bad: true } : await runTool(app, tool, args ?? {});
      await native.invokeCommand('link_answer', { id, answer });
    }).catch(() => {});
  });
  return {
    /** The setting has changed, or the program has started. */
    apply() {
      const want = Boolean(app.settings.mcpOn);
      if (want === on) return;
      on = want;
      native.invokeCommand('link_set', { on: want }).catch((error) => { on = null; app.failed(error); });
    },
  };
}
