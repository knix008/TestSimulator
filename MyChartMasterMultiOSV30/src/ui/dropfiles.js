// Files dropped on a window of the program other than the main one (the data window, the chart window, the sheet
// in the main window's data panel on the web): they are handed to the main window, which opens them as charts —
// a .mychart as it was saved, a data file (CSV, TSV, Excel, OpenDocument, JSON, …) as a new chart of its table.
// On the desktop the webview reports the paths; on the web the file contents are read here and sent.

/**
 * on: { paths(list) } for the desktop, { files([{ name, bytes }]) } for the web.
 * `webview`: the Tauri webview (desktop) or null.
 */
export function acceptDroppedFiles(webview, on) {
  const html = document.documentElement;
  const active = (on2) => html.classList.toggle('drop-active', on2);
  if (webview) {
    webview.onDragDropEvent((event) => {
      const { type } = event.payload;
      if (type === 'enter' || type === 'over') active(true);
      else if (type === 'leave') active(false);
      else if (type === 'drop') { active(false); const paths = event.payload.paths ?? []; if (paths.length) on.paths(paths); }
    }).catch(() => {});
    return;
  }
  const hasFiles = (event) => [...(event.dataTransfer?.types ?? [])].includes('Files');
  window.addEventListener('dragover', (event) => { if (!hasFiles(event)) return; event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'; active(true); });
  window.addEventListener('dragleave', (event) => { if (!event.relatedTarget) active(false); });
  window.addEventListener('drop', async (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    active(false);
    const files = [];
    for (const file of event.dataTransfer?.files ?? []) files.push({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
    if (files.length) on.files(files);
  });
}
