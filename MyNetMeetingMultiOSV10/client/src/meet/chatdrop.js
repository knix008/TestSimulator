// Files into the chat without the file picker: dragged from the desktop (or another app) onto the chat,
// or pasted into the box to write in (a copied picture, copied files). Used by the main window and by the
// chat's own window (ui/chatwin.js).
//
// While files are dragged over the page, the chat that takes them (`[data-chat-drop]`) is marked
// (`dropping`, which shows its hint); anywhere else the drop does nothing (the browser would otherwise
// open the file in place of the meeting).

const hasFiles = (event) => [...(event.dataTransfer?.types ?? [])].includes('Files');

/** Calls `send(files)` with the files dropped on, or pasted into, a chat of `doc`. */
export function bindChatDrop(doc, send) {
  let over = null;
  const mark = (pane) => {
    if (over === pane) return;
    over?.classList.remove('dropping');
    over = pane;
    over?.classList.add('dropping');
  };
  const paneOf = (event) => event.target?.closest?.('[data-chat-drop]') ?? null;
  doc.addEventListener('dragover', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    const pane = paneOf(event);
    event.dataTransfer.dropEffect = pane ? 'copy' : 'none';
    mark(pane);
  });
  // Out of the window (no element it goes to), or the drag given up.
  doc.addEventListener('dragleave', (event) => { if (!event.relatedTarget) mark(null); });
  doc.addEventListener('dragend', () => mark(null));
  doc.addEventListener('drop', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    const pane = paneOf(event);
    mark(null);
    const files = [...(event.dataTransfer.files ?? [])];
    if (pane && files.length) send(files);
  });
  doc.addEventListener('paste', (event) => {
    if (!event.target?.closest?.('[data-chat-text]') || !paneOf(event)) return;
    const files = [...(event.clipboardData?.files ?? [])];
    if (!files.length) return;
    event.preventDefault();
    send(files);
  });
}
