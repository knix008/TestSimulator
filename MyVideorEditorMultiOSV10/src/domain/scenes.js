// Where one scene ends and the next begins: FFmpeg scores how different each frame is from the one before.

/** Seconds of the scene changes in FFmpeg's `metadata=print` output. */
export const readScenes = (log) => [...log.matchAll(/pts_time:([\d.]+)/g)].map((m) => Number(m[1])).filter(Number.isFinite);

/** Sensitivity 1 … 100 → FFmpeg's threshold (0.6 … 0.08). */
export const sceneThreshold = (sensitivity) => Number((0.6 - (Math.min(100, Math.max(1, sensitivity)) / 100) * 0.52).toFixed(3));

/** The changes as ranges { from, to } of at least `least` seconds; the last one ends at the end (to = 0). */
export function sceneRanges(times, duration, least = 1) {
  const cuts = [];
  for (const time of [...times].sort((a, b) => a - b)) if (time - (cuts[cuts.length - 1] ?? 0) >= least && duration - time >= least) cuts.push(time);
  return [0, ...cuts].map((from, i) => ({ from, to: cuts[i] ?? 0 }));
}

/** The seconds at which the scene changes in a file. */
export async function sceneChanges(source, sensitivity = 60, options = {}) {
  const { engine } = await import('../convert/engine.js');
  return readScenes(await engine.log(source, ['-an', '-sn', '-vf', `scale=320:-2,select='gt(scene,${sceneThreshold(sensitivity)})',metadata=print`], options));
}
