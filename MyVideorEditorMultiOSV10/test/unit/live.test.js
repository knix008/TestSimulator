// Live streaming and the recording schedule.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nextStart } from '../../src/domain/schedule.js';
import { hideKey, liveAddress, liveArgs, liveOutput, LIVE_SERVICES, liveServices } from '../../src/media/live.js';

const local = (d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;

test('schedule: once, every day and on days of the week', () => {
  const now = new Date(2026, 11, 16, 14, 30); // a Wednesday
  assert.equal(local(nextStart({ at: '15:00' }, now)), '2026-12-16 15:00');
  assert.equal(local(nextStart({ at: '14:30', repeat: 'daily' }, now)), '2026-12-17 14:30');
  assert.equal(local(nextStart({ at: '09:05', repeat: 'weekly', days: [3] }, now)), '2026-12-23 9:05');
  assert.equal(local(nextStart({ at: '15:00', repeat: 'weekly', days: [1, 3] }, now)), '2026-12-16 15:00');
  assert.equal(local(nextStart({ at: '09:00', repeat: 'weekly', days: [1, 5] }, now)), '2026-12-18 9:00');
  assert.equal(local(nextStart({ at: '09:00', repeat: 'weekly', days: [] }, now)), '2026-12-17 9:00');
  assert.equal(nextStart({ at: '' }, now), null);
});

test('live: the address, the command, and a key that never shows', () => {
  assert.equal(liveAddress('rtmp://host/app/', ' k-1 '), 'rtmp://host/app/k-1');
  assert.throws(() => liveAddress('http://host', 'k'));
  const silent = liveArgs({ fps: 60, kbps: 2500, height: 720, sound: false }, 'rtmp://h/a/k').join(' ');
  assert.match(silent, /-i pipe:0 -f lavfi -i anullsrc/);
  assert.match(silent, /-b:v 2500k .*-g 120 .*-f flv rtmp:\/\/h\/a\/k$/);
  assert.match(liveArgs({ sound: true }, 'x').join(' '), /-map 0:v:0 -map 0:a:0/);
  assert.match(liveOutput({ filter: 'crop=1:2:3:4' }, 'x')[1], /^crop=1:2:3:4,scale=/);
  assert.equal(hideKey("Error opening 'rtmp://h/a/secret': secret", 'secret'), "Error opening 'rtmp://h/a/•••': •••");
  assert.deepEqual(liveServices(false).map((s) => s.kind), LIVE_SERVICES.filter((s) => s.kind === 'whip').map(() => 'whip'));
});
