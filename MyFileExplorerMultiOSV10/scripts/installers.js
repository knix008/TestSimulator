/** Whether a file name is one of the installers build.js leaves in the project root. */
export const isInstaller = (name) => /^MyFileExplorer_.*\.(exe|dmg|deb|AppImage)$/.test(name);
