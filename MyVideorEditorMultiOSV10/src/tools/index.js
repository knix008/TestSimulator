// The tools that open in tabs of their own, beside the videos. Each module loads the first time its
// tool is opened.
export const TOOLS = [
  { id: 'converter', load: () => import('./converter.js') },
  { id: 'recorder', load: () => import('./recorder.js') },
  { id: 'photo', load: () => import('./photo.js') },
  { id: 'capture', load: () => import('./capture.js') },
  { id: 'player', load: () => import('./player.js') },
  { id: 'burner', load: () => import('./burner.js') },
  { id: 'pdf', load: () => import('./pdf.js') },
  { id: 'gallery', load: () => import('./gallery.js') },
];
export const toolOf = (id) => TOOLS.find((tool) => tool.id === id) ?? null;
