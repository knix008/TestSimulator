import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Modal from './Modal.jsx';
import {
  IconAlert, IconCopy, IconCheck, IconDownload, IconUrl, IconText, IconLock,
  IconCancel, IconOpen, IconSave, IconTrash, IconClose,
} from './Icons.jsx';
import { copyText, formatBytes } from '../lib/platform.js';
import { isHttpUrl } from '../lib/view.js';

// ── Error dialog ──────────────────────────────────────────
// Errors are never swallowed: the user sees what the app was doing, the exact
// message, and the full technical detail — all of it copyable in one click so
// it can be pasted into a bug report.
export function ErrorDialog({ error, onClose }) {
  const { t } = useTranslation();
  const [showDetails, setShowDetails] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => { setShowDetails(false); setCopied(false); }, [error]);

  if (!error) return null;

  const contextLabel = error.context ? t(`error.ctx.${error.context}`, error.context) : '';
  const report = [
    `MyEBookReader — ${t('error.title')}`,
    contextLabel ? `${t('error.what')}: ${contextLabel}` : '',
    `${t('error.message')}: ${error.message}`,
    error.file ? `File: ${error.file}` : '',
    `Time: ${new Date(error.at || Date.now()).toISOString()}`,
    error.details ? `\n${t('error.details')}:\n${error.details}` : '',
  ].filter(Boolean).join('\n');

  const doCopy = async () => {
    try {
      await copyText(report);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      // Clipboard denied — select the text so the user can copy it by hand.
      const el = document.getElementById('error-report-text');
      if (el) {
        el.hidden = false;
        el.focus();
        el.select();
      }
      setShowDetails(true);
    }
  };

  return (
    <Modal
      open
      title={t('error.title')}
      icon={IconAlert}
      onClose={onClose}
      width={620}
      className="error-modal"
      closeOnBackdrop={false}
      closeLabel={t('error.close')}
      footer={(
        <>
          <button className="btn" onClick={doCopy} title={t('error.copy')}>
            {copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
            {copied ? t('error.copied') : t('error.copy')}
          </button>
          <div className="spacer" />
          <button className="btn primary" onClick={onClose} data-autofocus><IconClose size={16} />{t('error.close')}</button>
        </>
      )}
    >
      <div className="err-body">
        {contextLabel ? (
          <p className="err-context">{t('error.what')} <strong>{contextLabel}</strong></p>
        ) : null}
        <p className="err-message">{error.message}</p>
        {error.file ? <p className="err-file" title={error.file}>{error.file}</p> : null}

        {error.details ? (
          <>
            <button className="linkish" onClick={() => setShowDetails((v) => !v)}>
              {showDetails ? t('error.hideDetails') : t('error.showDetails')}
            </button>
            {showDetails ? <pre className="err-details">{error.details}</pre> : null}
          </>
        ) : null}

        {/* Fallback for environments where the clipboard API is unavailable. */}
        <textarea id="error-report-text" className="err-fallback" readOnly hidden value={report} />
      </div>
    </Modal>
  );
}

// ── Progress dialog ───────────────────────────────────────
// Shown for anything that can take a while: opening, saving, downloading,
// extracting, searching. Falls back to an indeterminate bar when the total is
// unknown.
export function ProgressDialog({ task, onCancel }) {
  const { t } = useTranslation();
  if (!task) return null;

  const { kind, name, done = 0, total = 0, indeterminate, unit, files, filesTotal, cancelling } = task;
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  const unknown = indeterminate || total <= 0;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={t(`progress.${kind}`, kind)}>
      <div className="modal progress-modal" style={{ '--modal-width': '460px' }}>
        <div className="modal-head">
          <span className="modal-head-icon"><IconDownload size={17} /></span>
          <h2 className="modal-title">{t(`progress.${kind}`, kind)}</h2>
        </div>
        <div className="modal-body">
          {name ? <p className="prog-name" title={name}>{name}</p> : null}
          <div className={`progbar${unknown ? ' indeterminate' : ''}`}>
            <div className="progbar-fill" style={unknown ? undefined : { width: `${pct}%` }} />
          </div>
          <div className="prog-meta">
            <span>{unknown ? '' : `${pct}%`}</span>
            <span>
              {unit === 'count'
                ? t('progress.ofItems', { done, total })
                : (total > 0 ? t('progress.ofBytes', { done: formatBytes(done), total: formatBytes(total) }) : formatBytes(done))}
            </span>
          </div>
          {filesTotal > 0 ? (
            <div className="prog-meta prog-files">
              <span>{t('progress.files', { done: files || 0, total: filesTotal })}</span>
            </div>
          ) : null}
        </div>
        {onCancel ? (
          <div className="modal-foot">
            <div className="spacer" />
            <button className="btn" onClick={onCancel} disabled={!!cancelling}>
              <IconCancel size={16} />{cancelling ? t('progress.cancelling') : t('progress.cancel')}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

// ── Password dialog (File ▸ Password…) ───────────────────
// What Save does about a password. `kind`:
//   'pdf'     the choice is kept and applied by the next Save / Save As
//   'archive' EPUB / CBZ / ZIP — saved right away (Save asks where), with a
//             choice of ZIP encryption
//   'file'    a format with no password of its own: protecting it saves it
//             in a password-protected ZIP (`zipName`)
//   'folder'  a folder of pictures, saved as a ZIP (`zipName`)
// onApply gets { mode: 'keep' | 'none' | 'set', password?, encryption? }.
export function SecurityDialog({
  open, kind = 'pdf', encrypted, protection, zipName = '', onApply, onClose,
}) {
  const { t } = useTranslation();
  const [mode, setMode] = useState('keep');
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [encryption, setEncryption] = useState('aes256');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setMode(protection?.mode || 'keep');
    setPw(protection?.mode === 'set' ? protection.password || '' : '');
    setConfirm(protection?.mode === 'set' ? protection.password || '' : '');
    setEncryption(protection?.encryption === 'zipcrypto' ? 'zipcrypto' : 'aes256');
    setError('');
  }, [open, protection]);

  if (!open) return null;

  const isPdf = kind === 'pdf';
  const locked = !!encrypted && (kind === 'pdf' || kind === 'archive');
  const options = [
    { id: 'keep', label: locked ? t('security.keepLocked') : t('security.keepPlain'), hint: locked ? t('security.keepLockedHint') : t('security.keepPlainHint') },
    ...(locked ? [{ id: 'none', label: t('security.none'), hint: t('security.noneHint') }] : []),
    { id: 'set', label: locked ? t('security.change') : t('security.set'), hint: isPdf ? t('security.setHint') : t('security.setHintFile') },
  ];
  const state = kind === 'pdf' ? (locked ? t('security.stateLocked') : t('security.statePlain'))
    : kind === 'archive' ? (locked ? t('security.stateArchiveLocked') : t('security.stateArchivePlain'))
      : kind === 'folder' ? t('security.stateFolder', { name: zipName })
        : t('security.stateFilePlain', { name: zipName });

  const apply = () => {
    if (mode === 'set') {
      if (!pw) { setError(t('security.empty')); return; }
      if (pw !== confirm) { setError(t('security.mismatch')); return; }
      onApply(isPdf ? { mode, password: pw } : { mode, password: pw, encryption });
      return;
    }
    onApply({ mode });
  };
  const onKey = (e) => { if (e.key === 'Enter') apply(); };

  return (
    <Modal
      open
      title={isPdf ? t('security.title') : t('security.titleFile')}
      icon={IconLock}
      onClose={onClose}
      width={540}
      className="security-modal"
      closeLabel={t('common.cancel')}
      footer={(
        <>
          <div className="spacer" />
          <button className="btn" type="button" onClick={onClose}><IconCancel size={16} />{t('common.cancel')}</button>
          <button className="btn primary" type="button" onClick={apply}><IconCheck size={16} />{isPdf ? t('security.apply') : t('security.save')}</button>
        </>
      )}
    >
      <p className="security-state">{state}</p>
      <div className="security-options" role="radiogroup" aria-label={isPdf ? t('security.title') : t('security.titleFile')}>
        {options.map((opt) => (
          <label key={opt.id} className={`security-option${mode === opt.id ? ' active' : ''}`}>
            <input
              type="radio"
              name="file-security"
              value={opt.id}
              checked={mode === opt.id}
              onChange={() => { setMode(opt.id); setError(''); }}
            />
            <span className="security-option-text">
              <span className="security-option-label">{opt.label}</span>
              <span className="security-option-hint">{opt.hint}</span>
            </span>
          </label>
        ))}
      </div>
      {mode === 'set' ? (
        <>
          <div className="security-fields">
            <label className="field">
              <span className="field-label">{t('security.password')}</span>
              <input
                data-autofocus
                className="input"
                type="password"
                autoComplete="new-password"
                value={pw}
                onChange={(e) => { setPw(e.target.value); setError(''); }}
                onKeyDown={onKey}
              />
            </label>
            <label className="field">
              <span className="field-label">{t('security.confirm')}</span>
              <input
                className="input"
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => { setConfirm(e.target.value); setError(''); }}
                onKeyDown={onKey}
              />
            </label>
          </div>
          {!isPdf ? (
            <div className="security-encryption" role="radiogroup" aria-label={t('security.encryption')}>
              <span className="field-label">{t('security.encryption')}</span>
              {['aes256', 'zipcrypto'].map((id) => (
                <label key={id}>
                  <input
                    type="radio"
                    name="zip-encryption"
                    value={id}
                    checked={encryption === id}
                    onChange={() => setEncryption(id)}
                  />
                  <span>{t(`security.${id}`)}</span>
                </label>
              ))}
            </div>
          ) : null}
        </>
      ) : null}
      <p className="hint security-note">{isPdf ? t('security.note') : t('security.noteFile')}</p>
      {error ? <p className="field-error" role="alert">{error}</p> : null}
    </Modal>
  );
}

// ── Prompt dialog (URL / password) ────────────────────────
// `label` overrides the password field's label (an archive's name).
export function PromptDialog({ open, kind, error, label: labelOverride = '', onSubmit, onClose }) {
  const { t } = useTranslation();
  const [value, setValue] = useState('');
  const [localError, setLocalError] = useState('');

  useEffect(() => { if (open) { setValue(''); setLocalError(''); } }, [open, kind]);

  if (!open) return null;
  const isUrl = kind === 'url';
  const isComment = kind === 'comment';

  const submit = () => {
    // A password is taken exactly as typed: spaces can be part of it.
    if (kind === 'password') {
      if (!value) return;
      onSubmit(value);
      return;
    }
    const v = value.trim();
    if (isUrl && !isHttpUrl(v)) { setLocalError(t('url.invalid')); return; }
    if (!v) return;
    onSubmit(v);
  };

  const title = isUrl ? t('url.title') : isComment ? t('comment.title') : t('password.title');
  const label = isUrl ? t('url.label') : isComment ? t('comment.label') : (labelOverride || t('password.label'));
  const action = isUrl ? t('url.open') : isComment ? t('comment.ok') : t('password.ok');

  return (
    <Modal
      open
      title={title}
      icon={isUrl ? IconUrl : kind === 'password' ? IconLock : IconText}
      onClose={onClose}
      width={520}
      className="prompt-modal"
      closeLabel={t('common.cancel')}
      footer={(
        <>
          <div className="spacer" />
          <button className="btn" onClick={onClose}><IconCancel size={16} />{t('common.cancel')}</button>
          <button className="btn primary" onClick={submit}>{kind === 'url' ? <IconOpen size={16} /> : <IconCheck size={16} />}{action}</button>
        </>
      )}
    >
      <label className="field">
        <span className="field-label">{label}</span>
        {isComment ? (
          <textarea
            data-autofocus
            className="input"
            rows={4}
            value={value}
            placeholder={t('comment.placeholder')}
            onChange={(e) => { setValue(e.target.value); setLocalError(''); }}
          />
        ) : (
          <input
            data-autofocus
            className="input"
            type={isUrl ? 'url' : 'password'}
            value={value}
            placeholder={isUrl ? t('url.placeholder') : ''}
            onChange={(e) => { setValue(e.target.value); setLocalError(''); }}
            onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
          />
        )}
      </label>
      {(localError || error) ? <p className="field-error">{localError || error}</p> : null}
    </Modal>
  );
}

// ── Document properties ───────────────────────────────────
export function PropertiesDialog({ open, doc, onClose }) {
  const { t } = useTranslation();
  if (!open || !doc) return null;

  const rows = [
    [t('props.file'), doc.name],
    [t('props.path'), doc.path || '—'],
    [t('props.pages'), doc.numPages],
    [t('props.fileSize'), formatBytes(doc.size)],
    [t('props.docTitle'), doc.info?.title],
    [t('props.author'), doc.info?.author],
    [t('props.subject'), doc.info?.subject],
    [t('props.keywords'), doc.info?.keywords],
    [t('props.format'), doc.info?.format],
    [t('props.publisher'), doc.info?.publisher],
    [t('props.language'), doc.info?.language],
    [t('props.creator'), doc.info?.creator],
    [t('props.producer'), doc.info?.producer],
    [t('props.created'), doc.info?.creationDate],
    [t('props.modified'), doc.info?.modDate],
    [t('props.pdfVersion'), doc.info?.version],
  ].filter(([, v]) => v !== undefined && v !== null && v !== '');

  return (
    <Modal open title={t('props.title')} icon={IconText} onClose={onClose} width={600} className="props-modal"
      closeLabel={t('common.ok')}
      footer={(<><div className="spacer" /><button className="btn primary" onClick={onClose} data-autofocus><IconCheck size={16} />{t('common.ok')}</button></>)}
    >
      <table className="kv">
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k}><th>{k}</th><td>{String(v)}</td></tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}

// Asked before quitting (or replacing the open document) when bookmarks,
// comments or other workspace edits have not been written to a .pdfvw file.
export function UnsavedDialog({ open, onSave, onDiscard, onCancel }) {
  const { t } = useTranslation();
  if (!open) return null;
  return (
    <Modal
      open
      title={t('unsaved.title')}
      icon={IconAlert}
      onClose={onCancel}
      width={480}
      className="unsaved-modal"
      closeOnBackdrop={false}
      closeLabel={t('common.cancel')}
      footer={(
        <>
          <button className="btn" type="button" onClick={onDiscard}><IconTrash size={16} />{t('unsaved.discard')}</button>
          <div className="spacer" />
          <button className="btn" type="button" onClick={onCancel}><IconCancel size={16} />{t('common.cancel')}</button>
          <button className="btn primary" type="button" onClick={onSave} data-autofocus>
            <IconSave size={16} />{t('common.save')}
          </button>
        </>
      )}
    >
      <p className="unsaved-message">{t('unsaved.message')}</p>
    </Modal>
  );
}
