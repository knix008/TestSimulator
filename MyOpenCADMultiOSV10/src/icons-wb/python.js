// Icons of Python scripting: the console, stopping a script, the macro list, macro toolbar buttons, add-on
// scripts, and the default pictures of commands and workbenches that add-on scripts make.
export default {
  // A console window with the interactive prompt (>>>) and a cursor line.
  pyConsole: '<rect x="2.5" y="4" width="19" height="16" rx="2.5"/><path d="M5.5 9.5l2 1.8-2 1.8M9 9.5l2 1.8-2 1.8M12.5 9.5l2 1.8-2 1.8"/><path d="M6 16.5h7"/>',
  // A stop square in a ring with a tail: a running script halted.
  pyStop: '<circle cx="12" cy="12" r="8.5"/><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M19 4.5l2-2"/>',
  // A stack of script pages (the macro list).
  pyMacros: '<path d="M7 3h8l4 4v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M15 3v4h4"/><path d="M9 11l1.5 1.5L9 14M12 14h4"/><path d="M3 7v13a1 1 0 0 0 1 1h10"/>',
  // A toolbar strip with a new button being added.
  pyToolbarButton: '<rect x="2" y="5" width="20" height="8" rx="2"/><rect x="4.5" y="7" width="4" height="4" rx="1"/><rect x="10" y="7" width="4" height="4" rx="1"/><path d="M18 15v6M15 18h6"/>',
  // A puzzle piece: scripts that add to the program.
  pyAddons: '<path d="M4 8h4a2 2 0 1 1 4 0h4v4a2 2 0 1 1 0 4v4H4v-4a2 2 0 1 0 0-4z"/><path d="M18 3v4M16 5h4"/>',
  // A command made by a script: a play triangle over a code bracket.
  pyCommand: '<path d="M7 7l-4 5 4 5M17 7l4 5-4 5"/><path d="M10 9l5 3-5 3z"/>',
  // A workbench made by a script: a toolbox with a bracket on it.
  pyWorkbench: '<rect x="3" y="8" width="18" height="12" rx="2"/><path d="M9 8V5h6v3"/><path d="M10 12l-2 2 2 2M14 12l2 2-2 2"/>',
  // A macro on a toolbar button: a page with a play mark.
  macroUser: '<rect x="3.5" y="3.5" width="17" height="17" rx="4"/><path d="M10 8.5l5.5 3.5-5.5 3.5z"/><path d="M7 7h.01"/>',
  // A group of objects (folder with objects in it).
  appGroup: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><rect x="7" y="11" width="4" height="4" rx="0.8"/><circle cx="15.5" cy="13" r="2"/>',
};
