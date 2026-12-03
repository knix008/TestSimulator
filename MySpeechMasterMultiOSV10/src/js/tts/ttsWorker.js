// Neural voice inference off the main thread (package tts): onnxruntime-web (WASM, one thread —
// the pages are not cross-origin isolated, so no SharedArrayBuffer is needed) in a module worker.
// Messages: { id, type: 'load', model, files } → { id, ok, speakers, sampleRate }
//           { id, type: 'synth', text, opts } → { id, ok, pcm (transferred), sampleRate }
import * as ort from '../../vendor/onnxruntime-web/ort.wasm.min.mjs';
import { NeuralVoiceModel } from './neural.js';

ort.env.wasm.numThreads = 1;
ort.env.wasm.proxy = false;
ort.env.wasm.wasmPaths = new URL('../../vendor/onnxruntime-web/', import.meta.url).href;
ort.env.logLevel = 'error';

let model = null, modelId = null;

self.onmessage = async (e) => {
  const { id, type } = e.data || {};
  try {
    if (type === 'load') {
      if (modelId !== e.data.model || !model) {
        await model?.release();
        model = null;
        model = await NeuralVoiceModel.load(ort, e.data.files);
        modelId = e.data.model;
      }
      self.postMessage({ id, ok: true, speakers: model.speakerCount, sampleRate: model.sampleRate });
    } else if (type === 'synth') {
      if (!model) throw new Error('model not loaded');
      const r = await model.synth(e.data.text, e.data.opts || {});
      self.postMessage({ id, ok: true, pcm: r.pcm, sampleRate: r.sampleRate }, [r.pcm.buffer]);
    } else if (type === 'unload') {
      await model?.release();
      model = null; modelId = null;
      self.postMessage({ id, ok: true });
    }
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err?.message || err) });
  }
};
