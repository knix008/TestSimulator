// A picture of one's own behind the start page, instead of a moving background. It is chosen with the
// system's file dialog (a file input opens it both in the desktop app and in a browser), made no larger
// than the screen needs, and kept with the window's settings (localStorage). This file is the same in
// MyNetMeetingClient and MyNetMeetingServer.

const KEY = 'mymeetserver.startImage';
/** The longer side of the kept picture, in pixels. */
export const IMAGE_MAX = 1920;

export function storedImage() {
  try { return globalThis.localStorage?.getItem(KEY) || ''; } catch { return ''; }
}

export function clearImage() {
  try { globalThis.localStorage?.removeItem(KEY); } catch { /* nothing kept */ }
}

/** The size a picture of `width` × `height` is kept at (never larger than it is). */
export function keptSize(width, height, max = IMAGE_MAX) {
  const k = Math.min(1, max / Math.max(width, height, 1));
  return [Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k))];
}

/** Opens the file dialog; the chosen picture is kept. Resolves { name } or null (nothing chosen). */
export function pickImage() {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.addEventListener('cancel', () => resolve(null));
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) { resolve(null); return; }
      try {
        const bitmap = await createImageBitmap(file);
        const [w, h] = keptSize(bitmap.width, bitmap.height);
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d').drawImage(bitmap, 0, 0, w, h);
        bitmap.close?.();
        globalThis.localStorage.setItem(KEY, canvas.toDataURL('image/jpeg', 0.86));
        resolve({ name: file.name });
      } catch (error) {
        reject(error);
      }
    });
    input.click();
  });
}

/** Shows the kept picture on the start page's background canvas (or takes it away). */
export function paintImage(canvas, on) {
  if (!canvas) return;
  const url = on ? storedImage() : '';
  canvas.style.backgroundImage = url ? `url("${url}")` : '';
  canvas.style.backgroundSize = url ? 'cover' : '';
  canvas.style.backgroundPosition = url ? 'center' : '';
  if (url) canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
}
