import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Modal from './Modal.jsx';
import { IconInfo, IconCopy, IconCheck, IconClose } from './Icons.jsx';
import { appInfo, copyText, isDesktop, openExternal } from '../lib/platform.js';
import { formatTable, IMAGE_EXTENSIONS } from '../lib/formats.js';
import { VIDEO_EXTENSIONS } from '../lib/tasks.js';
import buildInfo from '../build-info.json';

const AUTHOR = 'SHKWON(knix008@naver.com)';

// Program information: what it is, which build is running, who made it, the
// files it reads and writes (from the same lists the program works with), and
// the notices the models' licenses ask for ("Powered by Stability AI").
export default function AboutDialog({ open, onClose, health }) {
  const { t } = useTranslation();
  const [info, setInfo] = useState({});
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    setCopied(false);
    appInfo().then(setInfo).catch(() => setInfo({}));
  }, [open]);

  if (!open) return null;

  const built = buildInfo.buildTime ? new Date(buildInfo.buildTime).toLocaleString() : '—';
  const platform = isDesktop ? `${info.platform || ''} ${info.arch || ''}`.trim() : t('about.web');
  const runtime = isDesktop
    ? `Tauri ${info.tauri || '—'} · WebView ${info.webview || '—'}`
    : `Chromium ${info.chrome || '—'}`;
  const engine = health ? `${health.version} · Python ${health.python} · PyTorch ${health.torch || '—'} · ${health.device?.name || '—'}` : '—';

  const rows = [
    [t('about.version'), buildInfo.version || info.version || '—'],
    [t('about.built'), built],
    [t('about.commit'), buildInfo.gitCommit || '—'],
    [t('about.platform'), platform],
    [t('about.runtime'), runtime],
    [t('about.engine'), engine],
    [t('about.license'), 'MIT'],
    [t('about.author'), AUTHOR],
  ];

  const models = [
    ['Stable Fast 3D', 'Stability AI Community License', 'https://huggingface.co/stabilityai/stable-fast-3d'],
    ['SPAR3D', 'Stability AI Community License', 'https://huggingface.co/stabilityai/stable-point-aware-3d'],
    ['TripoSR', 'MIT (Tripo AI & Stability AI)', 'https://huggingface.co/stabilityai/TripoSR'],
    ['TRELLIS', 'MIT (Microsoft)', 'https://huggingface.co/microsoft/TRELLIS-image-large'],
    ['TRELLIS.2', 'MIT (Microsoft)', 'https://huggingface.co/microsoft/TRELLIS.2-4B'],
    ['DINOv3', 'DINOv3 License (Meta)', 'https://ai.meta.com/resources/models-and-libraries/dinov3-license/'],
    ['FLUX.2 klein 4B', 'Apache-2.0 (Black Forest Labs)', 'https://huggingface.co/black-forest-labs/FLUX.2-klein-4B'],
    ['Depth Anything 3', 'Apache-2.0 (ByteDance)', 'https://huggingface.co/depth-anything/DA3-BASE'],
    ['three.js', 'MIT', 'https://threejs.org'],
  ];

  const types = formatTable();
  const dots = (list) => list.map((e) => `.${e}`).join(' ');

  const doCopy = async () => {
    const text = ['MyMeshMaker', ...rows.map(([k, v]) => `${k}: ${v}`), '', ...models.map(([n, l]) => `${n} — ${l}`), '',
      t('about.formats'), ...types.map((f) => `${f.name} (${dots(f.ext)}): ${[t('about.open'), f.save && `${t('about.save')} — ${t(`formats.${f.keeps}`)}`].filter(Boolean).join(', ')}`),
      `${t('about.images')}: ${dots(IMAGE_EXTENSIONS)}`, `${t('about.videos')}: ${dots(VIDEO_EXTENSIONS)}`].join('\n');
    try {
      await copyText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* the info is on screen anyway */ }
  };

  return (
    <Modal
      open
      title={t('about.title')}
      icon={IconInfo}
      onClose={onClose}
      width={1060}
      className="about-modal"
      windowName="about"
      closeLabel={t('about.close')}
      footer={(
        <>
          <button className="btn" onClick={doCopy}>
            {copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
            {t('about.copy')}
          </button>
          <div className="spacer" />
          <button className="btn primary" onClick={onClose} data-autofocus><IconClose size={15} /> {t('about.close')}</button>
        </>
      )}
    >
      <div className="about-hero">
        <img className="about-logo" src="./icon.svg" alt="" width="72" height="72" />
        <div>
          <h3 className="about-name">MyMeshMaker</h3>
          <p className="about-desc">{t('about.desc')}</p>
        </div>
      </div>

      <div className="about-split">
      <div>
      <table className="kv about-kv">
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k}>
              <th>{k}</th>
              <td>
                {k === t('about.author') ? (
                  <button className="linkish" onClick={() => openExternal('mailto:knix008@naver.com').catch(() => {})} title={AUTHOR}>{AUTHOR}</button>
                ) : String(v)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <h4 className="about-formats-title">{t('about.models')}</h4>
      <table className="kv about-formats">
        <tbody>
          {models.map(([name, license, url]) => (
            <tr key={name}>
              <th>{name}</th>
              <td><button className="linkish" onClick={() => openExternal(url)}>{license}</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <h4 className="about-formats-title">{t('about.images')}</h4>
      <p className="about-list">{dots(IMAGE_EXTENSIONS)}</p>
      <h4 className="about-formats-title">{t('about.videos')}</h4>
      <p className="about-list">{dots(VIDEO_EXTENSIONS)}</p>
      </div>
      <div>
        <h4 className="about-formats-title">{t('about.formats')}</h4>
        <table className="about-types">
          <thead>
            <tr><th>{t('about.format')}</th><th>{t('about.ext')}</th><th>{t('about.open')}</th><th>{t('about.save')}</th><th>{t('about.keeps')}</th></tr>
          </thead>
          <tbody>
            {types.map((f) => (
              <tr key={f.id} data-format={f.id}>
                <th>{f.name}</th>
                <td>{dots(f.ext)}</td>
                <td className="ok">{f.open ? '✓' : ''}</td>
                <td className="ok">{f.save ? '✓' : ''}</td>
                <td>{f.keeps ? t(`formats.${f.keeps}`) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </div>
      <p className="capture-note about-powered">Powered by Stability AI · {t('about.notice')}</p>
    </Modal>
  );
}
