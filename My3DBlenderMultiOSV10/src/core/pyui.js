// Panels and menus of add-ons. A panel's draw(context) writes into a layout; what it wrote is a tree of plain records the
// interface turns into its own controls:
//
//   { k: 'label', text, alert } · { k: 'separator' } · { k: 'op', id, text, props } · { k: 'prop', text, value, spec, set(v) }
//   { k: 'row'|'column'|'box', title, items } · { k: 'menu', id, text }

const words = (name) => String(name).replace(/_/g, ' ').replace(/\b[a-z]/g, (c) => c.toUpperCase());

/** What control a value wants when nothing describes it. */
export function guessSpec(name, value) {
  if (typeof value === 'boolean') return { type: 'bool' };
  if (typeof value === 'number') return { type: 'number', step: 0.1 };
  if (Array.isArray(value) && value.every((x) => typeof x === 'number')) return { type: /colou?r/i.test(name) && value.length >= 3 ? 'color' : value.length === 3 ? 'vec3' : 'text' };
  return { type: 'string' };
}

/**
 * A layout. `io` reads and writes what a property points at: get(data, name), set(data, name, value), spec(data, name) or null,
 * and native(name, fn(args, kwargs)) wraps a function for the language that calls it.
 */
export function createLayout(io, items = []) {
  const M = (name, order, fn) => io.native(name, (args, kwargs) => {
    const v = {};
    args.forEach((a, i) => { v[order[i]] = a; });
    if (kwargs) for (const [k, a] of kwargs) v[k] = a;
    return fn(v) ?? null;
  });
  const nested = (k) => ({ heading = '', align }) => { void align; const inner = []; const entry = { k, title: String(heading ?? ''), items: inner }; items.push(entry); const l = createLayout(io, inner); entry.layout = l; return l; };
  const layout = {
    // Settings a script may write: `enabled` and `alert` are obeyed, the rest only place things and are kept.
    enabled: true, active: true, alert: false, alignment: 'EXPAND', scale_x: 1, scale_y: 1, use_property_split: false, use_property_decorate: false, operator_context: 'EXEC_DEFAULT', emboss: 'NORMAL',
    label: M('label', [], ({ text = '', icon = 'NONE' }) => { void icon; items.push({ k: 'label', text: String(text), alert: layout.alert }); }),
    separator: M('separator', [], () => { items.push({ k: 'separator' }); }),
    operator: M('operator', ['operator'], ({ operator, text }) => {
      const props = {};
      items.push({ k: 'op', id: String(operator), text: text === undefined ? null : String(text), props });
      return props;
    }),
    prop: M('prop', ['data', 'property'], ({ data, property, text, slider, toggle, expand, icon }) => {
      void toggle; void expand; void icon;
      const value = io.get(data, property);
      const spec = { ...(io.spec(data, property) ?? guessSpec(property, value)) };
      if (slider) spec.slider = true;
      items.push({ k: 'prop', name: String(property), text: text === undefined ? spec.name ?? words(property) : String(text), value, spec, set: (v) => io.set(data, property, v) });
    }),
    menu: M('menu', ['menu'], ({ menu, text }) => { items.push({ k: 'menu', id: String(menu), text: text === undefined ? null : String(text) }); }),
    row: M('row', [], nested('row')), column: M('column', [], nested('column')), box: M('box', [], nested('box')),
    split: M('split', [], nested('row')), grid_flow: M('grid_flow', [], nested('column')), column_flow: M('column_flow', [], nested('column')),
  };
  return layout;
}

/** The records as they stand after drawing, with what was switched off marked. */
export const settle = (items) => items.map((i) => (i.items ? { k: i.k, title: i.title, disabled: i.layout.enabled === false, items: settle(i.items) } : i));
