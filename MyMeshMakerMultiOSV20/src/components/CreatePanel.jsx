import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Section, SelectField, RangeField, Seg } from './Form.jsx';
import {
  IconImage, IconOpen, IconWand, IconText, IconVideo, IconPhotos, IconSave, IconPencil, IconTrash, IconClose, IconPlus, IconAlert,
} from './Icons.jsx';
import { CREATE_MODES, MIN_PHOTOS } from '../lib/tasks.js';
import { formatBytes } from '../lib/platform.js';

const MODE_ICONS = { image: IconImage, text: IconText, video: IconVideo, photos: IconPhotos };

const FALLBACK = {
  styles: ['none', 'realistic', 'cartoon', 'low-poly', 'clay', 'voxel', 'anime', 'sculpture', 'toy', 'metal', 'wood'],
  poses: ['none', 'a-pose', 't-pose'],
  aspects: ['1:1', '3:4', '4:3', '9:16', '16:9', '2:3', '3:2'],
};

// The input picture, or — for one the web view cannot draw (TIFF) — a note
// that it is there and will still be converted (the engine reads it).
function InputPreview({ image, t }) {
  const [broken, setBroken] = useState('');
  if (broken === image.url) {
    return (
      <div className="input-nopreview" data-no-preview>
        <IconImage size={28} />
        <span>{t('left.noPreview')}</span>
      </div>
    );
  }
  return <img src={image.url} alt={image.name} className="checker" onError={() => setBroken(image.url)} />;
}

// What the engine can say about the graphics memory before a conversion.
export function MemoryNote({ health, t }) {
  const gpu = health?.gpuMemory;
  if (!gpu) return null;
  return (
    <p className="panel-note memory-note" title={t('make.memoryCheck')}>
      {t('make.memory', { free: gpu.free.toFixed(1), total: gpu.total.toFixed(1) })}
    </p>
  );
}

function FirstUse({ tool, t }) {
  if (!tool || tool.installed || !tool.download) return null;
  return <p className="panel-note warn">{t('make.firstUse', { gb: (tool.download / 1e9).toFixed(1) })}</p>;
}

function VideoInput({ video, make, setMake, onOpenVideo, t }) {
  const ref = useRef(null);
  const [length, setLength] = useState(0);
  const [broken, setBroken] = useState(false);
  useEffect(() => { setLength(0); setBroken(false); }, [video?.url]);
  if (!video) {
    return (
      <button className="input-empty" onClick={onOpenVideo} title={t('make.chooseVideo')} data-video-empty>
        <IconVideo size={34} />
        <span>{t('make.noVideo')}</span>
        <small>{t('make.videoHint')}</small>
      </button>
    );
  }
  const seek = (at) => { if (ref.current && Number.isFinite(at)) ref.current.currentTime = at; };
  const end = make.end > 0 ? Math.min(make.end, length || make.end) : length;
  return (
    <>
      <figure className="input-figure">
        {broken ? (
          <div className="input-nopreview"><IconVideo size={28} /><span>{t('make.noVideoPreview')}</span></div>
        ) : (
          <video ref={ref} src={video.url} className="input-video" controls muted playsInline preload="metadata"
            onLoadedMetadata={(e) => setLength(Number.isFinite(e.target.duration) ? e.target.duration : 0)}
            onError={() => setBroken(true)} />
        )}
        <figcaption title={video.path || video.name}>
          <strong>{video.name}</strong>
          <span>{length ? `${length.toFixed(1)} s · ` : ''}{formatBytes(video.size || 0)}</span>
        </figcaption>
      </figure>
      {length > 0.5 ? (
        <>
          <RangeField label={t('make.from')} unit="s" min={0} max={Math.floor(length * 10) / 10} step={0.1} value={Math.min(make.start, length)}
            onChange={(v) => { setMake({ start: Math.min(v, Math.max(0, end - 0.5)) }); seek(v); }} />
          <RangeField label={t('make.to')} unit="s" min={0} max={Math.floor(length * 10) / 10} step={0.1} value={Math.floor(end * 10) / 10}
            onChange={(v) => { setMake({ end: v >= Math.floor(length * 10) / 10 ? 0 : Math.max(v, make.start + 0.5) }); seek(v); }} />
        </>
      ) : null}
    </>
  );
}

function PhotosInput({ photos, onAddPhotos, onRemovePhoto, onClearPhotos, t }) {
  if (!photos.length) {
    return (
      <button className="input-empty" onClick={onAddPhotos} title={t('make.choosePhotos')} data-photos-empty>
        <IconPhotos size={34} />
        <span>{t('make.noPhotos')}</span>
        <small>{t('make.photosHint')}</small>
      </button>
    );
  }
  return (
    <>
      <ul className="photo-grid" aria-label={t('make.photosCount', { n: photos.length })}>
        {photos.map((p) => (
          <li key={p.id}>
            <img src={p.url} alt={p.name} title={p.name} />
            <button className="icon-btn" onClick={() => onRemovePhoto(p.id)} title={t('make.removePhoto')} aria-label={t('make.removePhoto')}><IconClose size={11} /></button>
          </li>
        ))}
      </ul>
      <p className="panel-note">
        {t('make.photosCount', { n: photos.length })}
        {photos.length < MIN_PHOTOS ? ` — ${t('make.needPhotos', { n: MIN_PHOTOS })}` : ''}
      </p>
      <div className="btn-pair">
        <button className="btn small" onClick={onAddPhotos}><IconPlus size={14} /> {t('make.addPhotos')}</button>
        <button className="btn small" onClick={onClearPhotos}><IconTrash size={14} /> {t('make.clearPhotos')}</button>
      </div>
    </>
  );
}

function FilmingTips({ t }) {
  return (
    <details className="film-tips">
      <summary>{t('make.tips')}</summary>
      <ul><li>{t('make.tip1')}</li><li>{t('make.tip2')}</li><li>{t('make.tip3')}</li></ul>
    </details>
  );
}

// The top of the left panel: what to make the 3D model from — a picture,
// words, a video or several photos — and the options of that way.
export default function CreatePanel({
  settings, onSettings, health, info, image, video, photos, pictures, busy,
  onOpenImage, onOpenVideo, onAddPhotos, onRemovePhoto, onClearPhotos, onMake, onDraw, onEditPicture, onUsePicture, onSavePicture, onImageMenu,
}) {
  const { t } = useTranslation();
  const { make } = settings;
  const setMake = (p) => onSettings((s) => ({ ...s, make: { ...s.make, ...p } }));
  const [editing, setEditing] = useState(false);
  const [change, setChange] = useState('');
  const mode = CREATE_MODES.includes(make.mode) ? make.mode : 'image';
  const online = !!health && settings.backend !== 'stability';
  const styles = info?.styles || FALLBACK.styles;
  const poses = info?.poses || FALLBACK.poses;
  const aspects = info?.aspects || FALLBACK.aspects;
  const choices = useMemo(() => ({
    styles: styles.map((v) => ({ value: v, label: t(`make.styles.${v}`, v) })),
    poses: poses.map((v) => ({ value: v, label: t(`make.poses.${v}`, v) })),
  }), [styles, poses, t]);
  const words = make.prompt.trim();
  const ready = {
    image: !!image, text: !!words && online, video: !!video && online, photos: photos.length >= MIN_PHOTOS && online,
  }[mode];

  return (
    <Section title={t('make.title')}>
      <div className="mode-tabs" role="tablist" aria-label={t('make.title')}>
        {CREATE_MODES.map((id) => {
          const Icon = MODE_ICONS[id];
          return (
            <button key={id} role="tab" aria-selected={mode === id} className={`mode-tab${mode === id ? ' active' : ''}`} onClick={() => setMake({ mode: id })}
              title={t(`make.modeTip.${id}`)} data-mode={id}>
              <Icon size={19} /><span>{t(`make.mode.${id}`)}</span>
            </button>
          );
        })}
      </div>

      {mode === 'image' ? (
        <>
          {image ? (
            <figure className="input-figure" onContextMenu={(e) => { e.preventDefault(); onImageMenu?.(e.clientX, e.clientY); }}>
              <InputPreview image={image} t={t} />
              <figcaption title={image.path || image.name}>
                <strong>{image.name}</strong>
                <span>{image.width && image.height ? `${image.width} × ${image.height} px · ` : ''}{formatBytes(image.size || 0)}</span>
              </figcaption>
            </figure>
          ) : (
            <button className="input-empty" onClick={onOpenImage} title={t('tip.openImage')} onContextMenu={(e) => { e.preventDefault(); onImageMenu?.(e.clientX, e.clientY); }}>
              <IconImage size={34} />
              <span>{t('left.noImage')}</span>
              <small>{t('left.dropHint')}</small>
            </button>
          )}
          <div className="btn-pair">
            <button className="btn small" onClick={onOpenImage}><IconOpen size={14} /> {t('left.choose')}</button>
            <button className="btn small" onClick={() => setEditing((v) => !v)} disabled={!image || !online} aria-expanded={editing} data-edit-picture><IconPencil size={14} /> {t('make.editPicture')}</button>
          </div>
          {editing && image ? (
            <div className="edit-picture">
              <textarea className="input" rows={2} value={change} maxLength={800} placeholder={t('make.editHint')} aria-label={t('make.editPicture')} onChange={(e) => setChange(e.target.value)} />
              <FirstUse tool={info?.tools?.image} t={t} />
              <button className="btn small" disabled={busy || !change.trim()} onClick={() => onEditPicture(change.trim())}><IconPencil size={14} /> {t('make.editGo')}</button>
            </div>
          ) : null}
        </>
      ) : null}

      {mode === 'text' ? (
        <>
          <label className="field">
            <span className="field-label">{t('make.prompt')}</span>
            <textarea className="input" rows={4} maxLength={800} value={make.prompt} placeholder={t('make.promptHint')} onChange={(e) => setMake({ prompt: e.target.value })} data-prompt />
          </label>
          <div className="field-pair">
            <SelectField label={t('make.style')} value={make.style} options={choices.styles} onChange={(v) => setMake({ style: v })} />
            <SelectField label={t('make.pose')} value={make.pose} options={choices.poses} onChange={(v) => setMake({ pose: v })} />
            <SelectField label={t('make.aspect')} value={make.aspect} options={aspects.map((v) => ({ value: v, label: v }))} onChange={(v) => setMake({ aspect: v })} />
            <SelectField label={t('make.count')} value={make.count} options={[1, 2, 3, 4].map((v) => ({ value: v, label: String(v) }))} onChange={(v) => setMake({ count: Number(v) })} />
          </div>
          <FirstUse tool={info?.tools?.image} t={t} />
        </>
      ) : null}

      {mode === 'video' ? <VideoInput video={video} make={make} setMake={setMake} onOpenVideo={onOpenVideo} t={t} /> : null}
      {mode === 'photos' ? <PhotosInput photos={photos} onAddPhotos={onAddPhotos} onRemovePhoto={onRemovePhoto} onClearPhotos={onClearPhotos} t={t} /> : null}
      {mode === 'video' || mode === 'photos' ? (
        <>
          <RangeField label={t('make.frames')} tip={t('make.framesTip')} min={6} max={60} step={1} value={make.frames} onChange={(v) => setMake({ frames: v })} />
          <SelectField label={t('make.detail')} value={make.detail} options={[128, 192, 256, 320, 384].map((v) => ({ value: v, label: String(v) }))} onChange={(v) => setMake({ detail: Number(v) })} />
          <Seg label={t('make.turntable')} value={make.turntable} onChange={(v) => setMake({ turntable: v })}
            options={['auto', 'on', 'off'].map((v) => ({ value: v, label: t(`make.turntableChoice.${v}`), tip: t('make.turntableTip') }))} />
          <FilmingTips t={t} />
          <FirstUse tool={info?.tools?.views} t={t} />
          {video && mode === 'video' ? <button className="btn small" onClick={onOpenVideo}><IconOpen size={14} /> {t('make.chooseVideo')}</button> : null}
        </>
      ) : null}

      {!online && mode !== 'image' ? <p className="panel-note warn"><IconAlert size={13} /> {t('make.engineOnly')}</p> : null}
      <MemoryNote health={health} t={t} />
      <div className={mode === 'text' ? 'btn-pair' : 'btn-one'}>
        {mode === 'text' ? <button className="btn" onClick={onDraw} disabled={busy || !ready} data-draw><IconImage size={15} /> {t('make.pictureOnly')}</button> : null}
        <button className="btn primary" onClick={onMake} disabled={busy || !ready} data-make><IconWand size={15} /> {t('make.make3d')}</button>
      </div>

      {pictures.length && (mode === 'text' || mode === 'image') ? (
        <div className="made-pictures">
          <span className="field-label">{t('make.pictures')}</span>
          <ul className="picture-grid">
            {pictures.map((p) => (
              <li key={p.id}>
                <button onClick={() => onUsePicture(p)} title={t('make.usePicture')}><img src={p.url} alt={p.name} /></button>
                <button className="icon-btn" onClick={() => onSavePicture(p)} title={t('make.savePicture')} aria-label={t('make.savePicture')}><IconSave size={12} /></button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Section>
  );
}
