// Runs inside the page (cargo xtask samples): an example as a small model on its ground, finished
// and while it is being built, as two WebP pictures without a background.
const app = window.__app;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
document.querySelector('[data-dialog=welcome] [data-b=later]')?.click();
app.saved = true;
app.home();
await app.sample(ID);
app.show('3d');
await wait(60);
const v = app.v3;
const [W, H] = [560, 250];
v.renderer.setPixelRatio(1);
v.renderer.setSize(W, H);
v.camera.aspect = W / H;
v.camera.fov = 24;
v.lines().opacity = 0.16;
v.sky.intensity = 2.5; v.sun.intensity = 3.4;
v.way = [-0.75, -0.62, 0.62];
const Vec = v.camera.position.constructor;
let fit = null;
const shot = (hide) => {
  v.load({ hide: [...app.hidden, ...hide], look: app.look });
  v.scene.background = null;
  if (!fit) {
    // The building fills the picture; of the ground only what is near it has to be inside.
    const b = v.box.clone().makeEmpty();
    for (const o of v.root.children) if (o.userData.mat && !o.isInstancedMesh && !['grass', 'asphalt', 'paving'].includes(o.userData.mat)) b.expandByObject(o);
    if (b.isEmpty()) b.copy(v.box);
    const c = b.getCenter(new Vec());
    const way = new Vec(-0.62, -1, 0.62).normalize();
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new Vec(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z));
    let far = 5;
    for (let k = 0; k < 160; k++, far *= 1.05) {
      v.camera.position.copy(c).addScaledVector(way, far);
      v.camera.near = far / 100; v.camera.far = far * 10;
      v.camera.lookAt(c); v.camera.updateProjectionMatrix(); v.camera.updateMatrixWorld(true);
      if (far > b.getSize(new Vec()).length() / 2 && corners.every((p) => { const q = p.clone().project(v.camera); return Math.abs(q.x) < 0.86 && Math.abs(q.y) < 0.84; })) break;
    }
    fit = true;
  }
  v.renderer.render(v.scene, v.camera);
  return v.renderer.domElement.toDataURL('image/webp', 0.84).split(',')[1];
};
const done = shot([]);
const c = app.state.count;
const frame = (c.column ?? 0) >= 6;
const raw = shot(['roof', 'curtain', 'window', 'door', 'ceiling', 'asset', 'railing', ...(frame ? ['wall'] : [])]);
v.lines().opacity = 0.55;
return [done, raw];
