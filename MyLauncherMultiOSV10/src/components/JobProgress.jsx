// The progress popup of a job (install · update · build · uninstall · a build tool): its stages, a progress bar
// (a percentage when the step reports one — a download — otherwise moving), the current step, the step that
// needs the user (the installer window, an administrator prompt), the last lines of the log, and 취소 / 닫기.
// Desktop: a window of its own (?popup=progress&tab=<job id>); web: a dialog over the page. It follows the job
// by polling (jobs.get + the log tail); after a successful job it closes by itself.
import React, { useEffect, useRef, useState } from 'react';
import { t, useLanguage, jobTitle } from '../lib/i18n';
import { call, windowControl } from '../lib/backend';
import { Icon } from './Icons';
import { Dialog } from '../dialogs/Dialogs';

const ACTIVE = (j) => j && (j.status === 'running' || j.status === 'queued');
const STAGE_ICON = { done: 'check', failed: 'close', running: 'chevronRight', skipped: 'minus', cancelled: 'stop' };

export function JobProgress({ jobId, embedded = false, onClose, autoClose = true }) {
  useLanguage();
  const [job, setJob] = useState(null);
  const [tail, setTail] = useState([]);
  const sinceRef = useRef(0);
  const closeRef = useRef(onClose); closeRef.current = onClose;

  useEffect(() => {
    setJob(null); setTail([]); sinceRef.current = 0;
    if (!jobId) return undefined;
    let alive = true;
    const tick = async () => {
      try {
        const r = await call('jobs.log', { id: jobId, since: sinceRef.current, wait: 0 });
        if (!alive) return;
        sinceRef.current = r.next;
        if (r.job) setJob(r.job);
        if (r.lines.length) setTail((prev) => prev.concat(r.lines.map((l) => l.text)).slice(-7));
      } catch { /* the service is busy: next tick */ }
    };
    tick();
    const id = setInterval(tick, 600);
    return () => { alive = false; clearInterval(id); };
  }, [jobId]);

  const close = () => (embedded ? windowControl('close') : closeRef.current && closeRef.current());
  // A finished job closes by itself after a moment; a failed or cancelled one stays to be read.
  useEffect(() => {
    if (!autoClose || !job || job.status !== 'done') return undefined;
    const id = setTimeout(close, 2500);
    return () => clearTimeout(id);
  }, [job && job.status, autoClose]); // eslint-disable-line react-hooks/exhaustive-deps

  const p = job && job.progress;
  const pct = p && p.value >= 0 ? Math.round(p.value * 100) : -1;
  const active = ACTIVE(job);
  const icon = !job ? 'clock' : job.status === 'done' ? 'check' : job.status === 'failed' ? 'warning' : job.action === 'tool' ? 'wrench' : job.action === 'uninstall' ? 'uninstall' : job.action === 'build' ? 'hammer' : 'packageDown';
  const doneStages = job ? job.stages.filter((s) => s.status === 'done' || s.status === 'skipped').length : 0;
  const overall = job && job.stages.length ? (job.status === 'done' ? 1 : (doneStages + (pct >= 0 ? pct / 100 : 0)) / job.stages.length) : 0;
  return (
    <Dialog title={job ? jobTitle(job) : t('j_title')} icon={icon} embedded={embedded} onClose={close} width={560} nomodal className={`job-progress ${job ? job.status : ''}`}
      footer={(
        <>
          <span className="jp-state">{job ? t(job.cancelling ? 'j_cancelling' : `j_${job.status}`) : ''}{job && job.status === 'running' && job.stages.length ? ` · ${Math.round(overall * 100)}%` : ''}</span>
          <span className="spacer" />
          {active && <button className="btn danger" disabled={!!job.cancelling} onClick={() => call('jobs.cancel', { id: jobId })}>{job.cancelling ? <span className="inst-spinner" /> : <Icon name="stop" size={14} />}{t(job.cancelling ? 'j_cancelling' : 'cancel')}</button>}
          <button className="btn" onClick={close}><Icon name={active ? 'eyeOff' : 'close'} size={14} />{active ? t('jp_hide') : t('close')}</button>
        </>
      )}>
      {!job && <div className="row"><span className="inst-spinner" />{t('j_queued')}</div>}
      {job && (
        <div className="jp">
          <ol className="jp-stages">
            {job.stages.map((s) => (
              <li key={s.id} className={`jp-stage ${s.status}`}>
                <span className="jp-dot">{s.status === 'running' ? <span className="inst-spinner" /> : <Icon name={STAGE_ICON[s.status] || 'circle'} size={12} />}</span>
                <span>{t(`st_${s.id}`)}</span>
              </li>
            ))}
          </ol>
          <div className="jp-current">
            <span className="ellipsis">{job.status === 'failed' ? job.error : job.status === 'done' ? t('j_done') : (p && p.text) || (job.stage ? t(`st_${job.stage}`) : t('j_queued'))}</span>
            {pct >= 0 && active && <span className="jp-pct">{pct}%</span>}
          </div>
          <div className={`prog-bar jp-bar ${active && pct < 0 ? 'indet' : ''} ${job.status}`}>
            <span style={active && pct < 0 ? undefined : { width: `${job.status === 'done' ? 100 : Math.max(0, pct)}%` }} />
          </div>
          {job.stages.length > 1 && (
            <div className="prog-bar jp-overall"><span style={{ width: `${Math.round(overall * 100)}%` }} /></div>
          )}
          {job.userStep && <div className="user-step jp-user"><Icon name="warning" size={15} />{t(`user_${job.userStep.replace('-', '_')}`)}</div>}
          <pre className="jp-log selectable">{tail.join('\n') || ' '}</pre>
        </div>
      )}
    </Dialog>
  );
}

export default JobProgress;
