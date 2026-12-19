// Icon toolbar under the menu bar: repository · check | install · update · build · run · uninstall · cancel |
// undo / redo | the search box, the kind filter and sort (icon dropdowns), the next way to show the view — then the app controls
// (theme, language, settings, about) at the right. Every button has an icon and a label; when the window is
// narrow the labels go (a container query in styles.css) but the icons stay. Hidden with 보기 › 도구 모음.
import React, { useLayoutEffect, useState } from 'react';
import { t, useLanguage } from '../lib/i18n';
import { syncWindowMinWidth } from '../lib/backend';
import { Icon } from './Icons';
import { ContextMenu } from './ContextMenu';
import { AppControls } from './MenuBar';
import { Widest } from './Widest';
import { LAYOUTS, viewLayout, layoutPatch } from './ViewOptions';

export const KIND_ICON = { tauri: 'kindTauri', electron: 'kindElectron', npm: 'kindNode', node: 'kindNode', dotnet: 'kindDotnet', rust: 'kindRust', go: 'kindGo', cmake: 'kindCmake', python: 'kindPython', custom: 'hammer' };
const KINDS = ['tauri', 'electron', 'npm', 'dotnet', 'rust', 'go', 'cmake', 'python', 'node'];
const KIND_NAMES = { tauri: 'Tauri', electron: 'Electron', npm: 'npm scripts', dotnet: '.NET', rust: 'Rust', go: 'Go', cmake: 'CMake', python: 'Python', node: 'Node.js' };

/** A dropdown button with an icon on the button and on every option (no native <select>). */
function IconSelect({ icon, value, options, title, onChange, width = 128 }) {
  const [anchor, setAnchor] = useState(null);
  const cur = options.find((o) => o.id === value) || options[0];
  return (
    <>
      <button className="tool-btn tb-select" title={title} style={{ width }} onMouseDown={(e) => e.preventDefault()} onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}>
        <Icon name={cur.icon || icon} size={15} /><span className="tb-select-text">{cur.label}</span><Icon name="chevronDown" size={12} className="muted" />
      </button>
      {anchor && (
        <ContextMenu anchorEl={anchor} x={0} y={0} className="st-menu" items={options.map((o) => ({ id: o.id, label: o.label, icon: o.icon || icon, checked: o.id === value, meta: o.meta }))}
          onClose={() => setAnchor(null)} onPick={(id) => { setAnchor(null); onChange(id); }} />
      )}
    </>
  );
}

export function Toolbar({ onAction, settings, state, onSetting, counts }) {
  useLanguage();
  useLayoutEffect(() => { syncWindowMinWidth(); });
  const btn = (id, icon, label, tip, { disabled = false, on = false, cls = '', minor = false } = {}) => (
    <button key={id} data-cmd={id} className={`tool-btn tb-labeled ${minor ? 'minor' : ''} ${on ? 'on' : ''} ${cls}`} title={t(tip)} aria-label={t(label)} disabled={disabled}
      onMouseDown={(e) => e.preventDefault()} onClick={() => onAction(id)}>
      <Icon name={icon} size={17} className={id === 'refresh' && on ? 'spin' : ''} /><Widest k={label} className="tb-label-text" />
    </button>
  );
  const a = state.app;
  const busy = !!(a && a.job);
  const kindOptions = [{ id: 'all', label: t('kind_all'), icon: 'layers', meta: String(counts.all || 0) }, ...KINDS.filter((k) => counts[k]).map((k) => ({ id: k, label: KIND_NAMES[k], icon: KIND_ICON[k], meta: String(counts[k]) }))];
  const sortOptions = [{ id: 'name', label: t('sort_name'), icon: 'sortAsc' }, { id: 'updated', label: t('sort_updated'), icon: 'clock' }, { id: 'kind', label: t('sort_kind'), icon: 'layers' }];
  // The button shows the view the next way (large icons → tiles → list → details).
  const view = settings.view || 'catalog';
  const next = LAYOUTS[(LAYOUTS.indexOf(viewLayout(settings, view)) + 1) % LAYOUTS.length];
  return (
    <div className="icon-toolbar">
      {btn('addSource', 'github', 'tb_add', 'tip_add')}
      {btn('refresh', 'refresh', 'refresh', 'tip_refresh', { on: state.refreshing, disabled: state.refreshing })}
      <span className="tb-sep" />
      {a && a.installed && !a.update
        ? btn('reinstall', 'packageDown', 'reinstall', 'tip_install', { disabled: !a.supported || busy })
        : btn(a && a.update ? 'update' : 'install', a && a.update ? 'update' : 'packageDown', a && a.update ? 'tb_update' : 'tb_install', a && a.update ? 'tip_update' : 'tip_install', { disabled: !a || !a.supported || !a.buildable || busy, cls: a && a.update ? 'accent' : '' })}
      {btn('build', 'hammer', 'tb_build', 'tip_build', { disabled: !a || !a.supported || !a.buildable || busy })}
      {btn('launch', 'play', 'tb_launch', 'tip_launch', { disabled: !a || !a.installed })}
      {btn('uninstall', 'uninstall', 'tb_uninstall', 'tip_uninstall', { disabled: !a || !a.installed || busy })}
      {btn('cancelJob', 'stopFill', 'tb_cancel', 'tip_cancel', { disabled: !state.anyJob, minor: true, cls: 'tb-stop' })}
      <span className="tb-sep" />
      {btn('undo', 'undo', 'undo', 'tip_undo', { disabled: !state.canUndo, minor: true })}
      {btn('redo', 'redo', 'redo', 'tip_redo', { disabled: !state.canRedo, minor: true })}
      <span className="tb-sep" />
      <span className="tb-search">
        <Icon name="search" size={14} className="muted" />
        <input type="text" value={state.query} placeholder={t('search_ph')} onChange={(e) => onAction({ id: 'search', value: e.target.value })}
          onKeyDown={(e) => { if (e.key === 'Escape') onAction({ id: 'search', value: '' }); }} />
        {state.query && <button className="icon-btn" title={t('close')} onClick={() => onAction({ id: 'search', value: '' })}><Icon name="close" size={12} /></button>}
      </span>
      <IconSelect icon="layers" value={settings.kindFilter} options={kindOptions} title={t('tip_kind')} onChange={(v) => onSetting({ kindFilter: v })} width={140} />
      <IconSelect icon="sortAsc" value={settings.sort} options={sortOptions} title={t('tip_sort')} onChange={(v) => onSetting({ sort: v })} width={128} />
      <button className="tool-btn" title={t('tip_layout')} aria-label={t('tip_layout')} onMouseDown={(e) => e.preventDefault()} onClick={() => onSetting(layoutPatch(settings, view, next.id))}>
        <Icon name={next.icon} size={17} />
      </button>
      <span className="tb-spacer" />
      <AppControls onAction={onAction} theme={settings.theme} compact />
    </div>
  );
}

export default Toolbar;
