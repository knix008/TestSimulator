// Works out rows of the Shadow pass of the scene it is given.
import { shadowRow, shadowTree } from '../core/shadowpass.js';

let scene = null;
let tree = null;
self.onmessage = ({ data: message }) => {
  if (message.scene) { scene = message.scene; tree = shadowTree(scene); self.postMessage({ ready: true }); return; }
  const row = shadowRow(scene, tree, message.y, { samples: message.samples });
  self.postMessage({ y: message.y, row }, [row.buffer]);
};
