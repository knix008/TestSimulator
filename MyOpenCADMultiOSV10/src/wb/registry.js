// Workbenches and commands. A workbench is a set of toolbars and menus over commands; a command is something
// the user runs (from a toolbar, a menu, the command search or a script): it gets the app's API.
//
// defineCommand(id, { icon, ko, en, tipKo, tipEn, run(app, context), enabled(app), checked(app), key })
// defineWorkbench(id, { icon, ko, en, order, toolbars: [{ id, ko, en, items: [commandId | '-' | { flyout: [ids] }] }],
//                       menus: [{ id, ko, en, items: [commandId | '-' | { sub: { ko, en, icon, items } }] }] })
import { typeOf } from '../core/types.js';

export const COMMANDS = new Map();
export const WORKBENCHES = new Map();

export function defineCommand(id, def) {
  COMMANDS.set(id, { id, ...def });
  return COMMANDS.get(id);
}

export function defineWorkbench(id, def) {
  WORKBENCHES.set(id, { id, order: 100, toolbars: [], menus: [], ...def });
  return WORKBENCHES.get(id);
}

export const command = (id) => COMMANDS.get(id) ?? null;
export const workbench = (id) => WORKBENCHES.get(id) ?? null;
export const workbenchList = () => [...WORKBENCHES.values()].sort((a, b) => a.order - b.order);

export const commandLabel = (cmd, language = 'ko') => (language === 'ko' ? cmd?.ko : cmd?.en) ?? cmd?.en ?? cmd?.id ?? '';
export const commandTipText = (cmd, language = 'ko') => (language === 'ko' ? cmd?.tipKo : cmd?.tipEn) ?? '';

/**
 * A command that adds an object of a type (named and drawn like the type). Options: props (values or a function
 * of app), select ('task': the new object's task panel opens), needs (a function of app → true when it can run),
 * from (a function of app → props taken from the selection), hide (the inputs to hide).
 */
export function createCommand(id, type, options = {}) {
  const def = typeOf(type);
  return defineCommand(id, {
    icon: options.icon ?? def?.icon ?? 'cube',
    ko: options.ko ?? def?.ko ?? type,
    en: options.en ?? def?.en ?? type,
    tipKo: options.tipKo ?? def?.tipKo,
    tipEn: options.tipEn ?? def?.tipEn,
    key: options.key,
    enabled: options.needs ? (app) => app.hasDoc() && options.needs(app) : (app) => app.hasDoc(),
    run: async (app) => {
      const props = { ...(typeof options.props === 'function' ? options.props(app) : options.props ?? {}), ...(options.from?.(app) ?? {}) };
      if (props === null || options.from?.(app) === null) return null;
      return app.create(type, { props, task: options.task ?? true, hide: options.hide?.(props, app) ?? [], body: options.body ?? false, label: options.label?.(app) });
    },
  });
}
