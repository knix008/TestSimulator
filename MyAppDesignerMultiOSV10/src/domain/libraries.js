// Team libraries kept on this computer: a published file's components, styles and variables, stored in
// localStorage so every other file can enable them (Assets › Libraries). Each entry is what
// design/components.js publishLibrary() returns, plus when it was published.
export const LIBRARIES_KEY = 'myappdesigner.libraries.v1';

export function loadLibraries(storage) {
  try {
    const list = JSON.parse(storage?.getItem(LIBRARIES_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((lib) => lib && typeof lib.id === 'string' && typeof lib.name === 'string') : [];
  } catch {
    return [];
  }
}

export function storeLibraries(storage, list) {
  try {
    storage?.setItem(LIBRARIES_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

/** Adds or replaces (same id) a published library; the newest first. */
export function rememberLibrary(list, library) {
  return [{ ...library, published: library.published ?? new Date().toISOString() }, ...list.filter((lib) => lib.id !== library.id)];
}

export const forgetLibrary = (list, id) => list.filter((lib) => lib.id !== id);
