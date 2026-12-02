// Dialogs drawn in the page: the frame (title bar drags it; `embedded` fills a window of its own), confirm /
// error, 저장소 추가, 프로그램 제거 (with the user-data choice) and 정보.
import React, { useEffect, useRef, useState } from 'react';
import { t, useLanguage, locale } from '../lib/i18n';
import { call, windowControl } from '../lib/backend';
import { Icon } from '../components/Icons';
import { AppIcon } from '../components/AppIcon';
import buildInfo from '../build-info.json';

export function Dialog({ title, icon, onClose, children, footer, className = '', width, embedded = false, nomodal = false }) {
  const ref = useRef(null);
  const [off, setOff] = useState({ x: 0, y: 0 });
  useEffect(() => {
    if (embedded) return undefined;
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose && onClose(); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose, embedded]);
  const drag = (e) => {
    if (embedded || e.button !== 0 || e.target.closest('button')) return;
    const x0 = e.clientX - off.x, y0 = e.clientY - off.y;
    const move = (ev) => setOff({ x: ev.clientX - x0, y: ev.clientY - y0 });
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  const box = (
    <div ref={ref} className={`dlg ${className} ${embedded ? 'embedded' : ''}`} style={embedded ? undefined : { width, transform: `translate(${off.x}px, ${off.y}px)` }} role="dialog" aria-label={title}>
      <div className={`dlg-title ${embedded ? 'drag-region' : ''}`} onMouseDown={drag} data-tauri-drag-region={embedded ? true : undefined}>
        {icon && <span className="dlg-title-icon"><Icon name={icon} size={16} /></span>}
        <span className="dlg-title-text" data-tauri-drag-region={embedded ? true : undefined}>{title}</span>
        <button className="dlg-x" aria-label={t('close')} title={t('close')} onClick={() => (embedded ? windowControl('close') : onClose && onClose())}><Icon name="close" size={16} /></button>
      </div>
      <div className="dlg-body">{children}</div>
      {footer && <div className="dlg-footer">{footer}</div>}
    </div>
  );
  if (embedded) return box;
  return <div className={`dlg-backdrop ${nomodal ? 'nomodal' : ''}`} onMouseDown={(e) => { if (e.target === e.currentTarget && nomodal) onClose && onClose(); }}>{box}</div>;
}

export function MessageDialog({ title, text, detail, kind = 'info', onClose, actions }) {
  useLanguage();
  return (
    <Dialog title={title || (kind === 'error' ? t('err_title') : t('notice'))} icon={kind === 'error' ? 'warning' : 'info'} className={kind} onClose={onClose} width={480}
      footer={actions || <button className="btn primary" autoFocus onClick={onClose}><Icon name="check" size={14} />{t('ok')}</button>}>
      <p className="pre selectable">{text}</p>
      {detail && <pre className="detail">{detail}</pre>}
    </Dialog>
  );
}

export function ConfirmDialog({ title, text, okLabel, danger = false, onOk, onCancel }) {
  useLanguage();
  return (
    <Dialog title={title} icon={danger ? 'warning' : 'info'} className={danger ? 'danger-dlg' : 'info'} onClose={onCancel} width={460}
      footer={<><button className={`btn ${danger ? 'danger' : 'primary'}`} autoFocus onClick={onOk}><Icon name={danger ? 'exit' : 'check'} size={14} />{okLabel || t('ok')}</button><button className="btn" onClick={onCancel}><Icon name="close" size={14} />{t('cancel')}</button></>}>
      <p className="pre">{text}</p>
    </Dialog>
  );
}

export function AddSourceDialog({ onClose, onAdded }) {
  useLanguage();
  const [url, setUrl] = useState('');
  const [branch, setBranch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [parsed, setParsed] = useState(null);
  useEffect(() => {
    let alive = true;
    if (!url.trim()) { setParsed(null); return undefined; }
    call('repo.parse', { url }).then((p) => { if (alive) setParsed(p); }).catch(() => {});
    return () => { alive = false; };
  }, [url]);
  const submit = async () => {
    if (!url.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const src = await call('sources.add', { url: url.trim(), branch: branch.trim() });
      onAdded(src);
    } catch (err) {
      setError(err.message || String(err));
      setBusy(false);
    }
  };
  return (
    <Dialog title={t('add_title')} icon="github" onClose={busy ? undefined : onClose} width={620}
      footer={<><span className="spacer" /><button className="btn primary" disabled={!url.trim() || busy || (url.trim() && parsed === null)} onClick={submit}>{busy ? <span className="inst-spinner" /> : <Icon name="plus" size={14} />} {t('add')}</button><button className="btn" disabled={busy} onClick={onClose}><Icon name="close" size={14} />{t('cancel')}</button></>}>
      <div className="form-grid add-form">
        <label htmlFor="add-url">{t('add_url')}</label>
        <input id="add-url" type="text" autoFocus value={url} placeholder={t('add_url_ph')} disabled={busy} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') submit(); }} />
        <label htmlFor="add-branch">{t('add_branch')}</label>
        <input id="add-branch" type="text" value={branch} placeholder={parsed && parsed.branch ? parsed.branch : 'main'} disabled={busy} onChange={(e) => setBranch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') submit(); }} />
      </div>
      {parsed && <p className="small muted parsed"><Icon name="check" size={12} /> {parsed.owner} / {parsed.repo}{parsed.branch ? ` @ ${parsed.branch}` : ''}{parsed.path ? ` / ${parsed.path}` : ''}</p>}
      <p className="small muted hint">{t('add_hint')}</p>
      {busy && <div className="prog"><div className="muted small">{t('add_busy')}</div><div className="prog-bar indet"><span /></div></div>}
      {error && <p className="danger small pre">{error}</p>}
    </Dialog>
  );
}

const fmtSize = (n) => { if (!n) return ''; const u = ['B', 'KB', 'MB', 'GB']; let i = 0; while (n >= 1024 && i < 3) { n /= 1024; i++; } return `${n.toFixed(n < 10 && i ? 1 : 0)} ${u[i]}`; };

export function UninstallDialog({ app, detail, onOk, onCancel }) {
  useLanguage();
  const [removeData, setRemoveData] = useState(!!(app.settings && app.settings.removeUserData));
  const [remember, setRemember] = useState(false);
  const paths = ((detail && detail.dataPaths) || []).filter((p) => p.exists && p.safe);
  return (
    <Dialog title={t('un_title')} icon="uninstall" className="danger-dlg uninstall-dlg" onClose={onCancel} width={560}
      footer={<><button className="btn danger" autoFocus onClick={() => onOk({ removeData, remember })}><Icon name="uninstall" size={14} /> {t('uninstall_btn')}</button><button className="btn" onClick={onCancel}><Icon name="close" size={14} />{t('cancel')}</button></>}>
      <div className="un-head">
        <AppIcon app={app} size={44} />
        <div>
          <div className="props-name">{app.name}</div>
          <div className="muted small">{app.installed && app.installed.version ? `v${app.installed.version} · ` : ''}{app.installed && (app.installed.location || app.installed.exe)}</div>
        </div>
      </div>
      <p>{t('un_text', { name: app.name })}</p>
      <label className="check strong"><input type="checkbox" checked={removeData} onChange={(e) => setRemoveData(e.target.checked)} />{t('un_data')}</label>
      <div className={`path-list ${removeData ? '' : 'off'}`}>
        {!paths.length && <div className="muted small">{t('un_no_paths')}</div>}
        {paths.map((p) => <div key={p.path} className="path-item" title={p.path}><Icon name="folder" size={14} /><span className="ellipsis mono">{p.path}</span><span className="muted small">{fmtSize(p.size)}</span></div>)}
      </div>
      <label className="check"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />{t('un_remember')}</label>
      {app.installed && app.installed.method !== 'portable' && <p className="small muted"><Icon name="info" size={12} /> {t('un_installer_note')}</p>}
    </Dialog>
  );
}

export function AboutDialog({ info, onClose, embedded = false }) {
  useLanguage();
  return (
    <Dialog title={t('about_title')} icon="info" onClose={onClose} width={600} embedded={embedded} className="about-dlg"
      footer={<button className="btn primary" onClick={() => (embedded ? windowControl('close') : onClose())}><Icon name="close" size={14} />{t('close')}</button>}>
      <div className="about">
        <img src="./icon.svg" alt="" />
        <div className="about-text">
          <div className="about-name">MyLauncher</div>
          <div className="muted">{t('about_desc')}</div>
          <div className="form-grid about-grid">
            <label>{t('about_version')}</label><span>{buildInfo.version}</span>
            <label>{t('about_build')}</label><span>{buildInfo.buildTime ? new Date(buildInfo.buildTime).toLocaleString(locale()) : ''}{buildInfo.gitCommit ? ` (${buildInfo.gitCommit})` : ''}</span>
            {info && <><label>{t('about_host')}</label><span>{info.host} · {info.platform} {info.arch}</span></>}
            {info && <><label>{t('about_config')}</label><span className="selectable ellipsis" title={info.configDir}>{info.configDir}</span></>}
          </div>
          <div className="muted small about-copy">© 2026 SHKWON · MIT</div>
        </div>
      </div>
    </Dialog>
  );
}

/** Notices at the lower right, above the status bar. toast: { id, level, text, actions: [{ label, action }] }. */
export function Toasts({ toasts, onDismiss, onAction }) {
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((x) => (
        <div key={x.id} className={`toast ${x.level || 'info'}`}>
          <Icon name={x.icon || (x.level === 'error' ? 'warning' : x.level === 'ok' ? 'check' : 'bell')} size={16} />
          <span className="toast-text">{x.text}</span>
          {(x.actions || []).map((a) => <button key={a.label} className="btn small-btn" onClick={() => { onAction(a.action); onDismiss(x.id); }}><Icon name={a.icon || 'chevronRight'} size={13} />{a.label}</button>)}
          <button className="icon-btn" aria-label={t('close')} onClick={() => onDismiss(x.id)}><Icon name="close" size={12} /></button>
        </div>
      ))}
    </div>
  );
}
