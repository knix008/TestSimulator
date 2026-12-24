// For the guide's pictures and the video: the folders of this computer are shown as C:/Projects. What the
// engine answers is changed on its way to the page, and changed back on its way to the engine.
const real = globalThis.__work ? [[globalThis.__sampleApp, 'C:/Projects/my-shop'], [globalThis.__work, 'C:/Projects']] : [];
const forms = (path) => [path, path.replaceAll('/', '\\\\')];
const swap = (text, pairs) => pairs.reduce((t, [from, to]) => forms(from).reduce((x, f, i) => x.replace(new RegExp(f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), () => forms(to)[i]), t), text);
// The examples lie in the program's own data folder.
const examples = (text) => text.replace(/[A-Za-z]:(?:[^"<>|?*]*?)[\\/]+samples[\\/]+/g, 'C:/Projects/');
const ask = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (url !== 'api' || !real.length) return ask(url, options);
  const answer = await ask(url, { ...options, body: swap(options.body, real.map(([a, b]) => [b, a])) });
  return new Response(examples(swap(await answer.text(), real)).replace(/C:\/Projects(?:\/my-shop)?\\\\/g, (x) => `${x.slice(0, -2)}/`), { status: answer.status, headers: answer.headers });
};
globalThis.__sampleApp = 'C:/Projects/my-shop';
globalThis.__work = 'C:/Projects';
await globalThis.__mysecuritychecker.ctx.reload();
