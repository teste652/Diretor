// As transições na placa de vídeo (WebGL 1). Recebe os dois lados já compostos
// (cada um com posição, escala, opacidade e cor), em alfa pré-multiplicado, e
// devolve o quadro misturado. O mesmo programa serve ao TransitionPass (prévia
// parada, exportação, cache de render) e ao compositor da prévia tocando, então
// o que se vê tocando é o que sai no MP4.
import { TRANSITIONS, type TransitionDirection, type TransitionType } from '../core/transitions';
import { compileProgram, QUAD_VERT } from './colorShader';

/** Número de cada transição no shader (a ordem da lista). */
export const transitionIndex = (t: TransitionType): number => TRANSITIONS.findIndex((d) => d.id === t);

/** Direção do movimento da imagem, em coordenadas da tela (y para baixo). */
export function directionVector(d: TransitionDirection): [number, number] {
  return d === 'left' ? [-1, 0] : d === 'right' ? [1, 0] : d === 'up' ? [0, -1] : [0, 1];
}

const idx = (t: TransitionType) => `${transitionIndex(t)}.0`;

export const TRANSITION_FRAG = `
precision highp float;
uniform sampler2D u_a;
uniform sampler2D u_b;
uniform float u_p;
uniform float u_type;
uniform vec2 u_dir;
uniform vec2 u_res;
uniform float u_seed;
uniform float u_flip;
varying vec2 v_uv;

vec2 src(vec2 uv) { return vec2(uv.x, u_flip > 0.5 ? 1.0 - uv.y : uv.y); }
// Fora do quadro: transparente (empurrar e deslizar tiram a imagem da tela).
vec4 A(vec2 uv) { if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec4(0.0); return texture2D(u_a, src(uv)); }
vec4 B(vec2 uv) { if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec4(0.0); return texture2D(u_b, src(uv)); }
// Presa à borda (desfoques e zoom: a borda do quadro se repete, sem moldura escura).
vec4 Ac(vec2 uv) { return texture2D(u_a, src(clamp(uv, 0.0, 1.0))); }
vec4 Bc(vec2 uv) { return texture2D(u_b, src(clamp(uv, 0.0, 1.0))); }
vec4 over(vec4 top, vec4 bottom) { return top + bottom * (1.0 - top.a); }
float ease(float x) { x = clamp(x, 0.0, 1.0); return x < 0.5 ? 4.0 * x * x * x : 1.0 - pow(-2.0 * x + 2.0, 3.0) / 2.0; }
// Velocidade de ease (a derivada): 0 nas pontas, 3 no meio.
float speed(float x) { x = clamp(x, 0.0, 1.0); return x < 0.5 ? 12.0 * x * x : 12.0 * (1.0 - x) * (1.0 - x); }
// Clareia como luz (tela), em alfa pré-multiplicado.
vec4 screen(vec4 base, vec3 light) {
  vec3 l = clamp(light, 0.0, 1.0);
  float m = max(l.r, max(l.g, l.b));
  return vec4(base.rgb + l - base.rgb * l, base.a + m - base.a * m);
}

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; }
  return v;
}

vec4 blurA(vec2 uv, float r) {
  if (r < 0.0005) return Ac(uv);
  float asp = u_res.x / u_res.y;
  vec4 acc = vec4(0.0);
  for (int i = 0; i < 32; i++) {
    float fi = float(i) + 0.5;
    float rad = sqrt(fi / 32.0) * r;
    float ang = fi * 2.39996323;
    acc += Ac(uv + vec2(cos(ang) / asp, sin(ang)) * rad);
  }
  return acc / 32.0;
}
vec4 blurB(vec2 uv, float r) {
  if (r < 0.0005) return Bc(uv);
  float asp = u_res.x / u_res.y;
  vec4 acc = vec4(0.0);
  for (int i = 0; i < 32; i++) {
    float fi = float(i) + 0.5;
    float rad = sqrt(fi / 32.0) * r;
    float ang = fi * 2.39996323;
    acc += Bc(uv + vec2(cos(ang) / asp, sin(ang)) * rad);
  }
  return acc / 32.0;
}
// Rastro do centro para fora: a imagem na escala s, esticada até s × (1 + k).
vec4 radialA(vec2 uv, float s, float k) {
  vec4 acc = vec4(0.0);
  for (int i = 0; i < 24; i++) {
    float sc = s * (1.0 + k * float(i) / 23.0);
    acc += Ac(0.5 + (uv - 0.5) / sc);
  }
  return acc / 24.0;
}
vec4 radialB(vec2 uv, float s, float k) {
  vec4 acc = vec4(0.0);
  for (int i = 0; i < 24; i++) {
    float sc = s * (1.0 + k * float(i) / 23.0);
    acc += Bc(0.5 + (uv - 0.5) / sc);
  }
  return acc / 24.0;
}
// Espelhada para fora do quadro (o giro mostra os cantos: a imagem continua, sem moldura escura).
vec2 mir(vec2 uv) { vec2 m = mod(uv, 2.0); return mix(m, 2.0 - m, step(1.0, m)); }
vec4 Am(vec2 uv) { return texture2D(u_a, src(mir(uv))); }
vec4 Bm(vec2 uv) { return texture2D(u_b, src(mir(uv))); }
// O ponto da imagem que cai em uv com ela girada de a (rad, horário na tela) e ampliada s vezes, em volta do meio.
vec2 turned(vec2 uv, float a, float s) {
  float asp = u_res.x / u_res.y;
  vec2 d = (uv - 0.5) * vec2(asp, 1.0);
  float c = cos(a);
  float n = sin(a);
  d = vec2(c * d.x + n * d.y, c * d.y - n * d.x) / s;
  return d / vec2(asp, 1.0) + 0.5;
}
vec4 pushAt(vec2 uv, float e) { return over(B(uv - u_dir * (e - 1.0)), A(uv - u_dir * e)); }

void main() {
  vec2 uv = v_uv;
  float p = clamp(u_p, 0.0, 1.0);
  float asp = u_res.x / u_res.y;
  vec4 c;
  if (u_type < ${idx('fadeBlack')} - 0.5) {
    c = mix(A(uv), B(uv), smoothstep(0.0, 1.0, p));
  } else if (u_type < ${idx('flashWhite')} - 0.5) {
    c = p < 0.5 ? A(uv) * (1.0 - smoothstep(0.0, 0.5, p)) : B(uv) * smoothstep(0.5, 1.0, p);
  } else if (u_type < ${idx('push')} - 0.5) {
    vec4 base = mix(A(uv), B(uv), smoothstep(0.42, 0.58, p));
    float w = pow(max(0.0, 1.0 - abs(p - 0.5) * 2.0), 1.6);
    c = mix(base, vec4(1.0), w);
  } else if (u_type < ${idx('slide')} - 0.5) {
    c = pushAt(uv, ease(p));
  } else if (u_type < ${idx('wipe')} - 0.5) {
    float e = 1.0 - pow(1.0 - p, 3.0);
    // A cena nova cobre de 0 até e ao longo do movimento; uma sombra curta cai na antiga, na frente da borda.
    float x = dot(uv - 0.5, u_dir) + 0.5;
    float sh = 0.35 * (1.0 - smoothstep(0.0, 0.04, x - e)) * step(e, x) * step(0.001, e) * step(e, 0.999);
    vec4 a = A(uv);
    c = over(B(uv - u_dir * (e - 1.0)), vec4(a.rgb * (1.0 - sh), a.a));
  } else if (u_type < ${idx('iris')} - 0.5) {
    float soft = 0.06;
    float x = dot(uv - 0.5, u_dir) + 0.5;
    float edge = mix(-soft, 1.0 + soft, ease(p));
    float m = 1.0 - smoothstep(edge - soft, edge + soft, x);
    c = mix(A(uv), B(uv), m);
  } else if (u_type < ${idx('zoom')} - 0.5) {
    float soft = 0.03;
    float R = length(vec2(asp, 1.0) * 0.5) + soft;
    float r = mix(-soft, R + soft, ease(p));
    float m = 1.0 - smoothstep(r - soft, r + soft, length((uv - 0.5) * vec2(asp, 1.0)));
    c = mix(A(uv), B(uv), m);
  } else if (u_type < ${idx('whip')} - 0.5) {
    float sA = 1.0 + pow(clamp(p * 2.0, 0.0, 1.0), 2.0);
    float sB = 1.0 + pow(clamp(2.0 - p * 2.0, 0.0, 1.0), 2.0);
    c = mix(Ac(0.5 + (uv - 0.5) / sA), Bc(0.5 + (uv - 0.5) / sB), smoothstep(0.42, 0.58, p));
  } else if (u_type < ${idx('blurDissolve')} - 0.5) {
    float e = ease(p);
    float len = 0.07 * speed(p);
    vec4 acc = vec4(0.0);
    for (int i = 0; i < 32; i++) {
      float o = (float(i) / 31.0 - 0.5) * len;
      acc += pushAt(uv + u_dir * o, e);
    }
    c = acc / 32.0;
  } else if (u_type < ${idx('zoomBlur')} - 0.5) {
    float R = 0.035;
    vec4 a = blurA(uv, R * smoothstep(0.0, 0.7, p));
    vec4 b = blurB(uv, R * (1.0 - smoothstep(0.3, 1.0, p)));
    c = mix(a, b, smoothstep(0.25, 0.75, p));
  } else if (u_type < ${idx('lightLeak')} - 0.5) {
    float k = p < 0.5 ? p * 2.0 : (1.0 - p) * 2.0;
    float s = 1.0 + 0.8 * k * k;
    float st = 0.45 * k * k;
    float m = smoothstep(0.44, 0.56, p);
    c = vec4(0.0);
    if (m < 1.0) c += (1.0 - m) * radialA(uv, s, st);
    if (m > 0.0) c += m * radialB(uv, s, st);
  } else if (u_type < ${idx('filmBurn')} - 0.5) {
    vec4 base = mix(A(uv), B(uv), smoothstep(0.35, 0.65, p));
    vec2 q = vec2(uv.x * asp, uv.y);
    float env = pow(sin(3.14159265 * p), 1.2) * 1.15;
    vec3 light = vec3(0.0);
    for (int i = 0; i < 3; i++) {
      float fi = float(i);
      float sx = fract(u_seed * 7.13 + fi * 0.37);
      float cx = mix(-0.5, asp + 0.5, clamp(p * (0.75 + 0.2 * fi) + sx * 0.25 - 0.1 * fi, 0.0, 1.0));
      float cy = mix(0.05, 0.95, fract(sx * 1.7 + fi * 0.41));
      float rr = 0.45 + 0.25 * fract(sx * 3.1 + fi * 0.5);
      vec2 d = q - vec2(cx, cy);
      float g = exp(-dot(d, d) / (rr * rr));
      vec3 col = i == 0 ? vec3(1.0, 0.48, 0.12) : (i == 1 ? vec3(1.0, 0.22, 0.28) : vec3(1.0, 0.82, 0.42));
      light += col * g;
    }
    // Um véu quente bem leve na tela toda, como luz entrando pela lateral da câmera.
    light += vec3(0.35, 0.16, 0.05) * smoothstep(0.0, 1.0, 1.0 - uv.x);
    c = screen(base, light * env);
  } else if (u_type < ${idx('spin')} - 0.5) {
    vec2 q = vec2(uv.x * asp, uv.y);
    float n = fbm(q * 2.2 + vec2(u_seed * 17.0, p * 0.9));
    vec2 origin = vec2(fract(u_seed * 3.7) > 0.5 ? asp : 0.0, fract(u_seed * 5.3));
    // Distância até o canto em que a queima nasce (0 a 1) e o quanto ela já se espalhou (sobe até o meio e volta).
    float dist = length(q - origin) / length(vec2(asp, 1.0));
    float env = pow(max(0.0, 1.0 - abs(2.0 * p - 1.0)), 1.4) * 1.6;
    float heat = env - dist * 0.95 + (n - 0.5) * 0.8;
    vec4 base = mix(A(uv), B(uv), smoothstep(0.42, 0.58, p));
    vec3 burn = vec3(1.0, 0.32, 0.04) * smoothstep(0.0, 0.35, heat) + vec3(0.0, 0.45, 0.25) * smoothstep(0.3, 0.7, heat) + vec3(0.0, 0.2, 0.6) * smoothstep(0.65, 1.0, heat);
    c = screen(base, burn);
  } else if (u_type < ${idx('speedRamp')} - 0.5) {
    // Giro: a cena antiga gira cada vez mais rápido até um quarto de volta; a nova chega do outro quarto e freia.
    float sgn = u_dir.x + u_dir.y < 0.0 ? -1.0 : 1.0;
    float qa = clamp(p * 2.0, 0.0, 1.0);
    float qb = clamp(2.0 - p * 2.0, 0.0, 1.0);
    float quarter = 1.5707963;
    float aA = sgn * quarter * qa * qa * qa;
    float aB = -sgn * quarter * qb * qb * qb;
    // Rastro em arco, do tamanho da velocidade do giro naquele instante.
    float lenA = 0.5 * qa * qa;
    float lenB = 0.5 * qb * qb;
    float sA = 1.0 + 0.3 * qa * qa;
    float sB = 1.0 + 0.3 * qb * qb;
    float m = smoothstep(0.44, 0.56, p);
    vec4 acc = vec4(0.0);
    for (int i = 0; i < 24; i++) {
      float o = float(i) / 23.0 - 0.5;
      if (m < 1.0) acc += (1.0 - m) * Am(turned(uv, aA + sgn * o * lenA, sA));
      if (m > 0.0) acc += m * Bm(turned(uv, aB + sgn * o * lenB, sB));
    }
    c = acc / 24.0;
  } else {
    // Rampa de velocidade: corte seco no meio (cada lado só anda mais rápido; o desenho normal nem passa por aqui).
    c = p < 0.5 ? A(uv) : B(uv);
  }
  gl_FragColor = clamp(c, 0.0, 1.0);
}`;

export interface TransitionUniforms {
  type: TransitionType;
  progress: number;
  direction: TransitionDirection;
  seed: number;
}

/** O programa das transições num contexto WebGL: as texturas dos dois lados nas unidades 0 (A) e 1 (B). */
export class TransitionProgram {
  readonly prog: WebGLProgram;
  private loc: Record<string, WebGLUniformLocation | null> = {};

  constructor(private gl: WebGLRenderingContext) {
    this.prog = compileProgram(gl, QUAD_VERT, TRANSITION_FRAG);
    for (const n of ['u_rect', 'u_size', 'u_a', 'u_b', 'u_p', 'u_type', 'u_dir', 'u_res', 'u_seed', 'u_flip']) this.loc[n] = gl.getUniformLocation(this.prog, n);
  }

  /**
   * Usa o programa com os números da transição. `size` é o tamanho do destino em pixels; `flip`: as texturas vêm de
   * um framebuffer (de cabeça para baixo).
   */
  use(u: TransitionUniforms, size: [number, number], flip: boolean): void {
    const gl = this.gl;
    const L = this.loc;
    gl.useProgram(this.prog);
    gl.uniform2f(L.u_size, size[0], size[1]);
    gl.uniform2f(L.u_res, size[0], size[1]);
    gl.uniform1i(L.u_a, 0);
    gl.uniform1i(L.u_b, 1);
    gl.uniform1f(L.u_p, u.progress);
    gl.uniform1f(L.u_type, transitionIndex(u.type));
    const [dx, dy] = directionVector(u.direction);
    gl.uniform2f(L.u_dir, dx, dy);
    gl.uniform1f(L.u_seed, u.seed);
    gl.uniform1f(L.u_flip, flip ? 1 : 0);
  }

  /** Desenha o quadro inteiro (0, 0, w, h). */
  draw(w: number, h: number): void {
    const gl = this.gl;
    gl.uniform4f(this.loc.u_rect, 0, 0, w, h);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  dispose(): void {
    this.gl.deleteProgram(this.prog);
  }
}
