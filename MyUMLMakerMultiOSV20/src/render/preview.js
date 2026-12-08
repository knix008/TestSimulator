// Small pictures of one node as the diagram draws it. Many toolbox tools and element
// types share an icon (every flowchart shape, gateway, wireframe widget or cloud
// service has its family's icon), so a menu that lists several of them shows these
// pictures instead: no two rows of a menu look the same.
import * as M from '../domain/model.js';
import * as E from '../domain/edit.js';
import { TOOLBOX } from '../domain/toolbox.js';
import { renderDiagramSvg } from './notation.js';

const SIZE = 20;
const cache = new Map();

/** The picture of what `tool` draws on a `diagramType` diagram, as an SVG string (null when it draws nothing). */
export function toolPreview(diagramType, tool, { language = 'en', dark = false } = {}) {
  const key = `${diagramType}|${tool.id}|${language}|${dark}`;
  if (cache.has(key)) return cache.get(key);
  let svg = null;
  try {
    const project = M.createProject({ name: 'Preview', language, diagram: null });
    const diagram = M.addDiagram(project, project.ownedElements[0]._id, diagramType, { language });
    const made = E.createNode(project, diagram, tool, { x: 0, y: 0, w: 0, h: 0 }, { language, boxes: new Map() });
    if (made?.view) {
      // The shape only: a default name would be an unreadable smudge at this size.
      if (made.element && typeof made.element.name === 'string') made.element.name = '';
      const out = renderDiagramSvg(project, diagram, { language, padding: 2, background: 'none', theme: dark ? 'dark' : 'classic', showShadow: false });
      svg = out.svg
        .replace(/^<svg([^>]*?) width="[^"]*" height="[^"]*"/, `<svg$1 class="shape-preview" width="${SIZE}" height="${SIZE}" aria-hidden="true"`)
        // Ids of this throw-away project would only clash with the next picture's.
        .replace(/\s(?:id|data-[\w-]+)="[^"]*"/g, '');
    }
  } catch {
    svg = null;
  }
  cache.set(key, svg);
  return svg;
}

/** The picture of an element type: drawn with the first node tool of any diagram that makes it. */
export function typePreview(type, options = {}) {
  for (const [diagramType, groups] of Object.entries(TOOLBOX)) {
    for (const [, , , tools] of groups) {
      const tool = tools.find((t) => t.kind === 'node' && t.type === type);
      if (tool) return toolPreview(diagramType, tool, options);
    }
  }
  return null;
}

/**
 * Gives every item whose icon another item of the same list shows too a picture of its own
 * (`pictureOf(item)` → SVG or null) in `preview`; the menu then draws that picture in place of the icon.
 */
export function previewRepeated(items, pictureOf) {
  const count = new Map();
  for (const item of items) if (item.icon && !item.separator) count.set(item.icon, (count.get(item.icon) ?? 0) + 1);
  for (const item of items) {
    if (!item.separator && count.get(item.icon) > 1) {
      const picture = pictureOf(item);
      if (picture) item.preview = picture;
    }
  }
  return items;
}
