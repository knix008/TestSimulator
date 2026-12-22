// The colour of every icon, as MyUMLMaker colours its toolbars: an icon draws in its own tone wherever it sits on a
// toolbar, a header, a tab or a menu (styles.css decides where; a pressed button keeps the button's own colour).
// Tones go by what the icon is about, and are mid-bright so they read on the dark and the light themes alike.
import { CURVE_TONES } from './curveicons.js';
import { NODE_TONES } from './nodeicons.js';
import { OBJECT_TONES } from './objecticons.js';
import { MESH_TONES } from './meshicons.js';
import { PAINT_TONES } from './painticons.js';
import { BONE_TONES } from './boneicons.js';
import { VIEW_TONES } from './viewicons.js';
import { GPENCIL_TONES } from './gpencilicons.js';

const BLUE = '#3b82f6';
const SKY = '#0ea5e9';
const TEAL = '#14b8a6';
const GREEN = '#22c55e';
const LIME = '#84cc16';
const YELLOW = '#eab308';
const AMBER = '#f59e0b';
const ORANGE = '#f97316';
const RED = '#ef4444';
const PINK = '#ec4899';
const PURPLE = '#a855f7';
const VIOLET = '#8b5cf6';
const SLATE = '#64748b';

const GROUPS = [
  ...VIEW_TONES, ...GPENCIL_TONES, ...PAINT_TONES, ...MESH_TONES, ...BONE_TONES, ...CURVE_TONES, ...NODE_TONES, ...OBJECT_TONES,
  // Editors
  [SKY, ['ed-view3d', 'ed-outliner', 'ed-properties', 'ed-uv', 'ed-image', 'ed-text', 'ed-console', 'ed-sheet', 'ed-coverage', 'ed-info', 'ed-assets', 'ed-clip', 'ed-sequencer']],
  [PURPLE, ['ed-timeline', 'ed-dopesheet', 'ed-graph', 'ed-nla', 'keyframe', 'history']],
  [TEAL, ['ed-node', 'mod-nodes', 'data', 'view-layer', 'collection', 'output', 'group', 'node-frame', 'collapse']],
  [TEAL, ['mod-normal', 'mod-transfer', 'mod-uv', 'mod-weight']],
  // Things in the scene
  [AMBER, ['prim-plane', 'prim-cube', 'prim-circle', 'prim-sphere', 'prim-ico', 'prim-cone', 'prim-grid', 'prim-cylinder', 'prim-monkey', 'mesh', 'object', 'curve', 'text', 'meta', 'lattice', 'empty', 'duplicate', 'copy', 'paste', 'rename', 'join', 'template']],
  [YELLOW, ['light', 'sun', 'moon', 'bulb']],
  [PINK, ['gpencil', 'material', 'texture', 'palette', 'world', 'scene', 'pencil', 'refresh', 'ramp-flip']],
  [VIOLET, ['ai', 'send', 'armature', 'bone', 'constraint', 'mod-armature', 'mod-lattice', 'mod-deform', 'mod-cast', 'mod-shrink', 'mod-wave', 'mod-smooth', 'mod-displace', 'mod-curve', 'mod-hook', 'mod-warp']],
  [BLUE, ['modifier', 'mod-remesh', 'mod-multires', 'mod-skin', 'mod-subsurf', 'mod-mirror', 'mod-array', 'mod-solidify', 'mod-bevel', 'mod-decimate', 'mod-boolean', 'mod-screw', 'mod-weld', 'mod-wire', 'mod-tri', 'mod-split', 'mod-build', 'mod-mask', 'mod-ocean', 'mod-explode']],
  [GREEN, ['physics', 'particles', 'field', 'run', 'play', 'tutorial', 'samples', 'check', 'add', 'new', 'import', 'sync']],
  [RED, ['render', 'camera-render', 'camera', 'delete', 'node-mute', 'ungroup', 'leave-frame', 'remove', 'close', 'power', 'stop', 'record']],
  // Tools
  [BLUE, ['tool', 'tool-select', 'tool-box', 'tool-lasso', 'tool-circle', 'mouse', 'tool-cursor', 'tool-move', 'tool-rotate', 'tool-scale', 'tool-transform', 'move4', 'hand', 'search', 'snap', 'proportional', 'grid']],
  [ORANGE, ['tool-extrude', 'tool-inset', 'tool-bevel', 'tool-loopcut', 'tool-knife', 'tool-spin', 'tool-brush', 'shade-smooth', 'shade-flat']],
  [TEAL, ['tool-annotate', 'tool-measure']],
  // Shading and overlays
  [SKY, ['wire', 'shaded', 'solid', 'rendered', 'xray', 'overlay', 'eye', 'eye-off']],
  // Files and the window
  [AMBER, ['open', 'folder', 'folder-clock', 'save', 'export', 'bookmark', 'guide', 'library', 'lock']],
  [LIME, ['undo', 'redo', 'first', 'last', 'prev', 'next', 'pause', 'up', 'down', 'left', 'right', 'restore']],
  [SKY, ['video', 'help', 'clock', 'home', 'drag']],
  [SLATE, ['settings', 'panel-left', 'panel-bottom', 'panel-right', 'minimize', 'maximize', 'maximize2', 'split-v', 'split-h', 'fullscreen', 'unlock']],
  // Strips
  [ORANGE, ['seq-ripple', 'seq-slip', 'seq-handles', 'cut', 'eyedropper','seq-speed', 'mod-curves', 'color', 'marker']],
  [BLUE, ['print', 'portrait', 'landscape', 'link', 'seq-swap', 'seq-freeze', 'mask', 'proxy', 'mod-huecorrect']],
  [GREEN, ['seq-gap-open', 'sound', 'mod-equalizer', 'scope']],
  [RED, ['seq-gap-close', 'seq-unlink']],
  [PURPLE, ['key', 'seq-fade', 'seq-range', 'mod-balance', 'strobe']],
  [YELLOW, ['mod-bright', 'mod-tonemap']],
  [SLATE, ['reset', 'seq-zebra', 'mod-white']],
  [PINK, ['image']],
];

export const ICON_TONES = Object.fromEntries(GROUPS.flatMap(([tone, names]) => names.map((name) => [name, tone])));

/** The tone of an icon; one not listed takes the accent colour. */
export const iconTone = (name) => ICON_TONES[name] ?? null;
