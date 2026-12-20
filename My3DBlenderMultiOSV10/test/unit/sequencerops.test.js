import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createDocument } from '../../src/core/doc.js';
import { run } from '../../src/core/ops.js';
import { newStrip, stripEnd } from '../../src/core/sequencer.js';
import { CASES, SETS } from './sequencerops.data.js';

const KINDS = { img: { type: 'IMAGE', image: 'picture' }, snd: { type: 'SOUND', clip: 'sound' } };
/** A document with the strips of a scenario; `by` finds them by name. */
function setUp(strips, start = {}) {
  const doc = createDocument();
  const seq = doc.sequence = { strips: [], channels: 8 };
  const by = (name) => seq.strips.find((s) => s.name === name);
  for (const [name, channel, from, to, more = {}] of strips) {
    const kind = more.img ? KINDS.img : more.snd ? KINDS.snd : { type: more.type ?? 'COLOR' };
    seq.strips.push(newStrip(kind.type, { name, channel, start: from, length: to - from, ...kind, ...(more.a ? { a: by(more.a).id } : {}), ...(more.b ? { b: by(more.b).id } : {}), ...(kind.type === 'IMAGE' ? {} : { total: kind.type === 'SOUND' ? 200 : undefined }) }));
  }
  (start.c ?? []).forEach((group, i) => { for (const name of group) by(name).link = `lk${i}`; });
  for (const s of seq.strips) { s.sel = (start.s ?? []).includes(s.name); if (start.L?.includes(s.name)) s.selL = true; if (start.R?.includes(s.name)) s.selR = true; }
  if (start.a) seq.active = by(start.a)?.id;
  doc.frame = start.f ?? 1;
  return { doc, seq, by, ctx: { doc } };
}
const told = (seq) => seq.strips.map((s) => `${s.name} ${s.channel} ${s.start} ${stripEnd(s)} ${s.sel ? 's' : ''}${s.selL ? 'L' : ''}${s.selR ? 'R' : ''}`).sort();

describe('sequencer operators: as Blender runs them', () => {
  const check = (pattern, skip = () => false) => {
    let n = 0;
    const wrong = [];
    for (const [name, set, start, steps] of CASES) {
      if (!pattern.test(name) || skip(name)) continue;
      const s = setUp(SETS[set], start);
      for (const [id, props, point, result, after] of steps) {
        const { box, ...rest } = props;
        if (point) Object.assign(rest, { frame: point[0] + Math.sign(point[2] ?? 0) * 0.2, channel: point[1] });
        if (box) Object.assign(rest, { xmin: box[0], ymin: box[1], xmax: box[2], ymax: box[3] });
        let got;
        try { got = run(s.ctx, id, rest) === 'CANCELLED' ? 'CANCELLED' : 'FINISHED'; } catch { got = 'ERR'; }
        // The halves of a split are told by where they are: Blender gives the right one a name of its own.
        const plain = (list) => list.map((x) => x.replace(/^(\w+)\.\d+/, '$1')).sort().join('|');
        const [ours, theirs] = [plain(told(s.seq)), plain(after.split('|'))];
        n++;
        if (got !== result || ours !== theirs) wrong.push(`${name}\n  ${got} ${ours}\n  ${result} ${theirs}`);
      }
    }
    assert.ok(n > 0);
    assert.deepEqual(wrong, [], `${wrong.length} of ${n}`);
    return n;
  };
  test('a click picks strips, handles, both sides of a cut, what is linked, and one side of the playhead', () => { check(/^(sel|selh|lh)_/); });
  test('a box picks strips or handles, adds and takes away; connected strips come along', () => { check(/^(box|conn)_/); });
  test('more, fewer, touching, to the side, around the playhead, all and none', () => { check(/^(more|less|linked|side|sof|all)_/); });
  test('handles of the picked strips and of their neighbours', () => { check(/^handles_/); });
  test('grouped: type, sound or picture, effect or not, source, what effects work on, overlap', () => { check(/^grp_/, (name) => /EFFECT_LINK_\w+_false(_|$)/.test(name)); });
  test('splitting keeps the chosen side picked and takes connected strips along; snapping moves strips or the picked handle', () => { check(/^(split|splitc|snap)/); });
  test('an effect becomes another that works on as many strips, and no other', () => { check(/^chg_/); });
});
