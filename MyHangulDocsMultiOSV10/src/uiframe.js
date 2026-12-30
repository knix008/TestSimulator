// The web app at another interface size than 100 %: a script cannot set the browser's own page zoom,
// so the app runs in a frame that fills the page and is zoomed as a whole. Inside it every measure is
// as in a window that much smaller (media queries and the pointer too).
let frame = null;
let scale = 1;
let byZoom = true; // the zoom property reaches the frame's page; otherwise the frame is drawn larger by a transform

function place() {
  const z = scale;
  frame.style.cssText = `position:fixed;left:0;top:0;border:0;width:calc(100vw / ${z});height:calc(100vh / ${z});${byZoom ? `zoom:${z}` : `transform-origin:0 0;transform:scale(${z})`}`;
}

/** Runs this page's app in a frame at `percent`. */
export function runInFrame(percent) {
  scale = percent / 100;
  frame = document.createElement('iframe');
  frame.id = 'ui-frame';
  frame.allow = 'camera; microphone; clipboard-read; clipboard-write; display-capture; fullscreen; local-fonts; autoplay';
  byZoom = globalThis.CSS?.supports?.('zoom', '1.5') ?? false;
  frame.src = location.href;
  document.body.style.margin = '0';
  document.body.replaceChildren(frame);
  place();
  frame.addEventListener('load', () => {
    const page = frame.contentWindow;
    // A browser that leaves the frame's page alone shows it in the same device pixels as this one.
    if (byZoom && scale !== 1 && Math.abs(page.devicePixelRatio / devicePixelRatio - scale) > 0.02) { byZoom = false; place(); }
    const title = () => { if (page.document.title) document.title = page.document.title; };
    title();
    new MutationObserver(title).observe(page.document.head, { subtree: true, childList: true, characterData: true });
    page.focus();
  });
  globalThis.addEventListener('focus', () => frame.contentWindow?.focus());
  globalThis.__myhanguldocsFrame = (z) => { scale = z; place(); };
}
