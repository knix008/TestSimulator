// Ticks at a steady rate also while the window is covered or minimised (page timers slow down then).
let timer = 0;
self.onmessage = ({ data }) => { clearInterval(timer); if (data > 0) timer = setInterval(() => self.postMessage(0), 1000 / data); };
