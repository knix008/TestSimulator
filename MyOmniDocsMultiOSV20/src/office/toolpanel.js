// The left panel's Tools tab of the presentation and the spreadsheet: everything that puts something on a
// slide or a sheet — text boxes, lines and connectors, every shape, ink, pictures, charts, tables, media,
// links — a click away. Groups fold on their header; a search box filters them.
// A shape or connector button picks the drawing tool (drag on the slide or sheet to draw; hold Ctrl to
// draw several); the others run their command. The tool being drawn with stays lit until it is used or
// dropped (the drawing layer, a presentation editor, sends 'slide-tool-change').
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';
import { SHAPE_TONES } from '../editor/shapes.js';
import { LIBRARY_GROUPS, CLIPART_GROUPS, clipartSvg, clipartUrl } from '../editor/clipart.js';

const lang = () => (getLanguage() === 'ko' ? 'ko' : 'en');

// Connectors: [kind, preset geometry, icon] × ends [id, arrow] (as the Connector command offers them).
const CONNECTORS = [['straight', '', 'slLine'], ['elbow', 'bentConnector3', 'drElbow'], ['curved', 'curvedConnector3', 'drCurved']];
const ENDS = [['none', ''], ['end', 'end'], ['start', 'start'], ['both', 'both']];
const CONNECTOR_TONES = { straight: 'blue', elbow: 'teal', curved: 'purple' };

/** A connector of that kind with its arrow heads, in its colour (each of the nine buttons its own picture). */
function connectorPicture(kind, ends) {
  const d = kind === 'elbow' ? 'M4 18H12V6H20' : kind === 'curved' ? 'M4 18C13 18 11 6 20 6' : 'M4 18L20 6';
  const head = (x, y, a) => { const w = (b) => `${(x - 5.5 * Math.cos(b)).toFixed(1)} ${(y - 5.5 * Math.sin(b)).toFixed(1)}`; return `<path d="M${w(a - 0.5)}L${x} ${y}L${w(a + 0.5)}"/>`; };
  const at = kind === 'straight' ? [Math.atan2(-12, 16), Math.atan2(12, -16)] : [0, Math.PI];
  const heads = (ends === 'end' || ends === 'both' ? head(20, 6, at[0]) : '') + (ends === 'start' || ends === 'both' ? head(4, 18, at[1]) : '');
  return `<svg class="icon tool-pic" viewBox="0 0 24 24" style="color:var(--tone-${CONNECTOR_TONES[kind]})" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/>${heads}</svg>`;
}
const SHAPE_GROUPS = ['lines', 'rects', 'basic', 'arrows', 'math', 'flowchart', 'stars', 'callouts', 'action', 'other'];

const matches = (query, ...texts) => !query || texts.some((text) => String(text ?? '').toLowerCase().includes(query));

/** The key a drawing tool is known by on the buttons (so the lit one follows the tool). */
export function toolKey(tool, textCommand = '') {
  if (!tool) return '';
  if (tool.type === 'shape') return `shape:${tool.shape}`;
  if (tool.type === 'text') return `cmd:${textCommand}`;
  if (tool.type === 'line') {
    const kind = CONNECTORS.find(([, shape]) => shape === (tool.shape ?? ''))?.[0] ?? 'straight';
    const ends = ENDS.find(([, arrow]) => arrow === (tool.arrow ?? ''))?.[0] ?? 'none';
    return `connector:${kind}:${ends}`;
  }
  return '';
}

/**
 * A Tools tab.
 * @param app the app's office interface (renderPanels, run)
 * @param o.layer       () => the drawing editor (a presentation editor: tool, setTool) or null
 * @param o.command     (id) => the command, or undefined when the editor has none of that id
 * @param o.panelState  the editor's panel state (toolQuery is kept there)
 * @param o.groups      [[group key, command ids]] in order; ids the editor lacks are left out
 * @param o.drawAfter   the group after which the connectors and shapes show
 * @param o.connector   the Connector command's id
 * @param o.textTool    the command whose tool is "draw a text box"
 * @param o.ensureShapes, o.shapeList  the preset shapes (loaded once from the core)
 * @param o.store       where the folded groups are kept (a localStorage key)
 */
export function toolPanel(app, o) {
  const folded = (() => { try { return new Set(JSON.parse(globalThis.localStorage?.getItem(o.store) ?? '[]')); } catch { return new Set(); } })();
  const saveFolded = () => { try { globalThis.localStorage?.setItem(o.store, JSON.stringify([...folded])); } catch { /* no storage */ } };
  const query = () => String(o.panelState.toolQuery ?? '').trim().toLowerCase();
  const lit = () => toolKey(o.layer()?.tool, o.textTool);

  function group(id, name, count, body, q) {
    const open = Boolean(q) || !folded.has(id);
    return `<section class="insert-section ${open ? 'open' : 'folded'}"><button type="button" class="insert-group" data-act="toolFold:${escapeHtml(id)}" aria-expanded="${open}">${icon(open ? 'chevronDown' : 'chevronRight', 'icon tiny')}<span>${escapeHtml(name)}</span><small>${count}</small></button>${open ? body : ''}</section>`;
  }

  function commandGroup(id, ids, q) {
    const name = t(`tools.group.${id}`);
    const list = ids.filter((cmd) => o.command(cmd)).filter((cmd) => matches(q, cmd, name, t(o.command(cmd).label)));
    if (!list.length) return '';
    const on = lit();
    return group(id, name, list.length, `<div class="insert-tools">${list.map((cmd) => {
      const c = o.command(cmd);
      const label = t(c.label);
      const off = c.enabled && !c.enabled();
      return `<button type="button" class="insert-tool ${on === `cmd:${cmd}` ? 'on' : ''}" data-act="toolRun:${cmd}" data-tool-key="cmd:${cmd}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" ${off ? 'disabled' : ''}>${icon(c.icon)}</button>`;
    }).join('')}</div>`, q);
  }

  function connectorGroup(q) {
    if (!o.command(o.connector)) return '';
    const name = t('tools.group.connectors');
    const on = lit();
    const list = CONNECTORS.flatMap(([kind, , glyph]) => ENDS.map(([ends]) => ({ kind, ends, glyph: ends === 'none' ? glyph : ends === 'end' ? 'slArrow' : ends === 'start' ? 'arrowStart' : 'drArrowBoth', label: `${t(`draw.connector.${kind}`)} – ${t(`draw.ends.${ends}`)}` })))
      .filter((c) => matches(q, name, c.label, c.kind));
    if (!list.length) return '';
    return group('connectors', name, list.length, `<div class="insert-tools">${list.map((c) => `<button type="button" class="insert-tool ${on === `connector:${c.kind}:${c.ends}` ? 'on' : ''}" data-act="toolConnector:${c.kind}:${c.ends}" data-tool-key="connector:${c.kind}:${c.ends}" title="${escapeHtml(c.label)}" aria-label="${escapeHtml(c.label)}">${connectorPicture(c.kind, c.ends)}</button>`).join('')}</div>`, q);
  }

  function shapeGroups(q) {
    const shapes = o.shapeList();
    if (!shapes.length) { o.ensureShapes().then(() => { if (o.panelState.left === 'tools' && o.shapeList().length) app.renderPanels('left'); }); return `<div class="insp-note">${escapeHtml(t('slide.loading'))}</div>`; }
    const on = lit();
    return SHAPE_GROUPS.map((g) => {
      const name = t(`slide.shapes.${g}`);
      const list = shapes.filter((s) => (s.group ?? 'other') === g).filter((s) => matches(q, name, s.id, t(`shape.${s.id}`, null, s.id)));
      if (!list.length) return '';
      return group(`shapes.${g}`, name, list.length, `<div class="tool-shape-grid">${list.map((s) => {
        const label = t(`shape.${s.id}`, null, s.id);
        return `<button type="button" class="tool-shape ${on === `shape:${s.id}` ? 'on' : ''}" data-act="toolShape:${escapeHtml(s.id)}" data-tool-key="shape:${escapeHtml(s.id)}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}"><svg viewBox="-8 -8 116 116" style="color:var(--tone-${SHAPE_TONES[g] ?? 'brown'})" aria-hidden="true"><path d="${escapeHtml(s.path)}" style="fill:${g !== 'lines' && /z/i.test(s.path) ? 'color-mix(in srgb, currentColor 28%, transparent)' : 'none'}" stroke="currentColor" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg></button>`;
      }).join('')}</div>`, q);
    }).join('');
  }

  /** The accent of the slide's theme: the colour of a picture put in. */
  const accent = () => o.layer()?.pres?.theme?.colors?.accent1 ?? '#4472c4';

  /** Ready-made pictures (icons, signs, nature, decorations …): a click puts one in the middle. */
  function pictureGroups(q) {
    const color = accent();
    return CLIPART_GROUPS.map(([id, items]) => {
      const name = LIBRARY_GROUPS.find((g) => g.id === id)?.[lang()] ?? id;
      const list = items.filter((x) => matches(q, name, x.id, x.ko, x.en));
      if (!list.length) return '';
      return group(`pictures.${id}`, name, list.length, `<div class="insert-tools">${list.map((x) => `<button type="button" class="insert-tool tool-picture" data-act="toolPicture:${escapeHtml(x.id)}" title="${escapeHtml(x[lang()])}" aria-label="${escapeHtml(x[lang()])}">${clipartSvg(x, color, 22)}</button>`).join('')}</div>`, q);
    }).join('');
  }

  /** The tab's body. */
  function html() {
    const q = query();
    const body = o.groups.map(([id, ids]) => commandGroup(id, ids, q) + (id === o.drawAfter ? connectorGroup(q) + shapeGroups(q) + pictureGroups(q) : '')).join('');
    const search = `<div class="insert-search-row"><label class="insert-search nav-field">${icon('search')}<input type="search" data-f="toolQuery" value="${escapeHtml(o.panelState.toolQuery ?? '')}" placeholder="${escapeHtml(t('tools.search'))}" aria-label="${escapeHtml(t('tools.search'))}" spellcheck="false"/></label>
      <button type="button" class="icon-button" data-act="toolFoldAll:0" title="${escapeHtml(t('insert.unfoldAll'))}" aria-label="${escapeHtml(t('insert.unfoldAll'))}">${icon('chevronDown')}</button><button type="button" class="icon-button" data-act="toolFoldAll:1" title="${escapeHtml(t('insert.foldAll'))}" aria-label="${escapeHtml(t('insert.foldAll'))}">${icon('chevronUp')}</button></div>`;
    const tip = `<p class="panel-note">${icon('info')}<span>${escapeHtml(t('tools.tip'))}</span></p>`;
    return `<div class="insert-panel tool-panel">${search}${tip}<div class="insert-scroll">${body || `<div class="panel-empty">${icon('info')}<span>${escapeHtml(t('insert.none'))}</span></div>`}</div></div>`;
  }

  const allGroups = () => [...o.groups.map(([id]) => id), 'connectors', ...SHAPE_GROUPS.map((g) => `shapes.${g}`), ...CLIPART_GROUPS.map(([id]) => `pictures.${id}`)];

  /** Lights the button of the tool being drawn with (without drawing the panel again). */
  function syncMarks() {
    const host = document.querySelector('#left-panel .tool-panel');
    if (!host) return;
    const on = lit();
    for (const b of host.querySelectorAll('[data-tool-key]')) b.classList.toggle('on', b.dataset.toolKey === on);
  }
  document.addEventListener('slide-tool-change', syncMarks);

  /** A data-act of the tab; true when it was the tab's. */
  function onAct(kind, arg) {
    switch (kind) {
      case 'toolFold': if (folded.has(arg)) folded.delete(arg); else folded.add(arg); saveFolded(); app.renderPanels('left'); return true;
      case 'toolFoldAll': for (const id of allGroups()) { if (arg === '1') folded.add(id); else folded.delete(id); } saveFolded(); app.renderPanels('left'); return true;
      case 'toolRun': app.run(arg); setTimeout(syncMarks); return true;
      case 'toolShape': {
        const layer = o.layer();
        if (!layer) return true;
        layer.setTool(lit() === `shape:${arg}` ? null : { type: 'shape', shape: arg });
        syncMarks();
        return true;
      }
      case 'toolPicture': {
        const layer = o.layer();
        const entry = CLIPART_GROUPS.flatMap(([, items]) => items).find((x) => x.id === arg);
        if (layer && entry) layer.insert({ type: 'image', w: 96, h: 96, src: clipartUrl(entry, accent()), name: entry.id, alt: entry[lang()] }, { label: 'picture' });
        return true;
      }
      case 'toolConnector': {
        if (!o.layer()) return true;
        const [k, ends] = arg.split(':');
        if (lit() === `connector:${k}:${ends}`) o.layer().setTool(null);
        else o.command(o.connector).run({ values: { kind: k, ends } });
        syncMarks();
        return true;
      }
      default: return false;
    }
  }

  /** Typing in the search box: the panel is drawn again and the caret stays where it was. */
  function onField(key, value, el) {
    if (key !== 'toolQuery') return false;
    o.panelState.toolQuery = value;
    const pos = el?.selectionStart ?? value.length;
    app.renderPanels('left');
    const box = document.querySelector('#left-panel [data-f="toolQuery"]');
    if (box) { box.focus(); try { box.setSelectionRange(pos, pos); } catch { /* not text */ } }
    return true;
  }

  return { html, onAct, onField, syncMarks };
}
