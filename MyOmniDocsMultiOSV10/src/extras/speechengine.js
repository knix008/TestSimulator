// Speech to text on this computer: one interface over the desktop's recogniser (src-tauri/src/speech.rs)
// and the web build's (speechworker.js). No sound is sent anywhere, and no browser speech service is
// used — those upload what is said.
//   const run = await start({ pack, options, source, device, onEvent })
//   source: 'microphone' | { sound: Float32Array, rate }      run.finish()   run.stop()
// Events: started, level { level, speaking }, partial { text }, final { text }, done, error { message }.
import * as native from '../platform/native.js';
import { tauriApi } from '../platform/tauriapi.js';
import { t } from '../i18n.js';
import { packBlob } from './packs.js';

/** Sound is given to the recogniser in pieces, so that the first words come before the last are sent. */
const PIECE = 48000;

async function push(sound, rate) {
  const { invoke } = await tauriApi('core');
  await invoke('speech_push', new Uint8Array(sound.buffer, sound.byteOffset, sound.byteLength), { headers: { rate: String(rate) } });
}

async function startDesktop({ pack, options, source, device, onEvent }) {
  const { Channel } = await tauriApi('core');
  const events = new Channel();
  let live = true;
  events.onmessage = (event) => { if (live) onEvent(event); };
  await native.invokeCommand('speech_start', { pack, options, source: source === 'microphone' ? 'microphone' : 'page', device: device || null, events });
  if (source !== 'microphone') {
    (async () => {
      for (let at = 0; live && at < source.sound.length; at += PIECE) await push(source.sound.slice(at, at + PIECE), source.rate);
      if (live) await native.invokeCommand('speech_finish');
    })().catch((error) => { if (live) onEvent({ type: 'error', message: String(error?.message ?? error) }); });
  }
  return {
    finish: () => native.invokeCommand('speech_finish'),
    stop: () => { live = false; return native.invokeCommand('speech_stop'); },
  };
}

// ───────────────────────── the web build

const web = { worker: null, pack: '', ready: null, onEvent: null };

function worker(pack) {
  if (web.worker && web.pack === pack) return web.ready;
  closeWorker();
  web.pack = pack;
  web.worker = new Worker(new URL('./speechworker.js', import.meta.url), { type: 'module' });
  web.ready = (async () => {
    const model = await packBlob(pack);
    if (!model) throw new Error(t('dictation.noModel'));
    await new Promise((resolve, reject) => {
      web.worker.onmessage = ({ data }) => { if (data.t === 'ready') resolve(); if (data.t === 'error') reject(new Error(data.message)); };
      web.worker.onerror = (event) => reject(new Error(event.message || 'worker'));
      web.worker.postMessage({ t: 'load', url: new URL('../../speech.wasm', import.meta.url).href, model });
    });
    web.worker.onmessage = ({ data }) => {
      if (data.t === 'events') for (const event of data.events) web.onEvent?.(event);
      else if (data.t === 'error') web.onEvent?.({ type: 'error', message: data.message });
      else web.onEvent?.({ type: data.t });
    };
    web.worker.onerror = (event) => { web.onEvent?.({ type: 'error', message: event.message || 'worker' }); closeWorker(); };
  })();
  web.ready.catch(() => closeWorker());
  return web.ready;
}
function closeWorker() { web.worker?.terminate(); web.worker = null; web.ready = null; web.pack = ''; }

/** The microphone's sound to `give(sound, rate)`; returns what closes it. */
async function listen(device, give) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error(t('dictation.noMicrophoneHere'));
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { ...(device ? { deviceId: { exact: device } } : {}), channelCount: 1, noiseSuppression: true, autoGainControl: true } });
  } catch (error) {
    throw new Error(t(error?.name === 'NotAllowedError' ? 'dictation.micRefused' : 'dictation.noMicrophone', { detail: String(error?.message ?? error) }));
  }
  const context = new AudioContext();
  const close = () => { for (const track of stream.getTracks()) track.stop(); context.close().catch(() => {}); };
  try {
    await context.audioWorklet.addModule(new URL('./speechcapture.js', import.meta.url));
    const tap = new AudioWorkletNode(context, 'speech-tap', { numberOfOutputs: 1 });
    tap.port.onmessage = ({ data }) => give(data, context.sampleRate);
    context.createMediaStreamSource(stream).connect(tap);
    // Pulled along by the output, which stays silent.
    tap.connect(context.destination);
    await context.resume();
  } catch (error) { close(); throw error; }
  return close;
}

async function startWeb({ pack, options, source, device, onEvent }) {
  await worker(pack);
  let live = true;
  let close = () => {};
  web.onEvent = (event) => { if (live) onEvent(event); if (event.type === 'done' || event.type === 'error') close(); };
  const give = (sound, rate) => { if (live) web.worker?.postMessage({ t: 'push', sound, rate }, [sound.buffer]); };
  web.worker.postMessage({ t: 'start', options });
  if (source === 'microphone') close = await listen(device, give);
  else {
    for (let at = 0; at < source.sound.length; at += PIECE) give(source.sound.slice(at, at + PIECE), source.rate);
    web.worker.postMessage({ t: 'finish' });
  }
  return {
    finish: () => { close(); web.worker?.postMessage({ t: 'finish' }); },
    stop: () => { live = false; close(); web.worker?.postMessage({ t: 'stop' }); },
  };
}

export const start = (request) => (native.desktop ? startDesktop(request) : startWeb(request));

/** Gives the model's memory back. */
export const release = () => { if (native.desktop) native.invokeCommand('speech_release').catch(() => {}); else closeWorker(); };

/** The microphones: [{ id, name }]. In a browser their names appear once the microphone was allowed. */
export async function microphones() {
  if (native.desktop) return native.invokeCommand('speech_devices');
  const devices = (await navigator.mediaDevices?.enumerateDevices?.().catch(() => [])) ?? [];
  return devices.filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default').map((d) => ({ id: d.deviceId, name: d.label || t('dictation.unnamed') }));
}

/** A sound file (anything the system can play) as one channel at 16 kHz. */
export async function decode(bytes) {
  const context = new OfflineAudioContext(1, 1, 16000);
  let sound;
  try { sound = await context.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)); } catch { throw new Error(t('dictation.badFile')); }
  const out = new Float32Array(sound.length);
  for (let c = 0; c < sound.numberOfChannels; c += 1) {
    const data = sound.getChannelData(c);
    for (let i = 0; i < out.length; i += 1) out[i] += data[i] / sound.numberOfChannels;
  }
  return { sound: out, rate: sound.sampleRate };
}
