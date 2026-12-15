// The host of the page: the desktop app (Tauri commands of src-tauri/src/lib.rs) or a browser tab
// (the meeting server serves this page with --web-root; no desktop extras there).
import { invoke } from './tauriapi.js';

/** The installed program (on a computer or a phone), not a browser tab. */
export const isDesktop = () => Boolean(globalThis.__TAURI_INTERNALS__);
/** The installed program on a phone or a tablet: one screen, no window of its own to move or size. */
export const isMobile = () => isDesktop() && Boolean(globalThis.__MYMEET_MOBILE__);

/** A desktop command; null in the browser. */
export async function host(command, args = {}) {
  if (!isDesktop()) return null;
  return invoke(command, args);
}

/** A desktop command that takes bytes as its body (no JSON on the way), with a few headers. */
export async function hostBytes(command, bytes, headers = {}) {
  if (!isDesktop()) return null;
  const body = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return invoke(command, body, { headers });
}
