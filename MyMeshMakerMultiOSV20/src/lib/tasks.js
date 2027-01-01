// The engine's tasks beside picture → 3D: text, video and photos to 3D,
// pictures from words, and the tools that work on a finished model
// (engine/mymeshmaker/tasks). Files are uploaded first, then the task names
// them; the job is followed like a conversion.
import { followJob } from './engine.js';

export const CREATE_MODES = ['image', 'text', 'video', 'photos'];
export const VIDEO_EXTENSIONS = ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi'];
export const MIN_PHOTOS = 3;
export const MAX_PHOTOS = 60;

export const isVideoFile = (name) => VIDEO_EXTENSIONS.includes(String(name).split('.').pop().toLowerCase());

export const VIDEO_TYPES = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska', avi: 'video/x-msvideo' };
export const videoType = (name) => VIDEO_TYPES[String(name).split('.').pop().toLowerCase()] || 'video/mp4';

export const DEFAULT_MAKE = {
  mode: 'image',
  prompt: '', style: 'none', pose: 'none', count: 1, aspect: '1:1',
  frames: 24, turntable: 'auto', detail: 256, start: 0, end: 0,
  tool: 'retexture',
};

// The tools of the right panel. `needs` is what each takes: a model, a
// picture, or either. Options are drawn from this table (components/ToolsTab).
const num = (key, def, min, max, step, extra = {}) => ({ key, type: 'number', default: def, min, max, step, ...extra });
const pick = (key, choices, extra = {}) => ({ key, type: 'select', default: choices[0], choices, ...extra });
const flag = (key, def, extra = {}) => ({ key, type: 'bool', default: def, ...extra });
const TEXTURE = pick('textureSize', [2048, 1024, 4096], { plain: 'px' });

export const TOOLS = [
  { id: 'retexture', group: 'look', needs: 'model', options: [{ key: 'prompt', type: 'text', default: '' }, { key: 'look', type: 'image', default: null }, { key: 'style', type: 'style', default: 'none' }, TEXTURE] },
  { id: 'colors', group: 'look', needs: 'model', options: [num('colors', 4, 1, 16, 1), num('faces', 60000, 1000, 300000, 1000)] },
  { id: 'remesh', group: 'mesh', needs: 'model', presets: [3000, 10000, 30000, 100000], options: [num('faces', 30000, 100, 300000, 100), pick('topology', ['triangle', 'quad']), TEXTURE] },
  { id: 'unwrap', group: 'mesh', needs: 'model', options: [TEXTURE] },
  { id: 'resize', group: 'mesh', needs: 'model', options: [num('size', 1, 0.001, 10000, 0.1), pick('axis', ['height', 'longest']), pick('origin', ['bottom', 'center', 'keep'])] },
  { id: 'rig', group: 'motion', needs: 'model', options: [pick('skeleton', ['biped', 'quadruped']), num('speed', 1, 0.25, 3, 0.05)] },
  { id: 'print-check', group: 'print', needs: 'model', report: true, options: [num('heightMm', 100, 1, 1000, 5, { unit: 'mm' }), pick('process', ['fdm', 'sla', 'color'])] },
  { id: 'print-repair', group: 'print', needs: 'model', options: [num('resolution', 200, 64, 320, 8), TEXTURE] },
  { id: 'split', group: 'print', needs: 'model', options: [pick('mode', ['blocks', 'loose', 'colors']), num('parts', 2, 1, 10, 1), flag('connectors', true), num('spread', 0.15, 0, 1, 0.05)] },
  { id: 'base', group: 'print', needs: 'model', options: [pick('style', ['round', 'square', 'hex', 'oval', 'stepped', 'bevelled'], { label: 'baseStyle' }), num('height', 0.06, 0.01, 0.5, 0.01, { label: 'baseHeight' }), num('margin', 0.12, 0, 1, 0.01)] },
  { id: 'relief', group: 'print', needs: 'image', options: [pick('product', ['plate', 'keychain', 'magnet', 'lamp']), num('widthMm', 100, 20, 250, 5, { unit: 'mm' }), num('depthMm', 3, 0.2, 60, 0.2, { unit: 'mm' }), num('baseMm', 2, 0.4, 20, 0.2, { unit: 'mm' }), flag('invert', false), flag('engrave', false)] },
];
export const TOOL_GROUPS = ['look', 'mesh', 'motion', 'print'];
export const toolById = (id) => TOOLS.find((x) => x.id === id) || TOOLS[0];

export function toolValues(tool, saved = {}) {
  return Object.fromEntries(tool.options.map((o) => [o.key, saved?.[o.key] ?? o.default]));
}

// What the relief tool starts from for each product.
export const RELIEF_SIZES = {
  plate: { widthMm: 100, depthMm: 3, baseMm: 2, invert: false },
  keychain: { widthMm: 50, depthMm: 1.6, baseMm: 2, invert: false },
  magnet: { widthMm: 50, depthMm: 2, baseMm: 2, invert: false },
  lamp: { widthMm: 120, depthMm: 2.4, baseMm: 0.8, invert: true },
};

export async function runTask(client, { kind, files = [], options = {}, name = '', model = '', onProgress, signal }) {
  const inputs = [];
  for (const f of files) {
    onProgress?.({ state: 'running', stage: 'upload', progress: 0 });
    inputs.push(await client.upload(f.name, f.data, signal));
  }
  const id = await client.task({ kind, inputs, options, name, model });
  return followJob(client, id, { onProgress, signal });
}
