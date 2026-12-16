import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Modal from './Modal.jsx';
import {
  IconExport, IconCancel, IconGuide, IconPdf, IconPageSingle, IconOutline, IconGallery, IconUrl, IconEdit, IconText,
  IconImage, IconSparkles,
} from './Icons.jsx';
import { exportTargetsFor, contentChoices, drawsPages, exportTarget, exportFileName } from '../lib/export/targets.js';

const ICONS = {
  epub: IconGuide, pdf: IconPdf, mobi: IconPageSingle, fb2: IconOutline,
  cbz: IconGallery, html: IconUrl, md: IconEdit, txt: IconText,
};

// File ▸ Export…: the format, and what the format leaves to choose. The
// window to save in opens afterwards, so nothing is written from here.
// onExport gets { format, content, quality }.
export default function ExportDialog({ open, doc, fileName = '', onExport, onClose }) {
  const { t } = useTranslation();
  const [format, setFormat] = useState('epub');
  const [content, setContent] = useState('text');
  const [quality, setQuality] = useState('standard');

  // Another book may not offer what the last one was exported to.
  useEffect(() => {
    if (!open) return;
    const ids = exportTargetsFor(doc).map((x) => x.id);
    setFormat((f) => (ids.includes(f) ? f : ids[0] || ''));
    // A scan's recognised text is rough; its pages are what it is read by.
    setContent(doc?.format === 'djvu' ? 'pictures' : 'text');
  }, [open, doc]);

  if (!open || !doc) return null;

  const targets = exportTargetsFor(doc);
  const target = exportTarget(format) && targets.some((x) => x.id === format) ? exportTarget(format) : targets[0];
  if (!target) return null;
  const choices = contentChoices(doc, target.id);
  const chosen = choices.includes(content) ? content : choices[0];
  const submit = () => onExport({ format: target.id, content: chosen, quality });

  const segment = (id, label, value, onPick, options) => (
    <div className="field" data-export-field={id}>
      <span className="field-label">{label}</span>
      <div className="row seg-row seg-fill" role="radiogroup" aria-label={label}>
        {options.map(({ value: v, icon: Icon, label: text, tip }) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={value === v}
            className={`btn seg${value === v ? ' active' : ''}`}
            onClick={() => onPick(v)}
            title={tip}
          >
            <Icon size={15} />{text}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <Modal
      open
      title={t('export.title')}
      icon={IconExport}
      onClose={onClose}
      width={600}
      className="export-modal"
      closeLabel={t('common.cancel')}
      footer={(
        <>
          <div className="spacer" />
          <button className="btn" type="button" onClick={onClose}><IconCancel size={16} />{t('common.cancel')}</button>
          <button className="btn primary" type="button" onClick={submit} data-autofocus>
            <IconExport size={16} />{t('export.export')}
          </button>
        </>
      )}
    >
      <p className="export-file" title={fileName}>{t('export.intro', { name: exportFileName(fileName, target.ext) })}</p>
      <div className="export-formats" role="radiogroup" aria-label={t('export.format')}>
        {targets.map((x) => {
          const Icon = ICONS[x.id];
          const on = x.id === target.id;
          return (
            <button
              key={x.id}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={x.label}
              className={`export-format${on ? ' active' : ''}`}
              data-export-format={x.id}
              onClick={() => setFormat(x.id)}
              onDoubleClick={submit}
            >
              <Icon size={20} />
              <span className="export-format-text">
                <span className="export-format-label">{x.label}</span>
                <span className="export-format-hint">{t(`export.hint.${x.id}`)}</span>
              </span>
            </button>
          );
        })}
      </div>

      {choices.length > 1 ? segment('content', t('export.content'), chosen, setContent, [
        { value: 'text', icon: IconText, label: t('export.text'), tip: t('export.textTip') },
        { value: 'pictures', icon: IconImage, label: t('export.pictures'), tip: t('export.picturesTip') },
      ]) : null}
      {drawsPages(doc, target.id, chosen) ? segment('quality', t('export.quality'), quality, setQuality, [
        { value: 'standard', icon: IconImage, label: t('export.standard'), tip: t('export.standardTip') },
        { value: 'high', icon: IconSparkles, label: t('export.high'), tip: t('export.highTip') },
      ]) : null}
      <p className="export-note">{t(target.id === 'pdf' ? 'export.notePdf' : 'export.note')}</p>
    </Modal>
  );
}
