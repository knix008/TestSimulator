// The user's add-ins (Developer › Add-ins): files with macros whose functions every workbook's cells may call.
// They are the user's, not a workbook's: kept in the browser's storage, given to the macro core with each
// workbook (vba.load, vba.functions).
const KEY = 'myomnidocs.sheet.addins';

/** [{ name, data (base64), on, functions: [name] }] */
export function addinList() {
  try { const list = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? '[]'); return Array.isArray(list) ? list : []; } catch { return []; }
}

export function saveAddins(list) {
  globalThis.localStorage?.setItem(KEY, JSON.stringify(list.map(({ name, data, on, functions }) => ({ name, data, on: Boolean(on), functions: functions ?? [] }))));
}

/** The add-ins that are on, as the macro core takes them. */
export const addinPayload = () => addinList().filter((a) => a.on).map(({ name, data }) => ({ name, data }));

/** Changes when the add-ins that are on change. */
export const addinKey = () => addinPayload().map((a) => `${a.name}:${a.data.length}:${a.data.slice(-40)}`).join('|');
