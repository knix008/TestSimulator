// The two pictures of a stereo pair in turn, one a frame of the screen, as shutter glasses want them.
export function eyeTurns(canvas) {
  let eyes = null;
  let beat = 0;
  let asked = 0;
  const win = () => canvas.ownerDocument.defaultView;
  const next = () => {
    asked = 0;
    if (!eyes || !canvas.isConnected) return;
    beat ^= 1;
    canvas.dataset.eye = beat ? 'right' : 'left';
    canvas.getContext('2d').putImageData(eyes[beat], 0, 0);
    asked = win().requestAnimationFrame(next);
  };
  return {
    /** `pair`: [left, right] as { width, height, rgba }, or null to stop. Call it after the canvas got its size. */
    show(pair) {
      eyes = pair?.map((p) => new ImageData(new Uint8ClampedArray(p.rgba), p.width, p.height)) ?? null;
      if (!eyes) delete canvas.dataset.eye; else if (!asked) asked = win().requestAnimationFrame(next);
    },
    stop() { eyes = null; if (asked) win()?.cancelAnimationFrame(asked); asked = 0; },
  };
}
