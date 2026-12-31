// The main window's side of dialogs in windows of their own: it does what they ask (dialogwindow.js).
import * as native from './platform/native.js';
import { tauriApi } from './platform/tauriapi.js';
import { ask } from './engine.js';

export async function serveWindows(app) {
  if (!native.desktop) return;
  const { listen, emitTo } = await tauriApi('event');
  await listen('window-asks', async ({ payload: { id, from, method, args, data } }) => {
    const reply = { id };
    try {
      if (method === 'update') app.set(args);
      else if (method === 'notify') app.notice(args.text, args.kind);
      else if (method === 'formula') app.putFormula(args);
      else if (method === 'engine') { const r = ask(args.method, args.args, data ? native.fromBase64(data) : null); reply.value = r.value; reply.data = r.data ? native.toBase64(r.data) : null; } else throw new Error(`unknown: ${method}`);
    } catch (error) { reply.error = String(error?.message ?? error); }
    await emitTo(from, 'window-answer', reply);
  });
}
