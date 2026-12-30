// O vidro (liquid glass) na placa de vídeo, em WebGL 1: o mesmo desenho no compositor da prévia tocando
// (glCompositor.ts) e no caminho do canvas comum (glassPass.ts: prévia parada, exportação, galerias).
//
// 1. o pedaço do quadro que está atrás do vidro é copiado; com desfoque, ele encolhe pela metade algumas vezes e passa
//    por um desfoque gaussiano pequeno (barato em qualquer tamanho de desfoque);
// 2. um retângulo em volta do vidro: cada ponto da tela é levado para o plano da forma (vale girada, esticada e no 3D),
//    onde a distância até a borda diz o quanto a luz entorta, onde passa o fio de luz e onde cai a sombra.
import { BEND_REACH, type GlassField, type GlassFrame, RAINBOW_SPLIT } from '../core/glass';
import { compileProgram } from './colorShader';

const PASS_VERT = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  gl_Position = vec4(a_pos * 2.0 - 1.0, 0.0, 1.0);
  v_uv = a_pos;
}`;

/** O pedaço (`u_roi`) do canvas lido da imagem que cobre `u_src`: daqui em diante, a linha 0 é a de cima. */
const TAKE_FRAG = `
precision highp float;
uniform sampler2D u_tex;
uniform vec4 u_roi;
uniform vec4 u_src;
uniform float u_flip;
varying vec2 v_uv;
void main() {
  vec2 q = (u_roi.xy + v_uv * u_roi.zw - u_src.xy) / u_src.zw;
  if (u_flip > 0.5) q.y = 1.0 - q.y;
  gl_FragColor = texture2D(u_tex, q);
}`;

const COPY_FRAG = `
precision highp float;
uniform sampler2D u_tex;
varying vec2 v_uv;
void main() { gl_FragColor = texture2D(u_tex, v_uv); }`;

const BLUR_FRAG = `
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_step;
uniform float u_sigma;
varying vec2 v_uv;
void main() {
  vec4 sum = texture2D(u_tex, v_uv);
  float all = 1.0;
  for (int i = 1; i <= 13; i++) {
    float x = float(i);
    if (x > u_sigma * 3.0 + 1.0) break;
    float w = exp(-0.5 * x * x / (u_sigma * u_sigma));
    sum += (texture2D(u_tex, v_uv + u_step * x) + texture2D(u_tex, v_uv - u_step * x)) * w;
    all += 2.0 * w;
  }
  gl_FragColor = sum / all;
}`;

const GLASS_VERT = `
attribute vec2 a_pos;
uniform vec4 u_box;   // onde o retângulo está no canvas do projeto
uniform vec2 u_shift; // de quanto o destino começa depois do canto do canvas do projeto
uniform vec2 u_size;  // tamanho do destino
varying vec2 v_p;
void main() {
  v_p = u_box.xy + a_pos * u_box.zw;
  vec2 c = (v_p - u_shift) / u_size * 2.0 - 1.0;
  gl_Position = vec4(c.x, -c.y, 0.0, 1.0);
}`;

const GLASS_FRAG = `
precision highp float;
varying vec2 v_p;
uniform sampler2D u_back;
uniform sampler2D u_field;
uniform sampler2D u_mask;
uniform vec4 u_roi;
uniform mat3 u_inv;
uniform int u_kind; // 0 retângulo, 1 elipse, 2 desenho
uniform vec2 u_half;
uniform float u_radius;
uniform vec2 u_span;
uniform vec2 u_fsize;
uniform float u_range;
uniform float u_bevel;
uniform float u_bend;
uniform float u_zoom;
uniform float u_shine;
uniform float u_rainbow;
uniform vec4 u_tint;
uniform float u_opacity;
uniform vec2 u_center;
uniform vec2 u_light;
uniform float u_rim;
uniform vec3 u_shadow; // força, maciez, para baixo (px)
uniform float u_masked; // 0 sem máscara, 1 mostra dentro, 2 esconde dentro

vec2 local(vec2 p) {
  vec3 h = u_inv * vec3(p, 1.0);
  return h.xy / max(h.z, 1e-9);
}
float roundRect(vec2 l, float r) {
  vec2 q = abs(l) - u_half + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
float texel(vec2 i) {
  vec4 c = texture2D(u_field, (clamp(i, vec2(0.0), u_fsize - 1.0) + 0.5) / u_fsize);
  return ((c.r * 65280.0 + c.g * 255.0) / 65535.0 * 2.0 - 1.0) * u_range;
}
float field(vec2 l) {
  // 16 bits não se misturam pela placa: a mistura dos quatro vizinhos é feita aqui.
  vec2 q = (l / u_span + 0.5) * u_fsize - 0.5;
  vec2 i = floor(q);
  vec2 f = q - i;
  float d = mix(mix(texel(i), texel(i + vec2(1.0, 0.0)), f.x), mix(texel(i + vec2(0.0, 1.0)), texel(i + 1.0), f.x), f.y);
  return d + length(max(abs(l) - u_span * 0.5, 0.0));
}
/** Distância até a borda (px da forma, negativa dentro). r: o raio dos cantos do retângulo. */
float dist(vec2 l, float r) {
  if (u_kind == 0) return roundRect(l, r);
  if (u_kind == 1) {
    float a = length(l / u_half);
    float b = length(l / (u_half * u_half));
    return b < 1e-7 ? -min(u_half.x, u_half.y) : a * (a - 1.0) / b;
  }
  return field(l);
}
vec4 back(vec2 p) {
  return texture2D(u_back, (p - u_roi.xy) / u_roi.zw);
}

void main() {
  vec3 h = u_inv * vec3(v_p, 1.0);
  if (h.z <= 0.0) discard;
  vec2 l = h.xy / h.z;
  // O relevo do vidro: num canto vivo ele é mais redondo que o contorno, senão a luz faria uma dobra na diagonal.
  float soft = max(u_radius, u_bevel);
  float e = dist(l, soft);
  vec2 lx = local(v_p + vec2(1.0, 0.0));
  vec2 ly = local(v_p + vec2(0.0, 1.0));
  vec2 g = vec2(dist(lx, soft) - e, dist(ly, soft) - e);
  // px da forma por pixel da tela, na direção da borda (no meio, onde nenhuma borda manda, ela some aos poucos)
  float per = max(length(g), max(1e-6, 0.6 * min(length(lx - l), length(ly - l))));
  vec2 n = g / per;
  float d = dist(l, u_radius) / per;

  float cov = clamp(0.5 - d, 0.0, 1.0);
  float shade = 0.0;
  if (u_shadow.x > 0.0 && cov < 1.0) {
    float s = dist(local(v_p - vec2(0.0, u_shadow.z)), u_radius) / per;
    float k = clamp(0.5 - 0.5 * s / u_shadow.y, 0.0, 1.0);
    shade = u_shadow.x * 0.6 * k * k * (3.0 - 2.0 * k);
  }
  vec4 col = vec4(0.0);
  if (cov > 0.0) {
    // Três pontos dentro do pixel, da borda para o meio: na beirada a imagem vem tão espremida que um só tremeria.
    vec2 mid = u_center + (v_p - u_center) / u_zoom;
    float s = u_rainbow * ${RAINBOW_SPLIT.toFixed(2)};
    for (int i = -1; i <= 1; i++) {
      float f = 1.0 - clamp((float(i) * 0.33 * per - e) / u_bevel, 0.0, 1.0);
      // Borda em quarto de círculo: quase não entorta por dentro e entorta muito na beirada.
      float lens = 1.0 - sqrt(max(0.0, 1.0 - f * f * 0.998));
      vec2 off = -n * u_bend * ${BEND_REACH.toFixed(2)} * u_bevel * lens / per / u_zoom;
      vec4 one = back(mid + off);
      if (s > 0.0 && lens > 0.0) {
        one.r = back(mid + off * (1.0 - s)).r;
        one.b = back(mid + off * (1.0 + s)).b;
        one.a = max(one.a, max(one.r, one.b));
      }
      col += one / 3.0;
    }
    // As cores de trás um pouco mais vivas: o vidro não fica com cara de papel vegetal.
    col.rgb = clamp(mix(vec3(dot(col.rgb, vec3(0.299, 0.587, 0.114))), col.rgb, 1.2), 0.0, col.a);
    vec3 near = col.rgb;
    col = mix(col, vec4(u_tint.rgb, 1.0), u_tint.a);

    // A luz: um fio na beirada, outro mais fraco por dentro e um clarão macio, mais fortes do lado da luz e do lado oposto.
    vec2 opp = 2.0 * u_center - u_light;
    float a = max(0.0, dot(n, normalize(u_light - v_p)));
    float b = max(0.0, dot(n, normalize(opp - v_p)));
    float front = a * a * a;
    float rear = b * b * b;
    float depth = max(0.0, -d);
    float line = 1.0 - smoothstep(u_rim * 0.6, u_rim * 1.5, depth);
    float q = (depth - u_rim * 4.2) / u_rim;
    float second = exp(-q * q * 0.8) * min(1.0, u_bevel / per / (u_rim * 6.0));
    float glow = exp(-depth / max(u_rim, 0.4 * u_bevel / per));
    float w = (depth - u_rim * 2.3) / (u_rim * 1.1);
    col.rgb *= 1.0 - 0.35 * u_shine * exp(-w * w);
    float light = line * (0.55 + 1.1 * front + 0.6 * rear) + second * (0.12 + 0.3 * front + 0.4 * rear) + glow * (0.05 + 0.26 * front + 0.14 * rear);
    light = clamp(light * u_shine * 1.25, 0.0, 1.0);
    vec3 ray = mix(vec3(1.0), clamp(near * 1.7 + 0.12, 0.0, 1.0), 0.3);
    col = vec4(col.rgb + (1.0 - col.rgb) * ray * light, max(col.a, light));
  }
  vec4 o = col * cov + vec4(0.0, 0.0, 0.0, shade) * (1.0 - cov);
  if (u_masked > 0.5) {
    vec2 m = l / (u_half * 2.0) + 0.5;
    float k = m.x >= 0.0 && m.x <= 1.0 && m.y >= 0.0 && m.y <= 1.0 ? texture2D(u_mask, m).a : 0.0;
    o *= u_masked > 1.5 ? 1.0 - k : k;
  }
  gl_FragColor = o * u_opacity;
}`;

const PROGS = { take: [PASS_VERT, TAKE_FRAG], copy: [PASS_VERT, COPY_FRAG], blur: [PASS_VERT, BLUR_FRAG], glass: [GLASS_VERT, GLASS_FRAG] } as const;
type ProgName = keyof typeof PROGS;
interface Prog {
  prog: WebGLProgram;
  loc: Map<string, WebGLUniformLocation | null>;
}

/** Quantas vezes o quadro encolhe pela metade antes do desfoque, e o desvio que falta no tamanho encolhido. */
export function blurPlan(sigma: number): { halves: number; sigma: number } {
  if (sigma < 0.3) return { halves: 0, sigma: 0 };
  let n = 0;
  while (sigma / 2 ** n > 4 && n < 6) n++;
  // Encolher e esticar de volta já desfocam um pouco: a conta desconta isso, para o desfoque animado andar liso.
  const own = n ? (4 ** n - 1) / 12 + 4 ** n / 6 : 0;
  return { halves: n, sigma: Math.sqrt(Math.max(0.05, sigma * sigma - own)) / 2 ** n };
}

/** De quantos em quantos pixels o pedaço copiado muda de tamanho (e de lugar): o vidro andando não refaz as texturas nem treme. */
const GRID = 64;

/** Onde o vidro é desenhado: o quadro de destino (null: o canvas), o tamanho dele e de onde ele começa no canvas do projeto. */
export interface GlassTarget {
  fb: WebGLFramebuffer | null;
  w: number;
  h: number;
  x: number;
  y: number;
}

export class GlassRenderer {
  private progs = new Map<ProgName, Prog>();
  private targets: { fb: WebGLFramebuffer; tex: WebGLTexture; w: number; h: number }[] = [];
  private fields = new Map<string, WebGLTexture>();
  private maskTex: { tex: WebGLTexture; key: string } | null = null;
  private blank: WebGLTexture;

  constructor(private gl: WebGLRenderingContext) {
    this.blank = this.texture();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
  }

  /** Compila tudo agora. false: a placa não aceita. */
  warm(): boolean {
    try {
      for (const k of Object.keys(PROGS) as ProgName[]) this.program(k);
      return true;
    } catch (e) {
      console.warn('Vidro sem placa de vídeo:', e);
      return false;
    }
  }

  private texture(filter?: number): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter ?? gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter ?? gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  private program(name: ProgName): Prog {
    let p = this.progs.get(name);
    if (!p) this.progs.set(name, (p = { prog: compileProgram(this.gl, PROGS[name][0], PROGS[name][1]), loc: new Map() }));
    return p;
  }
  private use(name: ProgName): (u: string) => WebGLUniformLocation | null {
    const p = this.program(name);
    this.gl.useProgram(p.prog);
    return (u) => {
      if (!p.loc.has(u)) p.loc.set(u, this.gl.getUniformLocation(p.prog, u));
      return p.loc.get(u)!;
    };
  }

  private into(i: number, w: number, h: number): WebGLTexture {
    const gl = this.gl;
    const t = (this.targets[i] ??= { fb: gl.createFramebuffer()!, tex: this.texture(), w: 0, h: 0 });
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
    if (t.w !== w || t.h !== h) {
      gl.bindTexture(gl.TEXTURE_2D, t.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
      t.w = w;
      t.h = h;
    }
    gl.viewport(0, 0, w, h);
    return t.tex;
  }

  private fieldTexture(f: GlassField): WebGLTexture {
    let tex = this.fields.get(f.key);
    if (tex) return tex;
    const gl = this.gl;
    if (this.fields.size > 24) {
      for (const old of this.fields.values()) gl.deleteTexture(old);
      this.fields.clear();
    }
    tex = this.texture(gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, f.w, f.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, f.data);
    this.fields.set(f.key, tex);
    return tex;
  }

  /**
   * Desenha o vidro em `to`, com a mistura de sempre (alfa pré-multiplicado). `src` é a imagem do pedaço `fr.from` do
   * canvas; `flip`: de ponta-cabeça, como todo quadro copiado da placa. Deixa o programa, o destino e as texturas
   * trocados: quem chamou repõe os dele.
   */
  draw(fr: GlassFrame, src: WebGLTexture, flip: boolean, to: GlassTarget): void {
    const gl = this.gl;
    gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE0);
    const plan = blurPlan(fr.sigma);
    const x0 = Math.floor(fr.from.x / GRID) * GRID;
    const y0 = Math.floor(fr.from.y / GRID) * GRID;
    let w = Math.ceil((fr.from.x + fr.from.w - x0) / GRID) * GRID;
    let h = Math.ceil((fr.from.y + fr.from.h - y0) / GRID) * GRID;
    const roi = [x0, y0, w, h] as const;
    let u = this.use('take');
    let tex = this.into(0, w, h);
    gl.bindTexture(gl.TEXTURE_2D, src);
    gl.uniform1i(u('u_tex'), 0);
    gl.uniform4f(u('u_roi'), ...roi);
    gl.uniform4f(u('u_src'), fr.from.x, fr.from.y, fr.from.w, fr.from.h);
    gl.uniform1f(u('u_flip'), flip ? 1 : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (plan.halves) {
      u = this.use('copy');
      gl.uniform1i(u('u_tex'), 0);
      for (let i = 1; i <= plan.halves; i++) {
        [w, h] = [w / 2, h / 2];
        const next = this.into(i, w, h);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        tex = next;
      }
    }
    if (plan.sigma) {
      u = this.use('blur');
      gl.uniform1i(u('u_tex'), 0);
      gl.uniform1f(u('u_sigma'), plan.sigma);
      for (const [i, sx, sy] of [
        [8, 1 / w, 0],
        [9, 0, 1 / h],
      ]) {
        const next = this.into(i, w, h);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.uniform2f(u('u_step'), sx, sy);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        tex = next;
      }
    }
    const field = fr.field ? this.fieldTexture(fr.field) : this.blank;
    let mask = this.blank;
    if (fr.mask) {
      this.maskTex ??= { tex: this.texture(), key: '' };
      mask = this.maskTex.tex;
      if (this.maskTex.key !== fr.mask.key) {
        gl.bindTexture(gl.TEXTURE_2D, mask);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, fr.mask.image);
        this.maskTex.key = fr.mask.key;
      }
    }
    u = this.use('glass');
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.fb);
    gl.viewport(0, 0, to.w, to.h);
    [tex, field, mask].forEach((t, i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, t);
    });
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(u('u_back'), 0);
    gl.uniform1i(u('u_field'), 1);
    gl.uniform1i(u('u_mask'), 2);
    gl.uniform4f(u('u_box'), fr.box.x, fr.box.y, fr.box.w, fr.box.h);
    gl.uniform2f(u('u_shift'), to.x, to.y);
    gl.uniform2f(u('u_size'), to.w, to.h);
    gl.uniform4f(u('u_roi'), ...roi);
    gl.uniformMatrix3fv(u('u_inv'), false, fr.inv);
    gl.uniform1i(u('u_kind'), fr.shape === 'rect' ? 0 : fr.shape === 'ellipse' ? 1 : 2);
    gl.uniform2f(u('u_half'), ...fr.half);
    gl.uniform1f(u('u_radius'), fr.radius);
    gl.uniform2f(u('u_span'), fr.field?.spanW ?? 1, fr.field?.spanH ?? 1);
    gl.uniform2f(u('u_fsize'), fr.field?.w ?? 1, fr.field?.h ?? 1);
    gl.uniform1f(u('u_range'), fr.field?.range ?? 1);
    gl.uniform1f(u('u_bevel'), Math.max(1e-3, fr.bevel));
    gl.uniform1f(u('u_bend'), fr.bend);
    gl.uniform1f(u('u_zoom'), fr.zoom);
    gl.uniform1f(u('u_shine'), fr.shine);
    gl.uniform1f(u('u_rainbow'), fr.rainbow);
    gl.uniform4f(u('u_tint'), ...fr.tint);
    gl.uniform1f(u('u_opacity'), fr.opacity);
    gl.uniform2f(u('u_center'), ...fr.center);
    gl.uniform2f(u('u_light'), ...fr.light);
    gl.uniform1f(u('u_rim'), fr.rim);
    gl.uniform3f(u('u_shadow'), fr.shadow.power, Math.max(0.5, fr.shadow.soft), fr.shadow.y);
    gl.uniform1f(u('u_masked'), fr.mask ? (fr.mask.cut ? 2 : 1) : 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  dispose(): void {
    const gl = this.gl;
    for (const p of this.progs.values()) gl.deleteProgram(p.prog);
    for (const t of this.targets) {
      if (!t) continue;
      gl.deleteFramebuffer(t.fb);
      gl.deleteTexture(t.tex);
    }
    for (const t of this.fields.values()) gl.deleteTexture(t);
    if (this.maskTex) gl.deleteTexture(this.maskTex.tex);
    gl.deleteTexture(this.blank);
  }
}
