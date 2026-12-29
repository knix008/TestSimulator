import React from 'react';
import { useTranslation } from 'react-i18next';
import { IconPlay, IconPause } from './Icons.jsx';

// Under the 3D view while the model has motions: which one, play / pause and
// how fast.
export default function AnimationBar({ clips, state, onChange }) {
  const { t } = useTranslation();
  if (!clips?.length) return null;
  return (
    <div className="anim-bar" role="group" aria-label={t('anim.clip')}>
      <button className="icon-btn" onClick={() => onChange({ playing: !state.playing })} title={t(state.playing ? 'anim.pause' : 'anim.play')} aria-label={t(state.playing ? 'anim.pause' : 'anim.play')} data-anim-play>
        {state.playing ? <IconPause size={16} /> : <IconPlay size={16} />}
      </button>
      <select className="input" value={state.clip} onChange={(e) => onChange({ clip: Number(e.target.value), playing: true })} title={t('anim.clip')} aria-label={t('anim.clip')} data-anim-clip>
        <option value={-1}>{t('anim.none')}</option>
        {clips.map((c, i) => <option key={`${c.name}-${i}`} value={i}>{t(`clip.${c.name}`, c.name || `#${i + 1}`)}</option>)}
      </select>
      <input type="range" className="range" min={0.1} max={2} step={0.1} value={state.speed} onChange={(e) => onChange({ speed: Number(e.target.value) })} title={t('anim.speed')} aria-label={t('anim.speed')} />
      <span className="anim-speed">{state.speed.toFixed(1)}×</span>
    </div>
  );
}
