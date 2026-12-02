// Status bar: a transient message on the left; on the right the counts (repositories · programs · installed),
// the updates / new programs (buttons to their views), the running job with its progress, the last and the
// next update check. The size grip (desktop) resizes the frameless window.
import React, { useEffect, useRef, useState } from 'react';
import { t, useLanguage, locale, jobTitle } from '../lib/i18n';
import { isDesktop, getWindowSize, setWindowSize } from '../lib/backend';
import { Icon } from './Icons';

export function SizeGrip() {
  const start = useRef(null);
  const onDown = async (e) => {
    e.preventDefault();
    const [w, h] = await getWindowSize();
    start.current = { x: e.screenX, y: e.screenY, w, h };
    const move = (ev) => { if (start.current) setWindowSize(start.current.w + (ev.screenX - start.current.x), start.current.h + (ev.screenY - start.current.y)); };
    const up = () => { start.current = null; window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  return (
    <span className="size-grip" title={t('win_resize')} onMouseDown={onDown}>
      <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor"><circle cx="10" cy="2" r="1.2" /><circle cx="6" cy="6" r="1.2" /><circle cx="10" cy="6" r="1.2" /><circle cx="2" cy="10" r="1.2" /><circle cx="6" cy="10" r="1.2" /><circle cx="10" cy="10" r="1.2" /></svg>
    </span>
  );
}

const hhmm = (ms) => (ms ? new Date(ms).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) : '');

export function StatusBar({ message, status, counts, job, checking, onAction }) {
  useLanguage();
  const [flash, setFlash] = useState(false);
  useEffect(() => { if (!message) return undefined; setFlash(true); const id = setTimeout(() => setFlash(false), 600); return () => clearTimeout(id); }, [message]);
  const pct = job && job.progress && job.progress.value >= 0 ? Math.round(job.progress.value * 100) : -1;
  return (
    <div className={`statusbar ${isDesktop ? 'has-grip' : ''}`}>
      <span className={`status-text ellipsis ${flash ? 'flash' : ''}`}>{message || t('ready')}</span>
      {job && (
        <button className="st-btn st-job" title={jobTitle(job)} onClick={() => onAction('showJobs')}>
          <span className="inst-spinner" />
          <span className="ellipsis st-job-text">{jobTitle(job)}{job.progress && job.progress.text ? ` — ${job.progress.text}` : ''}</span>
          {pct >= 0 && <span className="st-prog"><span style={{ width: `${pct}%` }} /></span>}
        </button>
      )}
      <span className="st-field muted">{t('s_counts', { s: status.sources || 0, a: counts.all || 0, i: counts.installed || 0 })}</span>
      {counts.updates > 0 && <button className="st-btn st-accent" onClick={() => onAction('view:updates')}><Icon name="update" size={13} />{t('s_updates', { n: counts.updates })}</button>}
      {counts.isNew > 0 && <button className="st-btn st-new" onClick={() => onAction('view:new')}><Icon name="sparkle" size={13} />{t('s_new', { n: counts.isNew })}</button>}
      <button className="st-btn" title={status.lastError || ''} onClick={() => onAction('checkAll')}>
        <Icon name="clock" size={13} />
        {checking ? t('s_checking') : status.lastCheck ? t('s_last', { time: hhmm(status.lastCheck) }) : t('s_never')}
        {!checking && status.nextCheck ? ` · ${t('s_next', { time: hhmm(status.nextCheck) })}` : ''}
        {status.lastError ? <Icon name="warning" size={13} className="danger" /> : null}
      </button>
      {isDesktop && <SizeGrip />}
    </div>
  );
}

export default StatusBar;
