// What the installer leaves for the first start of the program (window_state.rs hands it to the page).

/** What the user made or signed in to, and the language: a new installation keeps these. Everything else is a preference. */
const KEPT = ['language', 'keymap', 'keyItems', 'keymaps', 'addons', 'themes', 'studioLights', 'clipPresets', 'physicsPresets', 'nodeColors', 'pythonPackages', 'tutorialDone'];

/**
 * The shell hands a thing over in one run only, but again at every reload of the page in that run: `session`
 * (sessionStorage) remembers that it was taken, so that what the user changes later stays.
 */
function firstTime(session, key) {
  try {
    if (session?.getItem(key)) return false;
    session?.setItem(key, '1');
  } catch { /* no session storage: taken anyway */ }
  return true;
}

/** Installed again with the user data kept: the preferences go back to `defaults`, as the installer said. */
export function applyInstallReset(settings, token, defaults, session) {
  if (!token || !firstTime(session, 'my3d.installReset')) return false;
  const { ai } = settings;
  const kept = Object.fromEntries(KEPT.filter((key) => key in settings).map((key) => [key, settings[key]]));
  for (const key of Object.keys(settings)) delete settings[key];
  Object.assign(settings, defaults, kept);
  // The connection stays; how the assistant works is a preference.
  if (ai && typeof ai === 'object') settings.ai = { provider: ai.provider, providers: ai.providers };
  return true;
}

/** The program opens in the language chosen in the installer, also when earlier settings are kept. */
export function applyInstallLanguage(settings, language, session) {
  if ((language !== 'ko' && language !== 'en') || !firstTime(session, 'my3d.installLanguage')) return false;
  settings.language = language;
  return true;
}
