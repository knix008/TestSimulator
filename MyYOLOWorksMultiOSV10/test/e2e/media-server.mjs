// Video sources for the Video view's tests: xtask serves them on 127.0.0.1 (xtask/src/media.rs):
//   /mjpeg      an IP camera's MJPEG stream (the sample pictures, ten a second)
//   /snap.jpg   a camera's still picture
//   /page.html  something that is not video at all
// `?cors=1` adds Access-Control-Allow-Origin (a camera that lets other pages read it); without it only
// the desktop's own server can read them. makeAvi() writes a short AVI (a format the page's player cannot
// play) with a Python that has OpenCV, when the machine has one.
import { host } from '/__xtask/host.js';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { root } from './harness.mjs';

export async function startMediaServer() {
  const { port } = await host('media', {});
  return { url: (route) => `http://127.0.0.1:${port}${route}`, close: async () => {} };
}

const AVI_SCRIPT = `
import sys, cv2, numpy as np
out = cv2.VideoWriter(sys.argv[1], cv2.VideoWriter_fourcc(*'MJPG'), 10, (640, 480))
bus = cv2.resize(cv2.imread(sys.argv[2]), (640, 480))
for i in range(30):
    out.write(np.roll(bus, i * 4, axis=1))
out.release()
print(sys.executable)
`;

/** A 3-second AVI of the bus picture and the Python that made it: { python, path, dir }; null without OpenCV. */
export function makeAvi() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'myyoloworks-avi-'));
  const file = path.join(dir, 'moving bus.avi');
  const script = path.join(dir, 'make.py');
  fs.writeFileSync(script, AVI_SCRIPT);
  for (const [command, args] of [['python', []], ['python3', []], ['py', ['-3']]]) {
    let run;
    try {
      run = spawnSync(command, [...args, script, file, path.join(root, 'samples', 'images', 'bus.jpg')], { encoding: 'utf8', timeout: 60000, windowsHide: true });
    } catch {
      continue;
    }
    if (run?.status === 0 && fs.existsSync(file) && fs.statSync(file).size > 1000) return { python: String(run.stdout).trim().split(/\r?\n/).pop(), path: file, dir };
  }
  fs.rmSync(dir, { recursive: true, force: true });
  return null;
}
