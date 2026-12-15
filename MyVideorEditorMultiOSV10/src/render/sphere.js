// 360° video: the part of an equirectangular picture seen from its middle, as a flat view (a camera
// that looks around) or as a "little planet" — on the GPU (WebGL 1), one canvas for every clip.

const VERTEX = 'attribute vec2 p; varying vec2 at; void main(){ at = p; gl_Position = vec4(p, 0.0, 1.0); }';
const FRAGMENT = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 at;
uniform sampler2D src;
uniform float aspect, zoom, planet;
uniform mat3 turn;
const float PI = 3.14159265;
void main(){
  vec2 q = vec2(at.x * aspect, at.y);
  vec3 ray;
  if (planet > 0.5) { // seen from above, the ground in the middle
    float r = length(q) * zoom; float a = atan(q.x, q.y); float down = 2.0 * atan(r);
    ray = vec3(sin(down) * sin(a), -cos(down), sin(down) * cos(a));
  } else ray = normalize(vec3(q * zoom, 1.0));
  ray = turn * ray;
  vec2 uv = vec2(atan(ray.x, ray.z) / (2.0 * PI) + 0.5, 0.5 - asin(clamp(ray.y, -1.0, 1.0)) / PI);
  gl_FragColor = vec4(texture2D(src, uv).rgb, 1.0);
}`;

/** The rotation of a view: yaw (right), pitch (up), roll, in degrees; column by column for WebGL. */
export function turnMatrix({ yaw = 0, pitch = 0, roll = 0 }) {
  const [y, p, r] = [yaw, pitch, roll].map((d) => (d * Math.PI) / 180);
  const [cy, sy, cp, sp, cr, sr] = [Math.cos(y), Math.sin(y), Math.cos(p), Math.sin(p), Math.cos(r), Math.sin(r)];
  const mul = (a, b) => [0, 1, 2].map((i) => [0, 1, 2].map((j) => a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j]));
  const m = mul(mul([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]], [[1, 0, 0], [0, cp, sp], [0, -sp, cp]]), [[cr, -sr, 0], [sr, cr, 0], [0, 0, 1]]);
  return [0, 1, 2].flatMap((j) => [0, 1, 2].map((i) => m[i][j]));
}

export class SphereView {
  constructor() {
    this.canvas = globalThis.document?.createElement('canvas');
    const gl = this.canvas?.getContext('webgl', { alpha: false, preserveDrawingBuffer: true }) ?? null;
    if (!gl) return;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); gl.attachShader(program, s); }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { console.error(gl.getProgramInfoLog(program)); return; }
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(program, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const key of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, key, gl.CLAMP_TO_EDGE);
    for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, key, gl.LINEAR);
    this.at = Object.fromEntries(['aspect', 'zoom', 'planet', 'turn'].map((name) => [name, gl.getUniformLocation(program, name)]));
    this.gl = gl;
    this.most = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  }

  /** The view of `frame` { image, width, height } as a canvas of `width` × `height` (null without WebGL). */
  draw(frame, view, width, height) {
    const { gl } = this;
    if (!gl) return null;
    let { image } = frame;
    if (Math.max(frame.width, frame.height) > this.most) { // an 8K picture on a small GPU
      this.small ??= document.createElement('canvas');
      const k = this.most / Math.max(frame.width, frame.height);
      this.small.width = Math.floor(frame.width * k);
      this.small.height = Math.floor(frame.height * k);
      this.small.getContext('2d').drawImage(image, 0, 0, this.small.width, this.small.height);
      image = this.small;
    }
    if (this.canvas.width !== width || this.canvas.height !== height) { this.canvas.width = width; this.canvas.height = height; }
    gl.viewport(0, 0, width, height);
    try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image); } catch { return null; }
    const planet = view.mode === 'planet';
    gl.uniform1f(this.at.aspect, width / height);
    gl.uniform1f(this.at.zoom, planet ? view.fov / 60 : Math.tan((Math.min(150, view.fov) * Math.PI) / 360));
    gl.uniform1f(this.at.planet, planet ? 1 : 0);
    gl.uniformMatrix3fv(this.at.turn, false, turnMatrix(planet ? { yaw: view.yaw, pitch: 0, roll: 0 } : view));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return this.canvas;
  }
}
