// The program was called MyWorkForce before it became MyWorkspace. What it kept in the browser's storage
// under "myworkforce-…" (settings, sign-in, the data service address, the saved workspace, print setup …)
// is moved to "myworkspace-…" once, before anything reads it. Each window's entry module imports this first.

export const LEGACY_PREFIX = 'myworkforce-';
export const PREFIX = 'myworkspace-';

/** Moves the old keys of `storage` to the new names; a key the new name already has keeps its value. */
export function migrateLegacyKeys(storage = globalThis.localStorage) {
  if (!storage) return 0;
  let moved = 0;
  try {
    const keys = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key && key.startsWith(LEGACY_PREFIX)) keys.push(key);
    }
    for (const key of keys) {
      const next = PREFIX + key.slice(LEGACY_PREFIX.length);
      if (storage.getItem(next) == null) {
        storage.setItem(next, storage.getItem(key));
        moved += 1;
      }
      storage.removeItem(key);
    }
  } catch { /* private mode or a full storage: the program starts with its defaults */ }
  return moved;
}

migrateLegacyKeys();
