// GDB's machine interface (MI), as text: reading the lines it prints, and quoting what is sent.
// Plain functions, so the tests can feed them lines.

const ESCAPES = { n: 10, t: 9, r: 13, a: 7, b: 8, f: 12, v: 11, e: 27 };
const utf8 = new TextDecoder();

/** Reads a quoted string at `at` (its opening quote): [text, the place after it]. */
function readString(line, at) {
  // Letters outside ASCII come as the octal numbers of their UTF-8 bytes.
  const bytes = [];
  const encoder = new TextEncoder();
  let plain = "";
  const flush = () => {
    if (plain) bytes.push(...encoder.encode(plain));
    plain = "";
  };
  let i = at + 1;
  for (; i < line.length && line[i] !== '"'; i++) {
    if (line[i] !== "\\") {
      plain += line[i];
      continue;
    }
    const octal = /^[0-7]{1,3}/.exec(line.slice(i + 1, i + 4));
    flush();
    if (octal) {
      bytes.push(Number.parseInt(octal[0], 8) & 255);
      i += octal[0].length;
    } else {
      i++;
      const code = ESCAPES[line[i]];
      if (code === undefined) plain += line[i] ?? "";
      else bytes.push(code);
    }
  }
  flush();
  return [utf8.decode(new Uint8Array(bytes)), i + 1];
}

/** Reads a value: a string, a tuple {a="1"} as an object, a list as an array (of names and values, the values). */
function readValue(line, at) {
  if (line[at] === '"') return readString(line, at);
  const list = line[at] === "[";
  if (!list && line[at] !== "{") throw new Error(`not a value: ${line.slice(at, at + 20)}`);
  const close = list ? "]" : "}";
  const value = list ? [] : {};
  let i = at + 1;
  while (i < line.length && line[i] !== close) {
    if (line[i] === ",") i++;
    const name = /^[A-Za-z_][\w-]*=/.exec(line.slice(i, i + 80));
    const [item, next] = readValue(line, name ? i + name[0].length : i);
    if (list) value.push(item);
    else value[name[0].slice(0, -1)] = item;
    i = next;
  }
  return [value, i + 1];
}

const KINDS = { "^": "result", "*": "exec", "=": "notify", "+": "status" };
const STREAMS = { "~": "console", "&": "log", "@": "target" };

/**
 * One line of GDB: { type, token, name, data } for a result ("done", "error"…) or an event
 * ("stopped", "breakpoint-modified"…), { type, text } for text, or null for the prompt and
 * anything that is not GDB's.
 */
export function parseLine(line) {
  const stream = STREAMS[line[0]];
  if (stream) return line[1] === '"' ? { type: stream, text: readString(line, 1)[0] } : null;
  const head = /^(\d*)([\^*=+])([a-z-]+)/.exec(line);
  if (!head) return null;
  const rest = line.slice(head[0].length);
  let data = {};
  if (rest.startsWith(",")) {
    try {
      [data] = readValue(`{${rest.slice(1)}}`, 0);
    } catch {
      return null;
    }
  }
  return { type: KINDS[head[2]], token: head[1] ? Number(head[1]) : null, name: head[3], data };
}

/** A parameter for a command, quoted. */
export const quote = (text) => `"${String(text).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/[\r\n]+/g, " ")}"`;
