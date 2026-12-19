// What 기본값으로 (settings window) puts back: the values of core/store.js DEFAULTS for everything that window
// edits (test/core.test.mjs compares them). Left as they are: the language, the GitHub token, the user's own
// themes, the repositories and the installed tools.
export const SETTINGS_DEFAULTS = {
  theme: 'midnight',
  workDir: '', installRoot: '', keepSources: true,
  showStartOnLaunch: true, askGuide: true,
  startScreen: { scene: 'repo', transparency: 80, motion: 100, cameraSpeed: 100, objectSpeed: 100, skySpeed: 100, random: false, auto: false, every: 60, order: 'random' },
  checkOnStart: true, checkInterval: 60, defaultAutoUpdate: 'notify', defaultRemoveUserData: false, silentUpdates: false, notifyNewApps: true,
  autoInstallTools: true, preferManagedTools: true,
};

// Shown in every window while the settings window is still open; the rest takes effect with 확인.
export const PREVIEW_KEYS = ['theme', 'customThemes', 'language', 'startScreen'];
