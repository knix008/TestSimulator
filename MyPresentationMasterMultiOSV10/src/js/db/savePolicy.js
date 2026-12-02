// Save = file (+ library) policy (DOM-free, unit-tested).
//
// Ctrl+S / Save always writes the file (Save As when there is no path yet). The same save also
// stores the deck in the library (DB) only when Settings › Database › "Also save to the database
// when saving to a file" (settings.saveAlsoToDb, default false) is on and a database is configured:
// a new library row the first time, then that row (store.dbRef) is updated. With the setting off,
// Save never writes the database — also not for a deck opened from the library; its library copy is
// then older than the file (status bar note) until "Save to Library" is used.

/** A database the library can use: the web always has IndexedDB; the desktop needs SQLite (a file,
 *  the default one when empty) or a server with a host and a database name. */
export function dbConfigured(cfg, isDesktop) {
  if (!isDesktop) return true;
  const c = cfg || {};
  const kind = c.kind || 'sqlite';
  if (kind === 'sqlite' || kind === 'sqlite3') return true;
  return !!(String(c.host || '').trim() && String(c.database || '').trim());
}

/** Co-authoring (presence, sync, AutoSave) uses the database, so it runs only under the same rule. */
export function coauthorEnabled({ alsoToDb = false, configured = false } = {}) {
  return !!(alsoToDb && configured);
}

/** 'update' (the bound row), 'create' (a new row), or 'none' (file only). */
export function dbSavePlan({ alsoToDb = false, configured = false, dbRef = null } = {}) {
  if (!alsoToDb || !configured) return 'none';
  return dbRef && dbRef.id ? 'update' : 'create';
}
