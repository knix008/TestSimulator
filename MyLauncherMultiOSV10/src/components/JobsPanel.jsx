// The bottom panel, between the two side panels: the jobs (queued · running · finished) on the left, the log of the chosen one on the right,
// followed live (long poll of jobs.log). The splitter above it sets its height; folded it keeps only its header.
import React, { useEffect, useRef, useState } from 'react';
import { t, useLanguage, jobTitle } from '../lib/i18n';
import { call, writeClipboard } from '../lib/backend';
import { Icon } from './Icons';
import { lineKind } from '../lib/logline';
import { CollapseButton } from './PanelRail';

const STATUS_ICON = { queued: 'clock', running: 'refresh', done: 'check', failed: 'warning', cancelled: 'stop' };
// 24-hour HH:MM:SS: every time is equally wide, so the log's times and texts stand in columns.
const hms = (ms) => (ms ? new Date(ms).toTimeString().slice(0, 8) : '');

export function JobsPanel({ jobs, jobId, onPick, collapsed, height, onAction, onResize, onResizeEnd }) {
  useLanguage();
  const [lines, setLines] = useState([]);
  const [follow, setFollow] = useState(true);
  const outRef = useRef(null);
  const job = jobs.find((j) => j.id === jobId) || null;

  useEffect(() => {
    setLines([]);
    if (!jobId || collapsed) return undefined;
    let alive = true;
    let since = 0;
    (async () => {
      while (alive) {
        try {
          const r = await call('jobs.log', { id: jobId, since, wait: 25000 });
          if (!alive) return;
          if (r.lines.length) setLines((prev) => { const next = prev.concat(r.lines); return next.length > 6000 ? next.slice(next.length - 6000) : next; });
          since = r.next;
          if (r.status !== 'running' && r.status !== 'queued' && !r.lines.length) return;
        } catch { await new Promise((res) => setTimeout(res, 1500)); }
      }
    })();
    return () => { alive = false; };
  }, [jobId, collapsed]);

  useEffect(() => { if (follow && outRef.current) outRef.current.scrollTop = outRef.current.scrollHeight; }, [lines, follow]);

  const startDrag = (e) => {
    e.preventDefault();
    const y0 = e.clientY;
    const h0 = height;
    document.body.classList.add('dragging-y');
    let last = h0;
    const move = (ev) => { last = Math.max(90, Math.min(window.innerHeight - 240, h0 - (ev.clientY - y0))); onResize(last); };
    const up = () => { if (onResizeEnd) onResizeEnd(last); document.body.classList.remove('dragging-y'); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const running = jobs.filter((j) => j.status === 'running' || j.status === 'queued').length;
  return (
    <div className={`term-panel jobs-panel ${collapsed ? 'collapsed' : ''}`} style={collapsed ? undefined : { height }}>
      {!collapsed && <div className="h-splitter" onMouseDown={startDrag} />}
      <div className="term-head">
        <span className="panel-title"><Icon name="hammer" size={14} />{t('j_title')}</span>
        {running > 0 && <span className="panel-badge">{running}</span>}
        {job && <span className="muted small ellipsis job-head-title">{jobTitle(job)} — {t(`j_${job.status}`)}</span>}
        <span className="spacer" />
        {job && !collapsed && (
          <>
            <label className="check small"><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />{t('follow')}</label>
            <button className="icon-btn" title={t('copy_log')} onClick={() => writeClipboard(lines.map((l) => l.text).join('\n'))}><Icon name="copy" size={14} /></button>
            <button className="icon-btn" title={t('open_log')} onClick={() => onAction({ id: 'openPath', path: job.logFile })}><Icon name="fileText" size={14} /></button>
            {(job.status === 'running' || job.status === 'queued') && <button className="icon-btn tb-stop" title={t('cancel_job')} onClick={() => onAction({ id: 'cancelJobId', jobId: job.id })}><Icon name="stopFill" size={14} /></button>}
          </>
        )}
        <button className="icon-btn" title={t('j_clear')} onClick={() => onAction('clearJobs')}><Icon name="trash" size={14} /></button>
        <CollapseButton side="bottom" collapsed={collapsed} onClick={() => onAction('panel:bottom')} />
      </div>
      {!collapsed && (
        <div className="jobs-body">
          <div className="jobs-list">
            {!jobs.length && <div className="sb-empty small">{t('j_empty')}</div>}
            {jobs.map((j) => (
              <button key={j.id} className={`job-row ${j.status} ${j.id === jobId ? 'active' : ''}`} onClick={() => onPick(j.id)} title={j.error || jobTitle(j)}>
                <Icon name={STATUS_ICON[j.status] || 'clock'} size={14} className={j.status === 'running' ? 'spin' : ''} />
                <span className="job-main">
                  <span className="ellipsis">{jobTitle(j)}</span>
                  <span className="job-sub ellipsis">
                    {j.status === 'running'
                      ? `${j.cancelling ? t('j_cancelling') + ' · ' : ''}${t(`st_${j.stage || 'tools'}`)}${j.progress && j.progress.text ? ` · ${j.progress.text}` : ''}`
                      : `${t(`j_${j.status}`)} · ${hms(j.endedAt || j.queuedAt)}${j.error ? ` · ${j.error}` : ''}`}
                  </span>
                </span>
                {j.status === 'running' && j.progress && j.progress.value >= 0 && <span className="job-pct">{Math.round(j.progress.value * 100)}%</span>}
              </button>
            ))}
          </div>
          <div className="jobs-log">
            {job && (
              <div className="job-stages bar">
                {(job.stages || []).map((st) => <span key={st.id} className={`stage ${st.status}`}><Icon name={st.status === 'done' ? 'check' : st.status === 'failed' ? 'close' : st.status === 'running' ? 'chevronRight' : 'circle'} size={11} />{t(`st_${st.id}`)}</span>)}
                {job.userStep && <span className="user-step"><Icon name="warning" size={13} />{t(`user_${job.userStep.replace('-', '_')}`)}</span>}
              </div>
            )}
            <pre className="log-out selectable" ref={outRef} onScroll={(e) => { const el = e.currentTarget; const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 8; if (atEnd !== follow) setFollow(atEnd); }}>
              {!job && <span className="muted">{t('j_select')}</span>}
              {lines.map((l) => <div key={l.n} className={`log-line ${l.stream === 'err' ? 'log-error' : ''} ${/^\$ /.test(l.text) ? 'log-cmd' : ''} ${/^(✔|──)/.test(l.text) ? 'log-ok' : ''}`}><span className="log-time">{hms(l.t)}</span><span className="log-text">{l.text}</span></div>)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}

export default JobsPanel;
