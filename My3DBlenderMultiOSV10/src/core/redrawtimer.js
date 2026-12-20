// How long the window takes to draw, to step through frames or to undo: `draw.one` draws one view, `draw.all` everything.
import { setFrame } from './doc.js';

export function redrawTimes(app, { type = 'DRAW', iterations = 10, time_limit = 0 }, draw, now = () => performance.now()) {
  const { ctx } = app;
  const frame = ctx.doc.frame;
  const [first, last] = [ctx.doc.frameStart, ctx.doc.frameEnd];
  const step = () => setFrame(ctx.doc, ctx.doc.frame >= last ? first : ctx.doc.frame + 1);
  const once = {
    DRAW: draw.one, DRAW_SWAP: draw.one, DRAW_WIN: draw.all, DRAW_WIN_SWAP: draw.all, ANIM_STEP: step, ANIM_PLAY: () => { step(); draw.all(); },
    UNDO: () => { if (ctx.history.canUndo) { ctx.history.undo(); ctx.history.redo(); } },
  }[type];
  const start = now();
  let count = 0;
  // A time limit counts in place of the number of times.
  while (time_limit > 0 ? now() - start < time_limit * 1000 : count < iterations) { once(); count++; }
  const ms = now() - start;
  if (ctx.doc.frame !== frame) setFrame(ctx.doc, frame);
  return { count, ms };
}
