// An operator's settings asked for before it runs: one row each, and a button that starts it.
import { defaultsOf, getOp } from '../core/ops.js';
import { h } from './dom.js';
import { openDialog } from './dialogs.js';
import { nameOf, t } from './i18n.js';
import { propsForm } from './opform.js';
import { button } from './widgets.js';

const last = new Map(); // operator id → what it was run with last

/** `values` go over what was used last time; `run(values)` takes the place of running the operator; `after` follows it. */
export function askOp(app, id, { width = 360, height = 220, values = {}, run = null, after = () => {}, title = null } = {}) {
  const op = getOp(id);
  const now = { ...defaultsOf(op), ...last.get(id), ...values };
  const form = h('div', { className: 'remesh-form ask-form' });
  let opened = null;
  const build = () => {
    // What one setting can be may hang on another.
    const props = op.props.map((p) => { if (!p.options) return p; const options = p.choose?.(now) ?? p.options; if (!options.includes(now[p.name])) [now[p.name]] = options; return { ...p, options: p.nameOf ? options.map((v) => [v, p.nameOf(v)]) : options }; });
    form.replaceChildren(...propsForm({ ...op, props }, now, (next) => { Object.assign(now, next); build(); }));
  };
  const close = () => opened.then((d) => d?.close());
  const go = () => {
    last.set(id, Object.fromEntries(op.props.filter((p) => !p.hidden && p.keep !== false).map((p) => [p.name, now[p.name]])));
    close();
    if (run) run({ ...now }); else app.op(id, { ...now });
    after();
  };
  build();
  opened = openDialog({
    id: `ask-${id.replace('.', '-')}`, title: title ?? nameOf(op), icon: op.icon, width, height, body: form,
    actions: [button(t('Cancel', '취소'), close, { icon: 'close', testid: 'ask-cancel' }), button(t('Run', '실행'), go, { icon: op.icon, className: 'primary', testid: 'ask-run' })],
  });
  return opened;
}
