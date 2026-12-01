// 3D animations (PowerPoint 3D model effects): Arrive, Turntable, Swing, Jump & Turn, Leave.
// For 'model3d' elements the model itself turns: the keyframes animate registered custom
// properties (--m3d-yaw / -pitch / -lift / -scale) that media/live.js feeds into the WebGL
// view every frame. Other elements get a CSS 3D (perspective) version of the same motion.
export const EFFECTS_3D = {
  entrance: ['arrive3d'],
  emphasis: ['turntable3d', 'swing3d', 'jumpTurn3d'],
  exit: ['leave3d'],
};
const ALL = new Set(Object.values(EFFECTS_3D).flat());
export const is3dEffect = (id) => ALL.has(id);

/** Same contract as effects.js animFrames(): { frames, options, final }. */
export function frames3d(a, box) {
  const dur = Math.max(0.05, a.duration ?? (a.effect === 'turntable3d' ? 2 : 1)) * 1000;
  const model = box?.type === 'model3d';
  const opts = { duration: dur, easing: 'cubic-bezier(.45,0,.2,1)', fill: 'both' };
  const turn = a.amount || 360;
  // one pose: yaw / pitch (deg), lift (fraction of the height), scale, opacity
  const pose = ({ yaw = 0, pitch = 0, lift = 0, scale = 1, opacity, offset }) => {
    const f = model
      ? { '--m3d-yaw': yaw, '--m3d-pitch': pitch, '--m3d-lift': lift * 2, '--m3d-scale': scale }
      : { transform: `perspective(900px) translateY(${-lift * (box?.h || 200)}px) rotateY(${yaw}deg) rotateX(${-pitch}deg) scale(${scale})` };
    if (model && lift) f.transform = `translateY(${-lift * (box?.h || 200) * 0.25}px)`;
    else if (model) f.transform = 'translateY(0px)';
    if (opacity != null) f.opacity = opacity;
    if (offset != null) f.offset = offset;
    return f;
  };
  let frames;
  switch (a.effect) {
    case 'arrive3d':
      frames = [pose({ yaw: -150, pitch: 20, lift: 0.5, scale: 0.55, opacity: 0 }), pose({ yaw: -40, pitch: 6, lift: 0.08, scale: 0.92, opacity: 1, offset: 0.7 }), pose({ opacity: 1 })];
      opts.easing = 'cubic-bezier(.2,.7,.2,1)';
      break;
    case 'leave3d':
      frames = [pose({ opacity: 1 }), pose({ yaw: 40, pitch: -6, lift: 0.08, scale: 0.92, opacity: 1, offset: 0.3 }), pose({ yaw: 150, pitch: -20, lift: 0.5, scale: 0.55, opacity: 0 })];
      opts.easing = 'cubic-bezier(.6,0,.8,.3)';
      break;
    case 'turntable3d':
      frames = [pose({ yaw: 0 }), pose({ yaw: turn })];
      opts.easing = 'linear';
      break;
    case 'swing3d':
      frames = [pose({ yaw: 0 }), pose({ yaw: 28, offset: 0.25 }), pose({ yaw: -28, offset: 0.6 }), pose({ yaw: 12, offset: 0.85 }), pose({ yaw: 0 })];
      opts.easing = 'ease-in-out';
      break;
    case 'jumpTurn3d':
      frames = [pose({ yaw: 0, lift: 0 }), pose({ yaw: turn * 0.5, lift: 0.35, offset: 0.45 }), pose({ yaw: turn, lift: 0, offset: 0.85 }), pose({ yaw: turn, lift: 0.04, offset: 0.93 }), pose({ yaw: turn, lift: 0 })];
      opts.easing = 'ease-in-out';
      break;
    default:
      frames = [pose({ opacity: 0 }), pose({ opacity: 1 })];
  }
  if (a.repeat && a.repeat > 1) opts.iterations = a.repeat;
  return { frames, options: opts, final: a.kind !== 'exit' };
}
