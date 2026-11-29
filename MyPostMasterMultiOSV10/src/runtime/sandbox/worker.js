// Module Web Worker that runs scripts (new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })).
// pm.sendRequest goes to the host through postMessage; see protocol.js.
import { createWorkerHandler } from './protocol.js';

const onMessage = createWorkerHandler((m) => self.postMessage(m));
self.onmessage = (event) => { onMessage(event.data); };
self.addEventListener('unhandledrejection', (event) => event.preventDefault());
