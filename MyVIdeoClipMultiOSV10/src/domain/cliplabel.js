// The name a clip without its own name shows in the current language: its shape's or sticker's
// preset name (a "Star", a "Subscribe" sticker), or '' when there is none.
import { nameOf, SHAPES, STICKERS } from './presets.js';

export function presetLabel(clip, language) {
  const preset = clip.type === 'shape' ? SHAPES.find((s) => s.id === clip.shape?.kind)
    : clip.type === 'sticker' ? STICKERS.find((s) => s.id === clip.sticker?.kind) : null;
  return preset ? nameOf(preset, language) : '';
}
