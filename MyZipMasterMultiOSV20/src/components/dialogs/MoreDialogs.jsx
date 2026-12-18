// Dialogs for the commands added in 1.0.2: find in archives, compare, update, entry checksums, listing report.
import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { baseName, isDesktop, pickFiles, pickFolder } from '../../lib/host';
import { formatDate, formatSize } from '../../lib/format';
import { REPORT_KINDS } from '../../lib/report';
import { Modal, copyText, HASHES } from './Dialogs';
import { IconArchive, IconCompare, IconCopy, IconFingerprint, IconFolderOpen, IconKeyboard, IconReport, IconSearch, IconSync, IconTrash } from '../Icons';

// A row of buttons standing in for a drop-down: every choice is in sight.
export function Segmented({ value, options, onChange, testid }) {
  return (
    <div className="segmented" role="radiogroup" data-testid={testid}>
      {options.map((o) => {
        const Icon = o.icon;
        return (
          <button key={o.id} type="button" role="radio" aria-checked={value === o.id} className={`seg${value === o.id ? ' on' : ''}`} data-value={o.id} title={o.tip} onClick={() => onChange(o.id)}>
            {Icon && <Icon size={14} />}{o.label}
          </button>
        );
      })}
    </div>
  );
}

// Places to look in, or things to add: archives and folders, each removable.
function PathList({ items, onRemove, testid, empty }) {
  const { t } = useTranslation();
  if (!items.length) return <p className="hint" data-testid={`${testid}-empty`}>{empty}</p>;
  return (
    <div className="path-list" data-testid={testid}>
      {items.map((p, i) => (
        <div className="path-row" key={`${p.path}-${i}`} data-path={p.path}>
          {p.isDir ? <IconFolderOpen size={15} /> : <IconArchive size={15} />}
          <span className="path-text" title={p.path}>{isDesktop ? p.path : (p.label ?? baseName(p.path))}</span>
          <button className="iconbtn sm" title={t('more.remove')} aria-label={t('more.remove')} onClick={() => onRemove(i)}><IconTrash size={14} /></button>
        </div>
      ))}
    </div>
  );
}

const splitPatterns = (text) => String(text ?? '').split(/[;\n]/).map((s) => s.trim()).filter(Boolean);

// ── Find in archives ────────────────────────────────────────────────────────────────────────────
export function FindDialog({ initial, onRun, onPickWeb, onClose }) {
  const { t } = useTranslation();
  const [where, setWhere] = useState(initial.where ?? []);
  const [name, setName] = useState(initial.name ?? '');
  const [text, setText] = useState(initial.text ?? '');
  const [caseSensitive, setCase] = useState(false);
  const [password, setPassword] = useState('');
  const addArchives = async () => {
    if (!isDesktop) return onPickWeb('files', (items) => setWhere((w) => [...w, ...items.map((i) => ({ ...i, isDir: false }))]));
    const paths = await pickFiles({ title: t('find.addArchives') });
    if (paths) setWhere((w) => [...w, ...paths.map((path) => ({ path, isDir: false }))]);
    return undefined;
  };
  const addFolder = async () => {
    const path = await pickFolder({ title: t('find.addFolder') });
    if (path) setWhere((w) => [...w, { path, isDir: true }]);
  };
  const ready = where.length > 0 && (name.trim() || text.trim());
  const submit = () => {
    if (!ready) return;
    onRun({ paths: where.map((w) => w.path), name: name.trim(), text: text.trim() || undefined, caseSensitive, password: password || undefined });
  };
  return (
    <Modal size="mid" icon={IconSearch} title={t('find.title')} testid="find-dialog" onClose={onClose} foot={(
      <>
        <button className="btn" data-testid="find-add-archives" onClick={addArchives}><IconArchive size={14} />{t('find.addArchives')}</button>
        {isDesktop && <button className="btn" data-testid="find-add-folder" onClick={addFolder}><IconFolderOpen size={14} />{t('find.addFolder')}</button>}
        <span style={{ flex: 1 }} />
        <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
        <button className="btn primary" data-testid="find-start" disabled={!ready} onClick={submit}>{t('find.start')}</button>
      </>
    )}>
      <div className="modal-scroll">
        <div className="form-grid">
          <label>{t('find.where')}</label>
          <PathList items={where} testid="find-where" empty={t('find.whereEmpty')} onRemove={(i) => setWhere((w) => w.filter((_, n) => n !== i))} />
          <label>{t('find.name')}</label>
          <input className="input" data-testid="find-name" placeholder="*.txt" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} />
          <label>{t('find.text')}</label>
          <input className="input" data-testid="find-text" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} />
          <span />
          <label className="check"><input type="checkbox" data-testid="find-case" checked={caseSensitive} onChange={(e) => setCase(e.target.checked)} />{t('find.caseSensitive')}</label>
          <label>{t('find.password')}</label>
          <input className="input" data-testid="find-password" type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
          <div className="full hint">{t('find.hint')}</div>
        </div>
      </div>
    </Modal>
  );
}

// ── Compare ─────────────────────────────────────────────────────────────────────────────────────
export function CompareDialog({ initial, onRun, onPickWeb, onClose }) {
  const { t } = useTranslation();
  const [left, setLeft] = useState(initial.left ?? null);
  const [right, setRight] = useState(initial.right ?? null);
  const pick = async (set, folder) => {
    if (!isDesktop) return onPickWeb('files', (items) => items[0] && set({ ...items[0], isDir: false }));
    if (folder) {
      const path = await pickFolder({ title: t('compare.pickFolder') });
      if (path) set({ path, isDir: true });
    } else {
      const paths = await pickFiles({ multiple: false, title: t('compare.pickArchive') });
      if (paths?.[0]) set({ path: paths[0], isDir: false });
    }
    return undefined;
  };
  const side = (label, value, set, id) => (
    <>
      <label>{label}</label>
      <div className="form-row">
        <span className="input grow path-readonly" data-testid={`compare-${id}`} title={value?.path ?? ''}>{value ? (isDesktop ? value.path : (value.label ?? baseName(value.path))) : t('compare.none')}</span>
        <button className="btn" data-testid={`compare-${id}-archive`} onClick={() => pick(set, false)}><IconArchive size={14} />{t('compare.archive')}</button>
        {isDesktop && <button className="btn" data-testid={`compare-${id}-folder`} onClick={() => pick(set, true)}><IconFolderOpen size={14} />{t('compare.folder')}</button>}
      </div>
    </>
  );
  return (
    <Modal size="mid" icon={IconCompare} title={t('compare.title')} testid="compare-dialog" onClose={onClose} foot={(
      <>
        <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
        <button className="btn primary" data-testid="compare-start" disabled={!left || !right} onClick={() => onRun({ left: left.path, right: right.path })}>{t('compare.start')}</button>
      </>
    )}>
      <div className="modal-scroll">
        <div className="form-grid">
          {side(t('compare.left'), left, setLeft, 'left')}
          {side(t('compare.right'), right, setRight, 'right')}
          <div className="full hint">{t('compare.hint')}</div>
        </div>
      </div>
    </Modal>
  );
}

const STATUS = ['all', 'changed', 'left', 'right', 'same'];

export function CompareResult({ report, left, right, onClose }) {
  const { t } = useTranslation();
  const [show, setShow] = useState(report.changed + report.onlyLeft + report.onlyRight > 0 ? 'changed' : 'all');
  const counts = { all: report.items.length, changed: report.changed, left: report.onlyLeft, right: report.onlyRight, same: report.same };
  const rows = useMemo(() => {
    if (show === 'all') return report.items;
    if (show === 'changed') return report.items.filter((i) => i.status !== 'same');
    return report.items.filter((i) => i.status === show);
  }, [report, show]);
  return (
    <Modal size="xwide" icon={IconCompare} title={t('compare.resultTitle')} testid="compare-result" onClose={onClose} foot={<button className="btn primary" data-testid="compare-close" onClick={onClose}>{t('common.close')}</button>}>
      <div className="modal-scroll">
        <div className="compare-sides">
          <span title={left}><b>{t('compare.left')}</b> {baseName(left)}</span>
          <span title={right}><b>{t('compare.right')}</b> {baseName(right)}</span>
        </div>
        <Segmented
          testid="compare-filter"
          value={show}
          onChange={setShow}
          options={STATUS.map((s) => ({ id: s, label: `${t(`compare.show_${s}`)} ${counts[s]}` }))}
        />
        <p className="compare-summary" data-testid="compare-summary">{t('compare.summary', { same: report.same, changed: report.changed, left: report.onlyLeft, right: report.onlyRight })}</p>
        <table className="mini-table compare-table" data-testid="compare-table">
          <thead><tr><th>{t('column.name')}</th><th>{t('compare.status')}</th><th className="num">{t('compare.leftSize')}</th><th className="num">{t('compare.rightSize')}</th><th>{t('compare.leftTime')}</th><th>{t('compare.rightTime')}</th></tr></thead>
          <tbody>
            {rows.map((i) => (
              <tr key={i.path} className={`cmp-${i.status}`} data-compare={i.path} data-status={i.status}>
                <td title={i.path}>{i.path}</td>
                <td className="cmp-status">{t(`compare.status_${i.status}`)}</td>
                <td className="num">{i.leftSize != null ? formatSize(i.leftSize) : ''}</td>
                <td className="num">{i.rightSize != null ? formatSize(i.rightSize) : ''}</td>
                <td>{formatDate(i.leftTime)}</td>
                <td>{formatDate(i.rightTime)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="hint">{t('compare.nothing')}</p>}
      </div>
    </Modal>
  );
}

// ── Update an archive from files on disk ─────────────────────────────────────────────────────────
export const UPDATE_MODES = ['add', 'update', 'freshen', 'sync'];

export function UpdateDialog({ archiveName, initialSources = [], onRun, onPickWeb, onClose }) {
  const { t } = useTranslation();
  const [sources, setSources] = useState(initialSources);
  const [mode, setMode] = useState('update');
  const [exclude, setExclude] = useState('');
  const [include, setInclude] = useState('');
  const addFiles = async () => {
    if (!isDesktop) return onPickWeb('files', (items) => setSources((s) => [...s, ...items]));
    const paths = await pickFiles({ title: t('update.addFiles') });
    if (paths) setSources((s) => [...s, ...paths.map((path) => ({ path, isDir: false }))]);
    return undefined;
  };
  const addFolder = async () => {
    if (!isDesktop) return onPickWeb('folder', (items) => setSources((s) => [...s, ...items]));
    const path = await pickFolder({ title: t('update.addFolder') });
    if (path) setSources((s) => [...s, { path, isDir: true }]);
    return undefined;
  };
  return (
    <Modal size="mid" icon={IconSync} title={t('update.title', { name: archiveName })} testid="update-dialog" onClose={onClose} foot={(
      <>
        <button className="btn" data-testid="update-add-files" onClick={addFiles}>{t('update.addFiles')}</button>
        <button className="btn" data-testid="update-add-folder" onClick={addFolder}>{t('update.addFolder')}</button>
        <span style={{ flex: 1 }} />
        <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
        <button className="btn primary" data-testid="update-start" disabled={!sources.length} onClick={() => onRun({ sources: sources.map((s) => ({ path: s.path, name: s.name ?? null })), mode, exclude: splitPatterns(exclude), include: splitPatterns(include) })}>{t('update.start')}</button>
      </>
    )}>
      <div className="modal-scroll">
        <div className="form-grid">
          <label>{t('update.sources')}</label>
          <PathList items={sources} testid="update-sources" empty={t('update.noSources')} onRemove={(i) => setSources((s) => s.filter((_, n) => n !== i))} />
          <label>{t('update.mode')}</label>
          <Segmented testid="update-mode" value={mode} onChange={setMode} options={UPDATE_MODES.map((m) => ({ id: m, label: t(`update.mode_${m}`) }))} />
          <div className="full hint" data-testid="update-mode-hint">{t(`update.hint_${mode}`)}</div>
          <label>{t('update.include')}</label>
          <input className="input" data-testid="update-include" placeholder="*.docx; *.xlsx" value={include} onChange={(e) => setInclude(e.target.value)} />
          <label>{t('update.exclude')}</label>
          <input className="input" data-testid="update-exclude" placeholder="*.tmp; .git" value={exclude} onChange={(e) => setExclude(e.target.value)} />
        </div>
      </div>
    </Modal>
  );
}

// ── Checksums of the files inside an archive ─────────────────────────────────────────────────────
export function EntryHashDialog({ count, onRun, onClose, onCopied }) {
  const { t } = useTranslation();
  const [algos, setAlgos] = useState(['crc32', 'sha256']);
  const [rows, setRows] = useState(null);
  const toggle = (a) => setAlgos((list) => (list.includes(a) ? list.filter((x) => x !== a) : [...list, a]));
  const start = async () => {
    const r = await onRun(algos);
    if (r) setRows(r.files);
  };
  const asText = rows?.map((r) => algos.filter((a) => r.hashes[a]).map((a) => `${r.hashes[a]}  ${r.path}  (${a})`).join('\n')).join('\n') ?? '';
  return (
    <Modal size="xwide" icon={IconFingerprint} title={t('entryHash.title')} testid="entry-hash-dialog" onClose={onClose} foot={(
      <>
        <span className="hint">{count ? t('entryHash.selected', { count }) : t('entryHash.all')}</span>
        <span style={{ flex: 1 }} />
        {rows && <button className="btn" data-testid="entry-hash-copy" onClick={async () => { if (await copyText(asText)) onCopied(); }}><IconCopy size={14} />{t('hash.copy')}</button>}
        <button className="btn primary" data-testid="entry-hash-start" disabled={!algos.length} onClick={start}>{t('hash.start')}</button>
      </>
    )}>
      <div className="modal-scroll">
        <div className="form-row" style={{ flexWrap: 'wrap', marginBottom: 10 }}>
          {HASHES.map((a) => <label key={a} className="check"><input type="checkbox" data-hash={a} checked={algos.includes(a)} onChange={() => toggle(a)} />{a.toUpperCase()}</label>)}
        </div>
        {rows && (
          <table className="mini-table" data-testid="entry-hash-table">
            <thead><tr><th>{t('hash.file')}</th><th className="num">{t('column.size')}</th><th>{t('hash.algorithms')}</th><th>{t('hash.value')}</th></tr></thead>
            <tbody>
              {rows.flatMap((r) => algos.filter((a) => r.hashes[a]).map((a) => (
                <tr key={`${r.path}-${a}`} data-entry={r.path}>
                  <td title={r.path}>{r.path}</td>
                  <td className="num">{formatSize(r.size)}</td>
                  <td>{a.toUpperCase()}</td>
                  <td className="hash-value" data-testid={`entry-hash-${a}`}>{r.hashes[a]}</td>
                </tr>
              )))}
            </tbody>
          </table>
        )}
      </div>
    </Modal>
  );
}

// ── Save the listing ────────────────────────────────────────────────────────────────────────────
export function ReportDialog({ archiveName, onSave, onClose }) {
  const { t } = useTranslation();
  const [kind, setKind] = useState('html');
  return (
    <Modal size="mid" icon={IconReport} title={t('report.title')} testid="report-dialog" onClose={onClose} foot={(
      <>
        <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
        <button className="btn primary" data-testid="report-save" onClick={() => onSave(kind)}>{t('report.save')}</button>
      </>
    )}>
      <div className="modal-scroll">
        <div className="form-grid">
          <label>{t('report.archive')}</label>
          <span className="path-readonly">{archiveName}</span>
          <label>{t('report.kind')}</label>
          <Segmented testid="report-kind" value={kind} onChange={setKind} options={REPORT_KINDS.map((k) => ({ id: k, label: t(`report.kind_${k}`) }))} />
          <div className="full hint">{t(`report.hint_${kind}`)}</div>
        </div>
      </div>
    </Modal>
  );
}

// ── Keyboard shortcuts ──────────────────────────────────────────────────────────────────────────
export const SHORTCUTS = [
  ['Ctrl+N', 'pack'], ['Ctrl+O', 'open'], ['Ctrl+Shift+N', 'newWindow'], ['Ctrl+W', 'close'], ['Ctrl+E', 'extract'], ['Ctrl+T', 'test'], ['Ctrl+U', 'update'],
  ['Enter', 'view'], ['Alt+Enter', 'info'], ['F2', 'rename'], ['Del', 'delete'], ['Ctrl+A', 'selectAll'], ['Ctrl+I', 'invert'], ['Esc', 'selectNone'],
  ['Ctrl+F', 'filter'], ['Ctrl+Shift+F', 'find'], ['Backspace', 'up'], ['F5', 'refresh'], ['Ctrl+,', 'settings'], ['F1', 'guide'],
];

export function KeysDialog({ onClose }) {
  const { t } = useTranslation();
  return (
    <Modal size="keys" icon={IconKeyboard} title={t('keys.title')} testid="keys-dialog" onClose={onClose} foot={<button className="btn primary" data-testid="keys-close" onClick={onClose}>{t('common.close')}</button>}>
      <div className="keys-columns" data-testid="keys-table">
        {[0, 1, 2].map((col) => {
          const per = Math.ceil(SHORTCUTS.length / 3);
          return (
            <table key={col} className="mini-table keys-table">
              <tbody>
                {SHORTCUTS.slice(col * per, col * per + per).map(([keys, id]) => (
                  <tr key={id} data-key={id}><td><kbd>{keys}</kbd></td><td>{t(`keys.${id}`)}</td></tr>
                ))}
              </tbody>
            </table>
          );
        })}
      </div>
    </Modal>
  );
}
