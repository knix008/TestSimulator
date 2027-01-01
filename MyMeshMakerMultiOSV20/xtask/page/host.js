// The page's way to this computer: POST /__host/<what> to the xtask server that serves the page
// (xtask/src/host.rs). Synchronous calls (fs.readFileSync, spawnSync …) use a synchronous request;
// the rest use fetch. An answer { error: { code, message } } becomes a thrown Error with that code.

function fail(answer) {
  const error = new Error(answer.error.message);
  error.code = answer.error.code;
  return error;
}

/** A call that waits for its answer (the page stands still meanwhile). */
export function hostSync(what, body) {
  const request = new XMLHttpRequest();
  request.open('POST', `/__host/${what}`, false);
  request.send(JSON.stringify(body ?? {}));
  if (request.status !== 200) throw new Error(`host ${what}: HTTP ${request.status}`);
  const answer = JSON.parse(request.responseText);
  if (answer?.error) throw fail(answer);
  return answer;
}

/** A call that does not stop the page. */
export async function host(what, body) {
  const response = await fetch(`/__host/${what}`, { method: 'POST', body: JSON.stringify(body ?? {}) });
  const answer = await response.json();
  if (answer?.error) throw fail(answer);
  return answer;
}

/** This computer: { root, platform, arch, env, tmpdir, home, pid, version }. */
export const info = hostSync('info');

/** A message for xtask (a test result, a log line, progress, "done"), in order. */
export function emit(message) {
  try {
    hostSync('event', message);
  } catch {
    /* xtask has stopped listening */
  }
}

// Base64 of bytes and back (large arrays in pieces: String.fromCharCode takes a limited number of arguments).
export function toBase64(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

export function fromBase64(b64) {
  const text = atob(b64 ?? '');
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}
