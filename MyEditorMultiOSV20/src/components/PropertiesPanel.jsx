// The right panel: properties of what you are working on.
//   • 문서 — the document's language, encoding, line endings, indentation, wrap
//     and ruler, changed right here (the same actions as the menus), plus its
//     size, state and problems.
//   • 기호 — the variable / function / class / parameter under the cursor
//     (lib/symbols.js): its kind, definition (click to go there), declaration,
//     type and value or signature and parameters, scope, and every place it is
//     used (click one to go there; "모두 선택" selects them all for editing).
//   • 선택 영역 — characters, words and lines of the selection.
import React, { useEffect, useRef, useState } from 'react';
import { EditorView } from '@codemirror/view';
import { EditorSelection } from '@codemirror/state';
import { t, useLanguage } from '../lib/i18n';
import { symbolAt, selectionInfo } from '../lib/symbols';
import { Icon, LangIcon } from './Icons';
import { ContextMenu } from './ContextMenu';
import { CollapseButton } from './PanelRail';

const KIND_BADGE = { variable: 'V', function: 'F', method: 'M', class: 'C', type: 'T', parameter: 'P', property: 'Pr', word: 'W' };
const MAX_OCC = 200;

function Stepper({ value, min, max, onChange, unit }) {
  return (
    <span className="pp-stepper">
      <button type="button" className="pp-step" disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))} aria-label="−">−</button>
      <span className="pp-step-value">{value}</span>
      <button type="button" className="pp-step" disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))} aria-label="+">+</button>
      {unit && <span className="pp-unit">{unit}</span>}
    </span>
  );
}

function Section({ icon, title, children, extra }) {
  return (
    <section className="pp-section">
      <h3><Icon name={icon} size={14} /><span>{title}</span><span className="spacer" />{extra}</h3>
      <div className="pp-grid">{children}</div>
    </section>
  );
}

const Row = ({ label, children, title }) => (<><span className="pp-label" title={title}>{label}</span><span className="pp-value">{children}</span></>);

export function PropertiesPanel({ doc, view, docVersion, cursorPos, settings, onSettings, onAction, menuItems, lint, width, onCollapse, onResizeStart }) {
  useLanguage();
  const [info, setInfo] = useState({ symbol: null, sel: null });
  const [menu, setMenu] = useState(null);   // { el, items }
  const timer = useRef(0);

  // Analyse a moment after the cursor or the text settles (not on every keystroke).
  useEffect(() => {
    clearTimeout(timer.current);
    if (!view || !doc || doc.kind === 'hex' || doc.kind === 'media') { setInfo({ symbol: null, sel: null }); return undefined; }
    timer.current = setTimeout(() => {
      try { setInfo({ symbol: symbolAt(view.state), sel: selectionInfo(view.state) }); } catch { setInfo({ symbol: null, sel: null }); }
    }, 120);
    return () => clearTimeout(timer.current);
  }, [view, doc && doc.id, docVersion, cursorPos]);   // eslint-disable-line react-hooks/exhaustive-deps

  const goto = (from, to = from) => {
    if (!view) return;
    view.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) });
    view.focus();
  };
  const selectAll = (occ) => {
    if (!view || !occ.length) return;
    view.dispatch({ selection: EditorSelection.create(occ.map((o) => EditorSelection.range(o.from, o.to))), effects: EditorView.scrollIntoView(occ[0].from, { y: 'center' }) });
    view.focus();
  };
  const openMenu = (e, items) => setMenu({ el: e.currentTarget, items });

  const s = info.symbol;
  const text = doc && doc.kind !== 'hex' && doc.kind !== 'media' && view ? view.state.doc : null;
  const encItems = menuItems ? menuItems.enc().filter((it) => it.id && (it.id.startsWith('enc:') || it.id === 'reopenPicker')) : [];
  const eolItems = menuItems ? menuItems.enc().filter((it) => it.id && it.id.startsWith('eol:')) : [];
  const encCur = encItems.find((it) => it.checked);
  const eolCur = eolItems.find((it) => it.checked);
  const lintErr = lint ? lint.error || 0 : 0;
  const lintWarn = lint ? lint.warning || 0 : 0;
  const scopeLabel = s && s.scope ? (s.scope.kind === 'file' ? t('pp_scope_file') : t(s.scope.kind === 'class' ? 'pp_scope_class' : 'pp_scope_function', { name: s.scope.name })) : '';

  return (
    <aside className="props-panel" style={{ width }} data-panel="props">
      <div className="h-resizer" onMouseDown={onResizeStart} title="↔" />
      <div className="sb-head">
        <span className="panel-title"><Icon name="properties" size={15} className="panel-title-icon" />{t('props_title')}</span>
        <span className="spacer" />
        <CollapseButton side="right" onClick={onCollapse} />
      </div>
      <div className="pp-body">
        {!doc && <p className="pp-empty">{t('pp_no_doc')}</p>}
        {doc && (
          <Section icon="fileText" title={t('props_doc')}>
            <Row label={t('pp_name')} title={doc.path || ''}><span className="pp-strong ellipsis" title={doc.path || doc.name}>{doc.name}</span></Row>
            {doc.path && <Row label={t('pp_folder')}><span className="pp-path ellipsis" title={doc.path}>{doc.path.replace(/[\\/][^\\/]*$/, '')}</span></Row>}
            {text && (
              <>
                <Row label={t('pp_language')}>
                  <button type="button" className="pp-pick" onClick={(e) => openMenu(e, menuItems.lang())}>
                    <LangIcon name={doc.language || doc.langName || 'plain'} size={15} /><span className="ellipsis">{doc.langName || t('lang_plain')}{doc.language ? '' : ` · ${t('lang_auto').split(' ')[0]}`}</span><Icon name="chevronDown" size={12} />
                  </button>
                </Row>
                <Row label={t('pp_encoding')}>
                  <button type="button" className="pp-pick" onClick={(e) => openMenu(e, encItems)}>
                    {encCur && <LangIcon name={encCur.badge} size={15} />}<span className="ellipsis">{encCur ? encCur.label : doc.encoding}</span><Icon name="chevronDown" size={12} />
                  </button>
                </Row>
                <Row label={t('pp_eol')}>
                  <button type="button" className="pp-pick" onClick={(e) => openMenu(e, eolItems)}>
                    {eolCur && <LangIcon name={eolCur.badge} size={15} />}<span className="ellipsis">{eolCur ? eolCur.label : doc.eol}</span><Icon name="chevronDown" size={12} />
                  </button>
                </Row>
                <Row label={t('pp_indent')}>
                  <span className="pp-seg" role="group">
                    <button type="button" className={settings.insertSpaces ? 'on' : ''} onClick={() => onSettings({ insertSpaces: true })}><Icon name="spaces" size={13} />{t('pp_spaces')}</button>
                    <button type="button" className={settings.insertSpaces ? '' : 'on'} onClick={() => onSettings({ insertSpaces: false })}><Icon name="tab" size={13} />{t('pp_tabs')}</button>
                  </span>
                </Row>
                <Row label={t('pp_tab_size')}><Stepper value={Number(settings.tabSize) || 4} min={1} max={16} onChange={(n) => onSettings({ tabSize: n })} /></Row>
                <Row label={t('pp_wrap')}>
                  <label className="check pp-check"><input type="checkbox" checked={!!settings.wordWrap} onChange={(e) => onSettings({ wordWrap: e.target.checked })} /><span>{t(settings.wordWrap ? 'pp_on' : 'pp_off')}</span></label>
                </Row>
                <Row label={t('pp_ruler')}>
                  <span className="pp-inline">
                    <input type="checkbox" checked={settings.columnRuler !== false} aria-label={t('set_column_ruler')} onChange={(e) => onSettings({ columnRuler: e.target.checked })} />
                    <Stepper value={Number(settings.rulerColumn) || 80} min={1} max={400} onChange={(n) => onSettings({ rulerColumn: n })} unit={t('set_ruler_unit')} />
                  </span>
                </Row>
                <Row label={t('pp_size')}>{t('pp_size_val', { lines: text.lines, chars: text.length })}</Row>
              </>
            )}
            <Row label={t('pp_state')}>
              <span className={`pp-state ${doc.dirty ? 'dirty' : ''}`}>{doc.readonly ? t('pp_readonly') : !doc.path ? t('pp_untitled') : doc.dirty ? t('pp_modified') : t('pp_saved')}</span>
            </Row>
            {text && settings.lint !== false && (
              <Row label={t('pp_problems')}>
                <button type="button" className={`pp-link ${lintErr ? 'err' : lintWarn ? 'warn' : ''}`} onClick={() => onAction('lintPanel')}>
                  <Icon name="lint" size={13} />{t('pp_problems_val', { e: lintErr, w: lintWarn })}
                </button>
              </Row>
            )}
          </Section>
        )}
        {text && (
          <Section icon="code" title={t('props_symbol')}>
            {!s && <p className="pp-empty pp-span">{t('pp_no_symbol')}</p>}
            {s && (
              <>
                <div className="pp-symbol pp-span">
                  <span className={`pp-kind k-${s.kind}`}>{KIND_BADGE[s.kind] || '?'}</span>
                  <span className="pp-sym-name ellipsis" title={s.name}>{s.name}</span>
                  <span className="pp-kind-label">{t(`pp_kind_${s.kind}`)}</span>
                </div>
                <Row label={t('pp_definition')}>
                  {s.definition
                    ? <button type="button" className="pp-link" onClick={() => goto(s.definition.from, s.definition.from + s.name.length)}><Icon name="arrowUp" size={13} />{t('pp_def_at', { line: s.definition.line, col: s.definition.col })}</button>
                    : <span className="pp-muted">{t('pp_no_def')}</span>}
                </Row>
                {s.declaration && <Row label={t('pp_declaration')}><code className="pp-code" title={s.declaration}>{s.declaration}</code></Row>}
                {s.keyword && <Row label={t('pp_keyword')}><code className="pp-code">{s.keyword}</code></Row>}
                {s.type && <Row label={t('pp_type')}><code className="pp-code">{s.type}</code></Row>}
                {s.value && <Row label={t('pp_value')}><code className="pp-code" title={s.value}>{s.value}</code></Row>}
                {s.signature && <Row label={t('pp_signature')}><code className="pp-code pp-wrap" title={s.signature}>{s.signature}</code></Row>}
                {(s.kind === 'function' || s.kind === 'method') && (
                  <Row label={t('pp_params')}>
                    {s.params.length ? <span className="pp-chips">{s.params.map((p, i) => <code key={`${p}${i}`} className="pp-chip">{p}</code>)}</span> : <span className="pp-muted">{t('pp_none')}</span>}
                  </Row>
                )}
                {(s.kind === 'function' || s.kind === 'method') && <Row label={t('pp_returns')}>{s.returns}</Row>}
                {s.range && <Row label={t('pp_body')}>{t('pp_body_val', { n: s.bodyLines, from: s.range.from, to: s.range.to })}</Row>}
                {scopeLabel && <Row label={t('pp_scope')}>{scopeLabel}</Row>}
                <Row label={t('pp_uses')}>{t('pp_uses_val', { n: s.occurrences.length, r: s.reads, w: s.writes })}</Row>
                <div className="pp-actions pp-span">
                  <button type="button" className="btn small" disabled={!s.definition} onClick={() => s.definition && goto(s.definition.from, s.definition.from + s.name.length)}><Icon name="arrowUp" size={13} />{t('pp_goto_def')}</button>
                  <button type="button" className="btn small" disabled={!s.occurrences.length} onClick={() => selectAll(s.occurrences)}><Icon name="selectMatches" size={13} />{t('pp_select_all')}</button>
                </div>
                <ul className="pp-occ pp-span">
                  {s.occurrences.slice(0, MAX_OCC).map((o) => (
                    <li key={o.from}>
                      <button type="button" className={`pp-occ-row ${o.def ? 'def' : o.write ? 'write' : ''}`} title={o.text} onClick={() => goto(o.from, o.to)}>
                        <span className="pp-occ-line">{o.line}</span>
                        <span className="pp-occ-mark">{o.def ? t('pp_mark_def') : o.write ? t('pp_mark_write') : t('pp_mark_read')}</span>
                        <span className="pp-occ-text ellipsis">{o.text}</span>
                      </button>
                    </li>
                  ))}
                  {s.occurrences.length > MAX_OCC && <li className="pp-muted">{t('pp_more', { n: s.occurrences.length - MAX_OCC })}</li>}
                </ul>
              </>
            )}
          </Section>
        )}
        {text && info.sel && (
          <Section icon="selectAll" title={t('props_selection')}>
            <Row label={t('pp_size')}>{t('pp_sel_val', { chars: info.sel.chars, words: info.sel.words, lines: info.sel.lines })}</Row>
            <Row label={t('pp_sel_range')}>{t('pp_sel_range_val', { a: info.sel.from.line, ac: info.sel.from.col, b: info.sel.to.line, bc: info.sel.to.col })}</Row>
          </Section>
        )}
        {text && settings.insertSpaces !== undefined && <p className="pp-hint">{t('pp_global_hint')}</p>}
      </div>
      {menu && (
        <ContextMenu anchorEl={menu.el} x={0} y={0} items={menu.items} className="menu-drop" onClose={() => setMenu(null)}
          onPick={(id) => { setMenu(null); onAction(id); }} onAction={onAction} />
      )}
    </aside>
  );
}

export default PropertiesPanel;
