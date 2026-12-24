// A borda do recorte automático na placa de vídeo: a mesma conta de src/core/matteEdge.ts (matteEdgeCpu), rápida o
// bastante para a prévia tocando. Sem placa, quem desenha usa a conta do processador.
import { type MatteEdge, mattePasses, passSteps, TRIM_MAX } from '../core/matteEdge';
import { setMatteEdgePass } from '../core/render';

const VERT = `attribute vec2 p; varying vec2 v; void main() { v = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

const LEVEL = `precision highp float;
varying vec2 v;
uniform sampler2D matte, video;
uniform vec4 hair, skip, only; // rgb, tolerância (negativa: sem a regra)
uniform float firm, cut;
float near(vec3 c, vec4 k) {
  vec3 d = c - k.rgb;
  float y = dot(d, vec3(0.299, 0.587, 0.114));
  float lim = 0.02 + k.a * 0.6;
  return 1.0 - smoothstep(lim * 0.6, lim, sqrt(y * y + 0.8 * ((d.r - y) * (d.r - y) + (d.b - y) * (d.b - y))));
}
void main() {
  float a = texture2D(matte, v).a;
  float o = a;
  vec3 c = texture2D(video, v).rgb;
  if (only.a >= 0.0) o *= near(c, only);
  if (skip.a >= 0.0) o *= 1.0 - near(c, skip) * (1.0 - smoothstep(0.7, 0.95, a));
  if (hair.a >= 0.0) o = max(o, smoothstep(0.06, 0.22, a) * near(c, hair));
  o = max(0.0, (o - cut) / (1.0 - cut));
  float lo = 0.45 * firm;
  gl_FragColor = vec4(clamp((o - lo) / (1.0 - 2.0 * lo), 0.0, 1.0));
}`;

const MOVE = `precision highp float;
varying vec2 v;
uniform sampler2D matte;
uniform vec2 a, b; // as pontas do risco, em frações da imagem
uniform float steps, sgn;
void main() {
  float o = texture2D(matte, v).a;
  for (int i = 0; i < 96; i++) {
    if (float(i) > steps) break;
    float m = texture2D(matte, v + mix(a, b, float(i) / steps)).a;
    o = sgn > 0.0 ? max(o, m) : min(o, m);
  }
  gl_FragColor = vec4(o);
}`;

interface Program {
  p: WebGLProgram;
  u: (name: string) => WebGLUniformLocation | null;
}
interface Kit {
  cv: OffscreenCanvas;
  gl: WebGLRenderingContext;
  level: Program;
  move: Program;
  matte: WebGLTexture;
  video: WebGLTexture;
  side: { tex: WebGLTexture; fb: WebGLFramebuffer }[];
  w: number;
  h: number;
}

let kit: Kit | null = null;
let failed = false;

function program(gl: WebGLRenderingContext, frag: string): Program {
  const p = gl.createProgram()!;
  for (const [type, code] of [
    [gl.VERTEX_SHADER, VERT],
    [gl.FRAGMENT_SHADER, frag],
  ] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, code);
    gl.compileShader(s);
    gl.attachShader(p, s);
  }
  gl.bindAttribLocation(p, 0, 'p');
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'shader da borda');
  const known = new Map<string, WebGLUniformLocation | null>();
  return {
    p,
    u: (name) => {
      if (!known.has(name)) known.set(name, gl.getUniformLocation(p, name));
      return known.get(name)!;
    },
  };
}

function texture(gl: WebGLRenderingContext): WebGLTexture {
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}

function open(w: number, h: number): Kit | null {
  if (kit?.gl.isContextLost()) kit = null;
  if (!kit) {
    if (failed) return null;
    try {
      const cv = new OffscreenCanvas(w, h);
      const gl = cv.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true }) as WebGLRenderingContext | null;
      if (!gl) throw new Error('sem webgl');
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.disable(gl.BLEND);
      const side = [0, 1].map(() => ({ tex: texture(gl), fb: gl.createFramebuffer()! }));
      kit = { cv, gl, level: program(gl, LEVEL), move: program(gl, MOVE), matte: texture(gl), video: texture(gl), side, w: 0, h: 0 };
    } catch (e) {
      console.warn('Borda do recorte sem placa de vídeo:', e);
      failed = true;
      return null;
    }
  }
  const k = kit;
  if (k.w !== w || k.h !== h) {
    k.cv.width = w;
    k.cv.height = h;
    for (const s of k.side) {
      k.gl.bindTexture(k.gl.TEXTURE_2D, s.tex);
      k.gl.texImage2D(k.gl.TEXTURE_2D, 0, k.gl.RGBA, w, h, 0, k.gl.RGBA, k.gl.UNSIGNED_BYTE, null);
      k.gl.bindFramebuffer(k.gl.FRAMEBUFFER, s.fb);
      k.gl.framebufferTexture2D(k.gl.FRAMEBUFFER, k.gl.COLOR_ATTACHMENT0, k.gl.TEXTURE_2D, s.tex, 0);
    }
    k.w = w;
    k.h = h;
  }
  return k;
}

/** A borda pronta num canvas reaproveitado (desenhe-o logo), ou null sem placa. */
export function matteEdgeGl(matte: CanvasImageSource, w: number, h: number, e: MatteEdge, video: CanvasImageSource | null): OffscreenCanvas | null {
  const k = open(w, h);
  if (!k) return null;
  const { gl } = k;
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.viewport(0, 0, w, h);
  const passes = mattePasses(e);
  const upload = (unit: number, tex: WebGLTexture, img: CanvasImageSource) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img as TexImageSource);
  };
  if (video) upload(1, k.video, video);
  upload(0, k.matte, matte);
  const target = (i: number) => gl.bindFramebuffer(gl.FRAMEBUFFER, i === passes.length ? null : k.side[i % 2].fb);

  gl.useProgram(k.level.p);
  gl.uniform1i(k.level.u('matte'), 0);
  gl.uniform1i(k.level.u('video'), video ? 1 : 0);
  gl.uniform4f(k.level.u('hair'), ...(e.hair?.rgb ?? ([0, 0, 0] as const)), video && e.hair ? e.hair.tol : -1);
  gl.uniform4f(k.level.u('skip'), ...(e.skip?.rgb ?? ([0, 0, 0] as const)), video && e.skip ? e.skip.tol : -1);
  gl.uniform4f(k.level.u('only'), ...(e.only?.rgb ?? ([0, 0, 0] as const)), video && e.only ? e.only.tol : -1);
  gl.uniform1f(k.level.u('firm'), e.firm);
  gl.uniform1f(k.level.u('cut'), TRIM_MAX * e.trim);
  target(0);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

  gl.useProgram(k.move.p);
  gl.uniform1i(k.move.u('matte'), 0);
  passes.forEach((s, i) => {
    gl.bindTexture(gl.TEXTURE_2D, k.side[i % 2].tex);
    // A imagem está de cabeça para baixo na placa: o y anda ao contrário.
    gl.uniform2f(k.move.u('a'), (s.dx * s.from) / w, (-s.dy * s.from) / h);
    gl.uniform2f(k.move.u('b'), (s.dx * s.to) / w, (-s.dy * s.to) / h);
    gl.uniform1f(k.move.u('steps'), Math.min(95, passSteps(s)));
    gl.uniform1f(k.move.u('sgn'), s.sign);
    target(i + 1);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  });
  return gl.isContextLost() ? null : k.cv;
}

setMatteEdgePass(matteEdgeGl);
