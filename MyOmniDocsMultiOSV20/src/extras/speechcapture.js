// The web build's microphone tap: hands the sound on in pieces of about a twentieth of a second.
class Tap extends AudioWorkletProcessor {
  constructor() { super(); this.held = new Float32Array(2048); this.at = 0; }

  process(inputs) {
    const input = inputs[0];
    if (!input?.length) return true;
    for (let i = 0; i < input[0].length; i += 1) {
      let sum = 0;
      for (const channel of input) sum += channel[i];
      this.held[this.at++] = sum / input.length;
      if (this.at === this.held.length) { this.port.postMessage(this.held.slice()); this.at = 0; }
    }
    return true;
  }
}
registerProcessor('speech-tap', Tap);
