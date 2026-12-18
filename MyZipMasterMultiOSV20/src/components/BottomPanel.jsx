// The panel under the file list: what has been done (the log), and what a search found.
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { baseName, isDesktop } from '../lib/host';
import { formatDate, formatSize } from '../lib/format';
import { IconArchive, IconCheck, IconCopy, IconFolderOpen, IconInfo, IconLog, IconSearch, IconSelectAll, IconTrash, IconX, IconPanelBottom } from './Icons';
import ContextMenu from './ContextMenu';

const KIND_ICON = { success: IconCheck, error: IconX, info: IconInfo, warning: IconInfo };

const clock = (ms) => {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

const logLine = (l) => `${clock(l.time)}\t${l.text}${l.detail ? ` — ${l.detail}` : ''}`;
const hitLine = (h) => `${h.entry}\t${h.archive}\t${h.size ?? ''}\t${h.context ?? ''}`;

// The two tabs, as the open panel and its folded strip both show them.
function BottomTabs({ tab, onTab, log, find }) {
  const { t } = useTranslation();
  const errors = log.filter((l) => l.type === 'error').length;
  return (
    <>
      <button type="button" className={`bottom-tab${tab === 'log' ? ' on' : ''}`} data-testid="bottom-tab-log" onClick={() => onTab('log')}>
        <IconLog size={15} />{t('bottom.log')}
        <span className="bottom-count" data-testid="log-count">{log.length}</span>
        {errors > 0 && <span className="bottom-count error" data-testid="log-errors">{errors}</span>}
      </button>
      <button type="button" className={`bottom-tab${tab === 'find' ? ' on' : ''}`} data-testid="bottom-tab-find" onClick={() => onTab('find')}>
        <IconSearch size={15} />{t('bottom.find')}
        {find && <span className="bottom-count" data-testid="find-count">{find.hits.length}</span>}
      </button>
    </>
  );
}

// The panel folded: its tabs stay on a strip at the bottom, and a tab opens the panel at it.
export function BottomRail({ tab, log, find, onOpen }) {
  const { t } = useTranslation();
  return (
    <div className="bottom-tabbar bottom-rail" data-testid="bottom-rail">
      <BottomTabs tab={null} onTab={onOpen} log={log} find={find} />
      <span className="bottom-spacer" />
      <button className="iconbtn fold-btn" data-testid="bottom-expand" title={t('panel.expand')} aria-label={t('panel.expand')} onClick={() => onOpen(tab)}><IconPanelBottom size={16} /></button>
    </div>
  );
}

export default function BottomPanel({ tab, onTab, log, onClearLog, find, onClearFind, onOpenHit, onFold, onCopied, onFind, findWhere }) {
  const { t } = useTranslation();
  const [menu, setMenu] = useState(null);
  const [query, setQuery] = useState('');
  const search = () => {
    if (query.trim() && findWhere.length) onFind(query.trim());
  };
  const copy = (text) => navigator.clipboard?.writeText(text).then(() => onCopied?.()).catch(() => {});
  // Right-click: a log line, a search hit, or the panel itself.
  const onContextMenu = (e) => {
    e.preventDefault();
    const row = e.target.closest('tr[data-log-id]');
    const hitRow = e.target.closest('tr[data-hit-index]');
    const fold = { id: 'fold', icon: IconPanelBottom, label: t('ctx.foldPanel'), onClick: onFold };
    let items;
    if (hitRow && find) {
      const h = find.hits[Number(hitRow.dataset.hitIndex)];
      items = [
        { id: 'openHit', icon: IconFolderOpen, label: t('ctx.openHit'), onClick: () => onOpenHit(h) },
        { id: 'copyEntry', icon: IconCopy, label: t('ctx.copyEntry'), onClick: () => copy(h.entry) },
        { id: 'copyArchive', icon: IconArchive, label: t('ctx.copyArchive'), onClick: () => copy(h.archive) },
        { id: 'copyAll', icon: IconSelectAll, label: t('ctx.copyAllHits'), onClick: () => copy(find.hits.map(hitLine).join('\n')) },
        { separator: true },
        { id: 'clear', icon: IconTrash, label: t('bottom.clearFind'), danger: true, onClick: onClearFind },
        { separator: true },
        fold,
      ];
    } else if (row && tab === 'log') {
      const l = log.find((x) => String(x.id) === row.dataset.logId);
      items = [
        { id: 'copyLine', icon: IconCopy, label: t('ctx.copyLine'), disabled: !l, onClick: () => copy(logLine(l)) },
        { id: 'copyAll', icon: IconSelectAll, label: t('ctx.copyAllLog'), onClick: () => copy(log.map(logLine).join('\n')) },
        { separator: true },
        { id: 'clear', icon: IconTrash, label: t('bottom.clearLog'), danger: true, onClick: onClearLog },
        { separator: true },
        fold,
      ];
    } else {
      items = tab === 'log' ? [
        { id: 'copyAll', icon: IconSelectAll, label: t('ctx.copyAllLog'), disabled: !log.length, onClick: () => copy(log.map(logLine).join('\n')) },
        { id: 'clear', icon: IconTrash, label: t('bottom.clearLog'), danger: true, disabled: !log.length, onClick: onClearLog },
        { id: 'toFind', icon: IconSearch, label: t('bottom.find'), onClick: () => onTab('find') },
        { separator: true },
        fold,
      ] : [
        { id: 'copyAll', icon: IconSelectAll, label: t('ctx.copyAllHits'), disabled: !find?.hits.length, onClick: () => copy(find.hits.map(hitLine).join('\n')) },
        { id: 'clear', icon: IconTrash, label: t('bottom.clearFind'), danger: true, disabled: !find, onClick: onClearFind },
        { id: 'toLog', icon: IconLog, label: t('bottom.log'), onClick: () => onTab('log') },
        { separator: true },
        fold,
      ];
    }
    setMenu({ x: e.clientX, y: e.clientY, items });
  };
  return (
    <section className="bottom-panel" data-testid="bottom-panel" onContextMenu={onContextMenu}>
      <ContextMenu open={!!menu} x={menu?.x ?? 0} y={menu?.y ?? 0} items={menu?.items ?? []} onClose={() => setMenu(null)} />
      <div className="bottom-tabbar">
        <BottomTabs tab={tab} onTab={onTab} log={log} find={find} />
        <span className="bottom-spacer" />
        {tab === 'find' && (
          <span className="bottom-find" data-testid="bottom-find">
            <input
              className="bottom-find-input"
              data-testid="bottom-find-input"
              value={query}
              placeholder={t('bottom.findPlaceholder')}
              title={findWhere.length ? `${t('bottom.findIn')}: ${findWhere.join(', ')}` : t('bottom.findNowhere')}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') search(); }}
            />
            <button className="iconbtn sm" data-testid="bottom-find-go" title={t('bottom.findGo')} aria-label={t('bottom.findGo')} disabled={!query.trim() || !findWhere.length} onClick={search}><IconSearch size={16} /></button>
          </span>
        )}
        {tab === 'log' && <button className="iconbtn sm" data-testid="log-clear" title={t('bottom.clearLog')} aria-label={t('bottom.clearLog')} disabled={!log.length} onClick={onClearLog}><IconTrash size={16} /></button>}
        {tab === 'find' && <button className="iconbtn sm" data-testid="find-clear" title={t('bottom.clearFind')} aria-label={t('bottom.clearFind')} disabled={!find} onClick={onClearFind}><IconTrash size={16} /></button>}
        <button className="iconbtn fold-btn" data-testid="bottom-fold" title={t('panel.collapse')} aria-label={t('panel.collapse')} onClick={onFold}><IconPanelBottom size={16} /></button>
      </div>
      <div className="bottom-body">
        {tab === 'log' && (
          log.length ? (
            <table className="bottom-table" data-testid="log-table">
              <tbody>
                {[...log].reverse().map((l) => {
                  const Icon = KIND_ICON[l.type] ?? IconInfo;
                  return (
                    <tr key={l.id} className={`log-${l.type}`} data-log={l.type} data-log-id={l.id}>
                      <td className="log-time">{clock(l.time)}</td>
                      <td className="log-icon"><Icon size={14} /></td>
                      <td className="log-text" title={l.detail ?? ''}>{l.text}{l.detail ? <span className="log-detail"> — {l.detail}</span> : null}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : <div className="bottom-empty muted">{t('bottom.logEmpty')}</div>
        )}
        {tab === 'find' && (
          find ? (
            <>
              <div className="find-summary" data-testid="find-summary">
                {t('bottom.findSummary', { hits: find.hits.length, archives: find.archives, entries: find.entries })}
                {find.truncated && <span className="warn-text"> {t('bottom.findTruncated')}</span>}
                {find.failed.length > 0 && <span className="warn-text" title={find.failed.map((f) => `${f.path}: ${f.code}`).join('\n')}> {t('bottom.findFailed', { count: find.failed.length })}</span>}
              </div>
              <table className="bottom-table find-table" data-testid="find-table">
                <thead><tr><th>{t('column.name')}</th><th>{t('bottom.archive')}</th><th className="num">{t('column.size')}</th><th>{t('column.modified')}</th><th>{t('bottom.context')}</th></tr></thead>
                <tbody>
                  {find.hits.map((h, i) => (
                    <tr key={`${h.archive}|${h.entry}|${i}`} data-hit={h.entry} data-hit-index={i} title={t('bottom.openHit')} onDoubleClick={() => onOpenHit(h)}>
                      <td className="hit-entry">{h.entry}</td>
                      <td className="hit-archive" title={h.archive}>{isDesktop ? h.archive : baseName(h.archive)}</td>
                      <td className="num">{h.size != null ? formatSize(h.size) : ''}</td>
                      <td>{formatDate(h.mtime)}</td>
                      <td className="hit-context">{h.context ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!find.hits.length && <div className="bottom-empty muted" data-testid="find-none">{t('bottom.findNone')}</div>}
            </>
          ) : <div className="bottom-empty muted">{t('bottom.findEmpty')}</div>
        )}
      </div>
    </section>
  );
}
