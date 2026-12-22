// The left panel's Tools tab of the presentation and the spreadsheet: everything that puts something on a
// slide or a sheet — text boxes, lines and connectors, every shape, ink, pictures, charts, tables, media,
// links — a click away. Groups fold on their header; a search box filters them.
// A shape or connector button picks the drawing tool (drag on the slide or sheet to draw; hold Ctrl to
// draw several); the others run their command. The tool being drawn with stays lit until it is used or
// dropped (the drawing layer, a presentation editor, sends 'slide-tool-change').
import { escapeHtml } from '../ui/dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

// Connectors: [kind, preset geometry, icon] × ends [id, arrow] (as the Connector command offers them).
const CONNECTORS = [['straight', '', 'slLine'], ['elbow', 'bentConnector3', 'drElbow'], ['curved', 'curvedConnector3', 'drCurved']];
const ENDS = [['none', ''], ['end', 'end'], ['both', 'both']];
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
    const list = CONNECTORS.flatMap(([kind, , glyph]) => ENDS.map(([ends]) => ({ kind, ends, glyph: ends === 'none' ? glyph : ends === 'end' ? 'slArrow' : 'drArrowBoth', label: `${t(`draw.connector.${kind}`)} – ${t(`draw.ends.${ends}`)}` })))
      .filter((c) => matches(q, name, c.label, c.kind));
    if (!list.length) return '';
    return group('connectors', name, list.length, `<div class="insert-tools">${list.map((c) => `<button type="button" class="insert-tool ${on === `connector:${c.kind}:${c.ends}` ? 'on' : ''}" data-act="toolConnector:${c.kind}:${c.ends}" data-tool-key="connector:${c.kind}:${c.ends}" title="${escapeHtml(c.label)}" aria-label="${escapeHtml(c.label)}">${icon(c.glyph)}</button>`).join('')}</div>`, q);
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
        return `<button type="button" class="tool-shape ${on === `shape:${s.id}` ? 'on' : ''}" data-act="toolShape:${escapeHtml(s.id)}" data-tool-key="shape:${escapeHtml(s.id)}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}"><svg viewBox="-8 -8 116 116" aria-hidden="true"><path d="${escapeHtml(s.path)}" fill="none" stroke="currentColor" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg></button>`;
      }).join('')}</div>`, q);
    }).join('');
  }

  /** The tab's body. */
  function html() {
    const q = query();
    const body = o.groups.map(([id, ids]) => commandGroup(id, ids, q) + (id === o.drawAfter ? connectorGroup(q) + shapeGroups(q) : '')).join('');
    const search = `<div class="insert-search-row"><label class="insert-search nav-field">${icon('search')}<input type="search" data-f="toolQuery" value="${escapeHtml(o.panelState.toolQuery ?? '')}" placeholder="${escapeHtml(t('tools.search'))}" aria-label="${escapeHtml(t('tools.search'))}" spellcheck="false"/></label>
      <button type="button" class="icon-button" data-act="toolFoldAll:0" title="${escapeHtml(t('insert.unfoldAll'))}" aria-label="${escapeHtml(t('insert.unfoldAll'))}">${icon('chevronDown')}</button><button type="button" class="icon-button" data-act="toolFoldAll:1" title="${escapeHtml(t('insert.foldAll'))}" aria-label="${escapeHtml(t('insert.foldAll'))}">${icon('chevronUp')}</button></div>`;
    const tip = `<p class="panel-note">${icon('info')}<span>${escapeHtml(t('tools.tip'))}</span></p>`;
    return `<div class="insert-panel tool-panel">${search}${tip}<div class="insert-scroll">${body || `<div class="panel-empty">${icon('info')}<span>${escapeHtml(t('insert.none'))}</span></div>`}</div></div>`;
  }

  const allGroups = () => [...o.groups.map(([id]) => id), 'connectors', ...SHAPE_GROUPS.map((g) => `shapes.${g}`)];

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
