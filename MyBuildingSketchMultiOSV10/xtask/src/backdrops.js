// Runs inside the page (cargo xtask backdrops): one moving background as a WebP picture.
const app = window.__app;
const [ID, W, H, VIEW, LIGHT, PART] = WHAT;
document.querySelector('[data-dialog=welcome] [data-b=later]')?.click();
app.saved = true;
app.home();
const s = app.site;
s.run(false);
s.change(ID);
s.set({ speed: 0, clear: 0, view: VIEW, light: LIGHT });
const world = s.worlds[ID];
s.time = (world.round ?? 54) * PART;
s.mouse = [0, 0];
s.near = [0, 0];
s.renderer.setPixelRatio(1);
s.renderer.setSize(W, H, false);
s.camera.clearViewOffset();
s.camera.aspect = W / H;
s.camera.updateProjectionMatrix();
s.pushed = 0;
s.theme(...s.last);
s.size = [s.host.clientWidth, s.host.clientHeight];
s.draw();
const picture = s.renderer.domElement.toDataURL('image/webp', 0.84).split(',')[1];
const t = performance.now();
for (let i = 0; i < 20; i++) { s.time += 0.03; world.place(s.time); }
return { picture, ms: (performance.now() - t) / 20, triangles: s.renderer.info.render.triangles, calls: s.renderer.info.render.calls };
