// The start page's background controls — scene, transparency and speeds —
// on the start page's background card.
import React, { useEffect, useRef, useState } from 'react';
import { t, useLanguage } from '../lib/i18n';
import { Icon } from './Icons';
import { START_SCREEN_DEFAULTS } from '../lib/startscenes';
import { CHANNEL_MAX, SCENE_EVERY, START_SCENE_IDS, otherScene, sceneEvery, startSceneId } from '../lib/startscenes';

// Every background has its own icon (Icons.jsx), shown left of its name, both left-aligned.
export const SCENE_ICONS = {
  terminal: 'terminal', coderain: 'sceneRain', circuit: 'sceneCircuit', racks: 'server', git: 'gitBranch', tokens: 'sceneTokens', binary: 'binary',
  keyboard: 'keyboard', chip: 'sceneChip', network: 'sceneNetwork', stack: 'sceneStack', ast: 'sceneTree', debug: 'lint', containers: 'sceneBox',
  fiber: 'sceneFiber', hex: 'sceneHex', pipeline: 'scenePipeline', repo: 'sceneRepo', api: 'sceneApi', glyphs: 'sceneGlyphs', memory: 'sceneMemory',
};
const SPEED_ICONS = { transparency: 'eye', motion: 'play', cameraSpeed: 'zoomIn', objectSpeed: 'sceneBox', skySpeed: 'star' };

export const SPEED_DEFAULTS = { motion: 100, cameraSpeed: 100, objectSpeed: 100, skySpeed: 100 };   // every speed: 100% = the designed pace

export function screenOf(settings) {
  return settings && settings.startScreen && typeof settings.startScreen === 'object' ? settings.startScreen : {};
}

function percent(value, fallback, max) {
  if (value == null || value === '') return fallback;
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(max, n));
}

/** A number typed in: applied on Enter / leaving the box, kept within 0 – max; the text is centred, % after it. */
function NumberBox({ value, max, label, digits = 3, unit = '%', disabled = false, onChange }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = Math.round(Number(text));
    if (Number.isFinite(n)) onChange(Math.max(0, Math.min(max, n)));
    else setText(String(value));
  };
  return (
    <span className="start-speed-box">
      <input type="text" inputMode="numeric" disabled={disabled} aria-label={label} value={text} onChange={(e) => setText(e.target.value.replace(/[^\d]/g, '').slice(0, digits))}
        onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setText(String(value)); }} />
      <span className="start-speed-unit">{unit}</span>
    </span>
  );
}

function SpeedRow({ id, label, value, max, step, onChange }) {
  const track = useRef(null);
  const setFrom = (clientX) => {
    const rect = track.current.getBoundingClientRect();
    const ratio = rect.width ? (clientX - rect.left) / rect.width : 0;
    const raw = Math.max(0, Math.min(1, ratio)) * max;
    onChange(Math.max(0, Math.min(max, Math.round(raw / step) * step)));
  };
  const ratio = `${(value / max) * 100}%`;
  return (
    <div className="start-speed" data-speed={id}>
      <span className="start-speed-label"><Icon name={SPEED_ICONS[id] || 'circle'} size={14} /><span>{label}</span></span>
      <div className="start-speed-control">
        <button type="button" className="start-speed-step" aria-label={`${label} ${t('start_speed_down')}`} title={t('start_speed_down')} disabled={value <= 0} onClick={() => onChange(Math.max(0, value - step))}><Icon name="minus" size={12} /></button>
        <div className="start-speed-track" ref={track} role="slider" tabIndex={0} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} aria-label={label}
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setFrom(e.clientX); }}
          onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) setFrom(e.clientX); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); onChange(Math.max(0, value - step)); }
            else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); onChange(Math.min(max, value + step)); }
            else if (e.key === 'Home') { e.preventDefault(); onChange(0); }
            else if (e.key === 'End') { e.preventDefault(); onChange(max); }
          }}>
          <span className="start-speed-fill" style={{ width: ratio }} />
          <span className="start-speed-thumb" style={{ left: ratio }} />
        </div>
        <button type="button" className="start-speed-step" aria-label={`${label} ${t('start_speed_up')}`} title={t('start_speed_up')} disabled={value >= max} onClick={() => onChange(Math.min(max, value + step))}><Icon name="plus" size={12} /></button>
        {/* the value typed in directly (0 – max), right of the slider */}
        <NumberBox value={value} max={max} label={label} onChange={onChange} />
      </div>
    </div>
  );
}

/** Puts every background setting back: the scene, transparency, overall speed and the three part speeds. */
export const startScreenDefaults = () => ({ ...START_SCREEN_DEFAULTS });

/** The reset button: on the start page it sits in the background card's title bar, right-aligned. */
export function StartScreenReset({ onScreen }) {
  useLanguage();
  return <button type="button" className="start-screen-reset" title={t('start_reset_tip')} onClick={() => onScreen(startScreenDefaults())}><Icon name="reload" size={13} /><span>{t('start_reset')}</span></button>;
}

/** Another scene now, at random each time the start screen opens, or by itself every n seconds. */
function SceneChange({ screen, scene, onScreen }) {
  const every = sceneEvery(screen.every);
  const step = (d) => { const by = every + d < 60 || (every === 60 && d < 0) ? 5 : every + d < 600 ? 30 : 60; onScreen({ every: sceneEvery(every + d * by) }); };
  return (
    <div className="scene-change">
      <button type="button" className="start-screen-reset" data-act="scene-random" title={t('start_random_now_tip')} onClick={() => onScreen({ scene: otherScene(scene) })}><Icon name="shuffle" size={13} /><span>{t('start_random_now')}</span></button>
      <label className="check"><input type="checkbox" data-field="scene-random" checked={!!screen.random} onChange={(e) => onScreen({ random: e.target.checked })} />{t('start_random_open')}</label>
      <label className="check"><input type="checkbox" data-field="scene-auto" checked={!!screen.auto} onChange={(e) => onScreen({ auto: e.target.checked })} />{t('start_auto')}</label>
      <span className={`scene-every${screen.auto ? '' : ' off'}`}>
        <button type="button" className="start-speed-step" aria-label={t('start_every_less')} title={t('start_every_less')} disabled={!screen.auto || every <= SCENE_EVERY.min} onClick={() => step(-1)}><Icon name="minus" size={12} /></button>
        <NumberBox value={every} max={SCENE_EVERY.max} digits={4} unit={t('start_seconds')} disabled={!screen.auto} label={t('start_every')} onChange={(n) => onScreen({ every: sceneEvery(n) })} />
        <button type="button" className="start-speed-step" aria-label={t('start_every_more')} title={t('start_every_more')} disabled={!screen.auto || every >= SCENE_EVERY.max} onClick={() => step(1)}><Icon name="plus" size={12} /></button>
        <select data-field="scene-order" aria-label={t('start_order')} title={t('start_order')} disabled={!screen.auto} value={screen.order === 'next' ? 'next' : 'random'} onChange={(e) => onScreen({ order: e.target.value })}>
          <option value="random">{t('start_order_random')}</option><option value="next">{t('start_order_next')}</option>
        </select>
      </span>
    </div>
  );
}

/** Scene buttons, then the transparency / speed sliders and their reset. `onScreen` takes a startScreen patch. */
export function StartScreenControls({ settings, onScreen, reset = true }) {
  useLanguage();
  const screen = screenOf(settings);
  const scene = startSceneId(screen.scene);
  const speeds = [
    ['transparency', t('start_transparency'), percent(screen.transparency, 80, 100), 100, 5],
    ['motion', t('start_motion'), percent(screen.motion, 100, CHANNEL_MAX), CHANNEL_MAX, 5],
    // The camera, objects and sky keep the scene's own pace: only the overall speed is set here.
  ];
  return (
    <>
      <div className="start-scenes">
        {START_SCENE_IDS.map((id) => (
          <button key={id} type="button" className={`start-scene${scene === id ? ' on' : ''}`} data-scene={id} aria-pressed={scene === id ? 'true' : 'false'} title={t(`start_scene_${id}`)} onClick={() => onScreen({ scene: id })}><Icon name={SCENE_ICONS[id] || 'fileImage'} size={15} /><span className="start-scene-name">{t(`start_scene_${id}`)}</span></button>
        ))}
      </div>
      <SceneChange screen={screen} scene={scene} onScreen={onScreen} />
      <div className="start-speeds">
        <div className="start-speed-list">
          {speeds.map(([key, label, value, max, step]) => (
            <SpeedRow key={key} id={key} label={label} value={value} max={max} step={step} onChange={(n) => onScreen({ [key]: n })} />
          ))}
        </div>
        {reset && <StartScreenReset onScreen={onScreen} />}
      </div>
    </>
  );
}

export default StartScreenControls;
