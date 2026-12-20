// What a right click on a property offers besides keys and drivers: its first value, its path, the same on what is selected, and picking from the screen.
import { getPath } from '../core/anim.js';
import { sameOnSelected, startValue } from '../core/propops.js';
import { getObject } from '../core/doc.js';
import { getOp } from '../core/ops.js';
import { t } from './i18n.js';

/** Rows for propertyMenu; `row(id, props, label)` makes one. */
export function propertyRows(app, at, row, list) {
  const { doc } = app;
  const { target, path } = at;
  const value = getPath(target, path);
  const { known, value: first } = startValue(doc, target, path);
  const own = path.startsWith('customProps.');
  const others = sameOnSelected(doc, target, path).length;
  const driven = (target.drivers ?? []).some((d) => d.path === path);
  const drop = app.fieldDropper?.(app.pointer?.el);
  const named = typeof value === 'string' && (getObject(doc, value) || doc.texts.some((x) => x.id === value || x.name === value) || /bone/i.test(path));
  return [
    ...(known && JSON.stringify(first) !== JSON.stringify(value) || list ? [row('ui.reset_default_button', { all: list }, list ? t('Reset All to Default', '모두 기본값으로') : null), ...(list ? [row('ui.reset_default_button', { all: false }, t('Reset This to Default', '이 값만 기본값으로'))] : [])] : []),
    ...(own ? [row('ui.assign_default_button')] : []),
    ...(typeof value === 'string' && value && !named ? [row('ui.button_string_clear')] : []),
    ...(others ? [row('ui.copy_to_selected_button', { all: list }), ...(driven ? [row('ui.copy_driver_to_selected_button', { all: list })] : [])] : []),
    null,
    row('ui.copy_data_path_button'), row('ui.copy_data_path_button', { full_path: true }, t('Copy Full Data Path', '전체 데이터 경로 복사')),
    ...(doc.objects.includes(target) || doc.objects.some((o) => o.data === target) ? [row('ui.copy_as_driver_button')] : []),
    ...(typeof value === 'number' ? [row('ui.eyedropper_driver')] : []),
    ...(drop && getOp(drop) ? [row(drop)] : []),
    ...(named ? [row('ui.jump_to_target_button')] : []),
  ];
}
/** Keys over a property besides those for keyframes and drivers: [operator, settings]. */
export const PROPERTY_KEYS = { Backspace: ['ui.reset_default_button', { all: true }], 'C-Backspace': ['ui.reset_default_button', { all: false }], 'C-S-c': ['ui.copy_data_path_button'], 'C-A-S-c': ['ui.copy_data_path_button', { full_path: true }] };
