// Persistence: two JSON files in the config folder.
//   session.json   the UI settings (theme, language, panels, window, check interval, tools, token …)
//   registry.json  the sources (repositories), the apps found in them with their per-app settings,
//                  and what MyLauncher installed (version, commit, folder tree SHA, installer record)
'use strict';

const fs = require('fs');
const path = require('path');
const { defaultConfigDir, readJson, writeJsonAtomic } = require('./util');

const SESSION_VERSION = 1;

const DEFAULTS = {
  sessionVersion: SESSION_VERSION,
  language: 'ko',
  theme: 'midnight',
  customThemes: [],
  themeBg: '#12161c',
  windowBounds: null,
  // view
  view: 'catalog',            // catalog · installed · updates · jobs (left panel)
  layout: 'grid',             // grid · list: the choice of older versions, until a view has its own in viewLayouts
  viewLayouts: {},            // how each view is shown: { catalog: 'icons' | 'tiles' | 'list' | 'details', installed: …, … }
  viewSizes: {},              // the icon size of each view and way: { catalog: { tiles: 44 }, … }
  sort: 'name',               // name · updated · kind
  kindFilter: 'all',
  showUnsupported: false,
  showHidden: false,
  sourceFilter: '',           // '' = every source
  toolbarVisible: true,
  statusBarVisible: true,
  sidebarVisible: true,
  sidebarCollapsed: false,
  sidebarWidth: 230,
  propsVisible: true,
  propsCollapsed: false,
  propsWidth: 360,
  bottomVisible: true,
  bottomCollapsed: false,
  bottomHeight: 210,
  selected: '',
  // start screen (as MyEditor)
  showStartOnLaunch: true,
  askGuide: true,             // the start screen asks once per run whether to open the user's guide
  startLayout: null,          // the start cards (src/lib/startlayout.js): null = the default arrangement
  startScreen: { scene: 'repo', transparency: 80, motion: 100, cameraSpeed: 100, objectSpeed: 100, skySpeed: 100, random: false, auto: false, every: 60, order: 'random' },
  // updates
  checkOnStart: true,
  checkInterval: 60,          // minutes between update checks (0 = never)
  defaultAutoUpdate: 'notify',// new apps: off · notify · auto
  defaultRemoveUserData: false,
  silentUpdates: false,       // automatic updates run the installer quietly where it allows it
  notifyNewApps: true,
  // build environment
  autoInstallTools: true,
  preferManagedTools: true,
  githubToken: '',
  workDir: '',                // '' = <config>/work
  installRoot: '',            // '' = the OS default apps folder for portable programs
  keepSources: true,          // keep the checkout after a build (faster next builds)
};

const REGISTRY_DEFAULTS = { version: 1, sources: [], apps: {} };

function createStore(configDir) {
  const dir = configDir || defaultConfigDir();
  const sessionFile = path.join(dir, 'session.json');
  const registryFile = path.join(dir, 'registry.json');
  fs.mkdirSync(dir, { recursive: true });
  let session = null;
  let registry = null;
  let saveTimer = null;

  function loadSession() {
    if (session) return session;
    const saved = readJson(sessionFile, {}) || {};
    session = { ...structuredClone(DEFAULTS), ...(typeof saved === 'object' ? saved : {}) };
    session.sessionVersion = SESSION_VERSION;
    return session;
  }

  function loadRegistry() {
    if (registry) return registry;
    const saved = readJson(registryFile, null);
    // A deep copy of the defaults: a shallow one would share the sources array between stores.
    registry = { ...structuredClone(REGISTRY_DEFAULTS), ...(saved && typeof saved === 'object' ? saved : {}) };
    if (!Array.isArray(registry.sources)) registry.sources = [];
    if (!registry.apps || typeof registry.apps !== 'object') registry.apps = {};
    return registry;
  }

  function writeRegistry() { writeJsonAtomic(registryFile, loadRegistry()); }

  return {
    dir,
    sessionFile,
    registryFile,
    defaults: DEFAULTS,
    settings: () => ({ ...loadSession() }),
    saveSettings(patch) {
      loadSession();
      Object.assign(session, patch || {});
      writeJsonAtomic(sessionFile, session);
      return { ...session };
    },
    registry: loadRegistry,
    /** Writes the registry now. */
    commit() { clearTimeout(saveTimer); saveTimer = null; writeRegistry(); },
    /** Writes the registry soon (many changes in a row become one write). */
    touch() { if (!saveTimer) saveTimer = setTimeout(() => { saveTimer = null; writeRegistry(); }, 400); },
    flush() { if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; writeRegistry(); } },
  };
}

module.exports = { createStore, DEFAULTS, SESSION_VERSION };
