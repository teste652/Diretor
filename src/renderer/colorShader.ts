// A cor na placa de vídeo: o mesmo passo a passo de src/core/color/grade.ts, em
// GLSL (WebGL 1, para valer também no compositor da prévia tocando). Usado pelo
// compositor WebGL (prévia tocando) e pelo ColorPass (prévia parada, exportação,
// tela Cor), sempre com os números de `uniformsFromValues`.
import { type ColorUniforms, type CompiledCurve, CONTRAST_PIVOT } from '../core/color/grade';

/** Giro de um retângulo em volta de um ponto (pixels do canvas), em radianos no sentido horário. */
export interface Turn {
  x: number;
  y: number;
  a: number;
}

/** O vértice do compositor: um retângulo em pixels do canvas (girado em volta de um ponto, na camada plana girada). */
export const QUAD_VERT = `
attribute vec2 a_pos;
uniform vec4 u_rect; // x, y, largura, altura em pixels do canvas
uniform vec2 u_size; // tamanho do canvas
uniform vec3 u_turn; // giro da camada plana: o ponto (pixels do canvas) e o ângulo (radianos, horário); 0 = sem giro
varying vec2 v_uv;
void main() {
  vec2 p = u_rect.xy + a_pos * u_rect.zw;
  if (u_turn.z != 0.0) {
    vec2 d = p - u_turn.xy;
    float c = cos(u_turn.z);
    float s = sin(u_turn.z);
    p = u_turn.xy + vec2(c * d.x - s * d.y, s * d.x + c * d.y);
  }
  vec2 clip = p / u_size * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  v_uv = a_pos;
}`;

const GRADE_GLSL = `
precision highp float;
uniform vec3 u_wb;
uniform float u_ck;
uniform vec2 u_hs;
uniform vec3 u_lift;
uniform vec3 u_gexp;
uniform vec3 u_gain;
uniform vec2 u_sv;
uniform vec4 u_cn;
uniform vec4 u_cvM[8];
uniform vec4 u_cvR[8];
uniform vec4 u_cvG[8];
uniform vec4 u_cvB[8];
uniform sampler2D u_lut;
uniform float u_lutN;
uniform float u_lutA;
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

float eotf(float e) { return e <= 0.04045 ? e / 12.92 : pow((e + 0.055) / 1.055, 2.4); }
float oetf(float l) { return l <= 0.0031308 ? l * 12.92 : 1.055 * pow(l, 1.0 / 2.4) - 0.055; }
float contrastC(float x, float k) {
  const float P = ${CONTRAST_PIVOT.toFixed(4)};
  return x < P ? P * pow(x / P, k) : 1.0 - (1.0 - P) * pow((1.0 - x) / (1.0 - P), k);
}
float toneHS(float Y, float hl, float sh) {
  float wH = smoothstep(0.4, 1.0, Y);
  float dH = hl > 0.0 ? 0.22 * hl * wH * (1.15 - Y) : 0.22 * hl * wH * Y;
  float wS = (1.0 - smoothstep(0.0, 0.6, Y)) * smoothstep(0.0, 0.08, Y);
  float dS = sh > 0.0 ? 0.15 * sh * wS * (1.0 - Y) : 0.25 * sh * wS * Y;
  return Y + dH + dS;
}
float curveAt(vec4 p[8], float n, float x) {
  if (x <= p[0].x) return p[0].y;
  float last = p[0].y;
  for (int i = 0; i < 7; i++) {
    if (float(i) >= n - 1.0) break;
    vec4 a = p[i];
    vec4 b = p[i + 1];
    if (x <= b.x) {
      float h = b.x - a.x;
      float t = (x - a.x) / h;
      float t2 = t * t;
      float t3 = t2 * t;
      return (2.0 * t3 - 3.0 * t2 + 1.0) * a.y + (t3 - 2.0 * t2 + t) * h * a.z + (-2.0 * t3 + 3.0 * t2) * b.y + (t3 - t2) * h * b.z;
    }
    last = b.y;
  }
  return last;
}
vec3 lutSample(vec3 c) {
  float N = u_lutN;
  float b = c.b * (N - 1.0);
  float b0 = min(floor(b), N - 2.0);
  float f = b - b0;
  float x = c.r * (N - 1.0) + 0.5;
  float y = (c.g * (N - 1.0) + 0.5) / N;
  vec3 s0 = texture2D(u_lut, vec2((b0 * N + x) / (N * N), y)).rgb;
  vec3 s1 = texture2D(u_lut, vec2(((b0 + 1.0) * N + x) / (N * N), y)).rgb;
  return mix(s0, s1, f);
}
vec3 gradeColor(vec3 c) {
  vec3 e = vec3(
    oetf(clamp(eotf(c.r) * u_wb.r, 0.0, 1.0)),
    oetf(clamp(eotf(c.g) * u_wb.g, 0.0, 1.0)),
    oetf(clamp(eotf(c.b) * u_wb.b, 0.0, 1.0)));
  if (u_ck != 1.0) e = vec3(contrastC(e.r, u_ck), contrastC(e.g, u_ck), contrastC(e.b, u_ck));
  if (u_hs.x != 0.0 || u_hs.y != 0.0) {
    float Y = dot(e, LUMA);
    float Y2 = toneHS(Y, u_hs.x, u_hs.y);
    if (Y > 1e-4) e *= min(Y2 / Y, 8.0);
    else e += vec3(Y2 - Y);
    e = clamp(e, 0.0, 1.0);
  }
  e = clamp(pow(max(e + u_lift * (1.0 - e), 0.0), u_gexp) * u_gain, 0.0, 1.0);
  if (u_sv.x != 1.0 || u_sv.y != 0.0) {
    float Y = dot(e, LUMA);
    float C = max(e.r, max(e.g, e.b)) - min(e.r, min(e.g, e.b));
    float k = u_sv.x * (1.0 + u_sv.y * (1.0 - smoothstep(0.0, 0.7, C)));
    e = clamp(vec3(Y) + (e - vec3(Y)) * k, 0.0, 1.0);
  }
  if (u_cn.x > 0.0) e = vec3(curveAt(u_cvM, u_cn.x, e.r), curveAt(u_cvM, u_cn.x, e.g), curveAt(u_cvM, u_cn.x, e.b));
  if (u_cn.y > 0.0) e.r = curveAt(u_cvR, u_cn.y, e.r);
  if (u_cn.z > 0.0) e.g = curveAt(u_cvG, u_cn.z, e.g);
  if (u_cn.w > 0.0) e.b = curveAt(u_cvB, u_cn.w, e.b);
  e = clamp(e, 0.0, 1.0);
  if (u_lutA > 0.0) e = e + (lutSample(e) - e) * u_lutA;
  return clamp(e, 0.0, 1.0);
}
`;

/** O fragmento de um vídeo com cor: a mesma composição do compositor (alfa pré-multiplicado). */
export const GRADE_FRAG = `${GRADE_GLSL}
uniform sampler2D u_tex;
uniform float u_alpha;
varying vec2 v_uv;
void main() {
  vec3 c = texture2D(u_tex, v_uv).rgb;
  gl_FragColor = vec4(gradeColor(c), 1.0) * u_alpha;
}`;

export function compileProgram(gl: WebGLRenderingContext, vert: string, frag: string): WebGLProgram {
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
    return s;
  };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, vert));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, frag));
  // a_pos na posição 0 em todos os programas: o mesmo retângulo serve para todos.
  gl.bindAttribLocation(prog, 0, 'a_pos');
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'programa');
  return prog;
}

/** A LUT 3D numa textura 2D (as fatias de azul lado a lado): N² × N. */
export function lutTextureData(data: Uint8Array, N: number): Uint8Array {
  const out = new Uint8Array(N * N * N * 4);
  for (let k = 0; k < N; k++)
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const s = ((k * N + j) * N + i) * 3;
        const d = (j * N * N + k * N + i) * 4;
        out[d] = data[s];
        out[d + 1] = data[s + 1];
        out[d + 2] = data[s + 2];
        out[d + 3] = 255;
      }
  return out;
}

const curveVec = (c: CompiledCurve | null | undefined): { n: number; v: Float32Array } => {
  const v = new Float32Array(32);
  if (!c) return { n: 0, v };
  for (let i = 0; i < c.x.length && i < 8; i++) v.set([c.x[i], c.y[i], c.m[i], 0], i * 4);
  return { n: c.x.length, v };
};

/** O programa da cor num contexto: posições dos uniforms, texturas das LUTs e como preencher tudo. */
export class GradeProgram {
  readonly prog: WebGLProgram;
  private loc: Record<string, WebGLUniformLocation | null> = {};
  private luts = new Map<string, WebGLTexture>();
  private blank: WebGLTexture;

  constructor(private gl: WebGLRenderingContext) {
    this.prog = compileProgram(gl, QUAD_VERT, GRADE_FRAG);
    for (const n of ['u_rect', 'u_size', 'u_turn', 'u_alpha', 'u_tex', 'u_wb', 'u_ck', 'u_hs', 'u_lift', 'u_gexp', 'u_gain', 'u_sv', 'u_cn', 'u_cvM', 'u_cvR', 'u_cvG', 'u_cvB', 'u_lut', 'u_lutN', 'u_lutA'])
      this.loc[n] = gl.getUniformLocation(this.prog, n);
    // Uma textura vazia na unidade da LUT quando não há look (o sampler sempre aponta para algo válido).
    this.blank = this.texture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  }

  private texture(px: Uint8Array, w: number, h: number): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return tex;
  }

  private lutTexture(lut: NonNullable<ColorUniforms['lut']>): WebGLTexture {
    let t = this.luts.get(lut.key);
    if (!t) {
      t = this.texture(lutTextureData(lut.data, lut.size), lut.size * lut.size, lut.size);
      if (this.luts.size > 24) {
        const [k, old] = this.luts.entries().next().value!;
        this.gl.deleteTexture(old);
        this.luts.delete(k);
      }
      this.luts.set(lut.key, t);
    }
    return t;
  }

  /** Usa o programa e preenche a cor. A textura do vídeo fica na unidade 0, a da LUT na 1. */
  use(u: ColorUniforms, size: [number, number]): void {
    const gl = this.gl;
    const L = this.loc;
    gl.useProgram(this.prog);
    gl.uniform2f(L.u_size, size[0], size[1]);
    gl.uniform1i(L.u_tex, 0);
    gl.uniform1i(L.u_lut, 1);
    gl.uniform3fv(L.u_wb, u.wb);
    gl.uniform1f(L.u_ck, u.contrastK);
    gl.uniform2f(L.u_hs, u.hl, u.sh);
    gl.uniform3fv(L.u_lift, u.lift);
    gl.uniform3fv(L.u_gexp, u.gammaExp);
    gl.uniform3fv(L.u_gain, u.gain);
    gl.uniform2f(L.u_sv, u.sat, u.vib);
    const cm = curveVec(u.curves?.master);
    const cr = curveVec(u.curves?.r);
    const cg = curveVec(u.curves?.g);
    const cb = curveVec(u.curves?.b);
    gl.uniform4f(L.u_cn, cm.n, cr.n, cg.n, cb.n);
    gl.uniform4fv(L.u_cvM, cm.v);
    gl.uniform4fv(L.u_cvR, cr.v);
    gl.uniform4fv(L.u_cvG, cg.v);
    gl.uniform4fv(L.u_cvB, cb.v);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, u.lut ? this.lutTexture(u.lut) : this.blank);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1f(L.u_lutN, u.lut?.size ?? 2);
    gl.uniform1f(L.u_lutA, u.lut ? u.lutAmount : 0);
  }

  /** O retângulo com a cor; `turn` gira em volta do ponto (pixels do canvas, radianos no sentido horário). */
  quad(x: number, y: number, w: number, h: number, alpha: number, turn?: Turn): void {
    const gl = this.gl;
    gl.uniform4f(this.loc.u_rect, x, y, w, h);
    gl.uniform3f(this.loc.u_turn, turn?.x ?? 0, turn?.y ?? 0, turn?.a ?? 0);
    gl.uniform1f(this.loc.u_alpha, Math.min(1, Math.max(0, alpha)));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  dispose(): void {
    for (const t of this.luts.values()) this.gl.deleteTexture(t);
    this.luts.clear();
    this.gl.deleteTexture(this.blank);
    this.gl.deleteProgram(this.prog);
  }
}
