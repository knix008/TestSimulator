// Reads what an ONNX file says about itself without loading it: the IR version, the producer, the
// graph's inputs and outputs (names, element types, shapes) and the metadata properties. Ultralytics
// exports keep the task, the class names, the input size, the keypoint shape and whether the model
// is end-to-end (no NMS needed) there. Only the outer protobuf messages are walked; the weights are skipped.

const WIRE = { VARINT: 0, I64: 1, LEN: 2, I32: 5 };
const ELEM_TYPES = { 1: 'float32', 2: 'uint8', 3: 'int8', 5: 'int16', 6: 'int32', 7: 'int64', 9: 'bool', 10: 'float16', 11: 'float64', 16: 'bfloat16' };

class Reader {
  constructor(bytes, start = 0, end = bytes.length) {
    this.b = bytes;
    this.p = start;
    this.end = end;
  }

  get done() { return this.p >= this.end; }

  varint() {
    let result = 0;
    let shift = 0;
    for (;;) {
      if (this.p >= this.end) throw new Error('truncated varint');
      const byte = this.b[this.p++];
      // Numbers past 2^53 lose precision; nothing read here is that large except weights, which are skipped.
      result += (byte & 0x7f) * 2 ** shift;
      if (!(byte & 0x80)) return result;
      shift += 7;
      if (shift > 63) throw new Error('bad varint');
    }
  }

  /** The next field: its number, wire type, and (for length-delimited fields) the byte range. */
  field() {
    const key = this.varint();
    const no = Math.floor(key / 8);
    const wire = key % 8;
    if (wire === WIRE.VARINT) return { no, wire, value: this.varint() };
    if (wire === WIRE.I64) { this.p += 8; return { no, wire }; }
    if (wire === WIRE.I32) { this.p += 4; return { no, wire }; }
    if (wire === WIRE.LEN) {
      const length = this.varint();
      const start = this.p;
      this.p += length;
      if (this.p > this.end) throw new Error('truncated field');
      return { no, wire, start, end: this.p };
    }
    throw new Error(`unsupported wire type ${wire}`);
  }
}

const decoder = new TextDecoder('utf-8');
const text = (bytes, f) => decoder.decode(bytes.subarray(f.start, f.end));

function stringPair(bytes, f) {
  const r = new Reader(bytes, f.start, f.end);
  const out = { key: '', value: '' };
  while (!r.done) {
    const g = r.field();
    if (g.no === 1 && g.wire === WIRE.LEN) out.key = text(bytes, g);
    else if (g.no === 2 && g.wire === WIRE.LEN) out.value = text(bytes, g);
  }
  return out;
}

/** TensorShapeProto: dims with a value or a symbolic name. */
function shapeOf(bytes, f) {
  const dims = [];
  const r = new Reader(bytes, f.start, f.end);
  while (!r.done) {
    const g = r.field();
    if (g.no !== 1 || g.wire !== WIRE.LEN) continue;
    const d = new Reader(bytes, g.start, g.end);
    let dim = null;
    while (!d.done) {
      const h = d.field();
      if (h.no === 1 && h.wire === WIRE.VARINT) dim = h.value;
      else if (h.no === 2 && h.wire === WIRE.LEN) dim = text(bytes, h);
    }
    dims.push(dim);
  }
  return dims;
}

/** ValueInfoProto → { name, type, shape }. */
function valueInfo(bytes, f) {
  const r = new Reader(bytes, f.start, f.end);
  const out = { name: '', type: '', shape: [] };
  while (!r.done) {
    const g = r.field();
    if (g.no === 1 && g.wire === WIRE.LEN) out.name = text(bytes, g);
    else if (g.no === 2 && g.wire === WIRE.LEN) {
      // TypeProto.tensor_type (1) → elem_type (1), shape (2)
      const t = new Reader(bytes, g.start, g.end);
      while (!t.done) {
        const h = t.field();
        if (h.no !== 1 || h.wire !== WIRE.LEN) continue;
        const tt = new Reader(bytes, h.start, h.end);
        while (!tt.done) {
          const k = tt.field();
          if (k.no === 1 && k.wire === WIRE.VARINT) out.type = ELEM_TYPES[k.value] ?? `type${k.value}`;
          else if (k.no === 2 && k.wire === WIRE.LEN) out.shape = shapeOf(bytes, k);
        }
      }
    }
  }
  return out;
}

/** GraphProto: inputs (11) that are not initializers (5), outputs (12), and how many nodes (1). */
function graphOf(bytes, f) {
  const r = new Reader(bytes, f.start, f.end);
  const inputs = [];
  const outputs = [];
  const initializers = new Set();
  let nodes = 0;
  let name = '';
  const opCounts = {};
  while (!r.done) {
    const g = r.field();
    if (g.wire !== WIRE.LEN) continue;
    if (g.no === 1) {
      nodes += 1;
      const n = new Reader(bytes, g.start, g.end);
      while (!n.done) {
        const h = n.field();
        if (h.no === 4 && h.wire === WIRE.LEN) { const op = text(bytes, h); opCounts[op] = (opCounts[op] ?? 0) + 1; }
      }
    } else if (g.no === 2) name = text(bytes, g);
    else if (g.no === 5) {
      // TensorProto.name is field 8
      const t = new Reader(bytes, g.start, g.end);
      while (!t.done) {
        const h = t.field();
        if (h.no === 8 && h.wire === WIRE.LEN) { initializers.add(text(bytes, h)); break; }
      }
    } else if (g.no === 11) inputs.push(valueInfo(bytes, g));
    else if (g.no === 12) outputs.push(valueInfo(bytes, g));
  }
  return { name, nodes, opCounts, inputs: inputs.filter((i) => !initializers.has(i.name)), outputs };
}

/**
 * The description of an ONNX model file (ArrayBuffer or Uint8Array).
 * @returns {{ irVersion:number, producer:string, producerVersion:string, opset:number, graph:object, metadata:Record<string,string> }}
 */
export function readOnnxInfo(data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const r = new Reader(bytes);
  const out = { irVersion: 0, producer: '', producerVersion: '', domain: '', modelVersion: 0, docString: '', opset: 0, graph: null, metadata: {} };
  while (!r.done) {
    const f = r.field();
    if (f.no === 1 && f.wire === WIRE.VARINT) out.irVersion = f.value;
    else if (f.no === 2 && f.wire === WIRE.LEN) out.producer = text(bytes, f);
    else if (f.no === 3 && f.wire === WIRE.LEN) out.producerVersion = text(bytes, f);
    else if (f.no === 4 && f.wire === WIRE.LEN) out.domain = text(bytes, f);
    else if (f.no === 5 && f.wire === WIRE.VARINT) out.modelVersion = f.value;
    else if (f.no === 6 && f.wire === WIRE.LEN) out.docString = text(bytes, f);
    else if (f.no === 7 && f.wire === WIRE.LEN) out.graph = graphOf(bytes, f);
    else if (f.no === 8 && f.wire === WIRE.LEN) {
      // OperatorSetIdProto: domain (1), version (2); the default domain is ''.
      const o = new Reader(bytes, f.start, f.end);
      let domain = '';
      let version = 0;
      while (!o.done) {
        const g = o.field();
        if (g.no === 1 && g.wire === WIRE.LEN) domain = text(bytes, g);
        else if (g.no === 2 && g.wire === WIRE.VARINT) version = g.value;
      }
      if (domain === '' || domain === 'ai.onnx') out.opset = Math.max(out.opset, version);
    } else if (f.no === 14 && f.wire === WIRE.LEN) {
      const { key, value } = stringPair(bytes, f);
      if (key) out.metadata[key] = value;
    }
  }
  if (!out.graph) throw new Error('not an ONNX model (no graph)');
  return out;
}
