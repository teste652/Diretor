// Compositor na placa de vídeo (WebGL) para a prévia tocando. Faz o mesmo que o
// renderFrame (src/core/render.ts), na mesma ordem e com as mesmas contas de
// posição, escala e opacidade, mas cada camada vira um retângulo com textura:
//
// - vídeo: o quadro do <video> vai direto para uma textura da placa;
// - texto: desenhado uma vez (com o mesmo drawText, sombra e caixa) numa imagem
//   guardada; nos quadros seguintes só o retângulo anda, cresce ou some. Um
//   título animado deixa de redesenhar letras e sombra a cada quadro.
//
// Parada, a prévia continua no renderFrame (o mesmo caminho da exportação, quadro
// exato). As próximas etapas (cor, transições, 3D) entram aqui como shaders.
import { resolveColor } from '../core/color/grade';
import { type CaptionClip, type EffectClip, type ImageClip, type Layer3DClip, type Project, type ShapeClip, type TitleClip, type VideoClip, in3D } from '../core/model';
import { settle } from '../core/attach';
import { glassAt, isGlass, clipFxAt, clipFxBox, drawItemsAt, needsCanvasFrame, seenItems, drawText, effectAt, flatWithout3D, imageRect, layoutText, maskImage, maskImageKey, matteAt, matteImage, neonMatte, planeRect, type RenderOptions, sceneSource, sceneWithMattes, paintShape, shapeBleed, shapeRect, textMargin, type TextLayout, videoRect, withErased, withRamp } from '../core/render';
import type { GlassFrame } from '../core/glass';
import { GlassRenderer } from './glassShader';
import { flatTurn } from '../core/properties';
import { fontsVersion } from './fonts';
import { masksAt, softMaskScale } from '../core/mask';
import type { TransitionSpan } from '../core/transitions';
import { compileProgram, GradeProgram, QUAD_VERT, type Turn } from './colorShader';
import { needsBackdrop } from '../core/textFx';
import type { NeonPass } from '../core/neon';
import { shapeMoves } from '../core/backgrounds';
import { TransitionProgram } from './transitionShader';
import { EffectRenderer } from './effectShader';
import { drawCameraOsd } from '../core/effects';

const FRAG = `
precision mediump float;
uniform sampler2D u_tex;
uniform float u_alpha;
varying vec2 v_uv;
void main() {
  gl_FragColor = texture2D(u_tex, v_uv) * u_alpha;
}`;

/**
 * Máscara e recorte por outra camada: a camada já desenhada num quadro fora da tela (`u_tex`, de ponta-cabeça como
 * todo quadro fora da tela) vezes a imagem das máscaras (`u_mask`, a mesma do canvas comum) esticada sobre o plano da
 * camada (`u_plane`, em pixels do canvas) e vezes o molde da outra camada (`u_matte`, do quadro inteiro). Fora do
 * plano, as formas não cobrem nada (com `u_invert`, a imagem guarda o que esconde e o de fora aparece).
 */
const MASK_FRAG = `
precision highp float;
uniform sampler2D u_tex;
uniform sampler2D u_mask;
uniform sampler2D u_matte;
uniform vec4 u_plane;
uniform vec2 u_size;
uniform float u_invert;
uniform float u_use_mask;
uniform float u_use_matte;
uniform float u_matte_invert;
uniform float u_matte_k; // força do molde (o "Ver através" do Atrás da pessoa: 1 = esconde tudo)
uniform float u_plane_turn; // a camada plana girada: a máscara gira junto, em volta do meio do plano (radianos)
varying vec2 v_uv;
void main() {
  vec4 c = texture2D(u_tex, vec2(v_uv.x, 1.0 - v_uv.y));
  vec2 px = v_uv * u_size;
  float a = 1.0;
  if (u_use_mask > 0.5) {
    if (u_plane_turn != 0.0) {
      vec2 mid = u_plane.xy + u_plane.zw * 0.5;
      vec2 d = px - mid;
      float co = cos(u_plane_turn);
      float si = sin(u_plane_turn);
      px = mid + vec2(co * d.x + si * d.y, -si * d.x + co * d.y);
    }
    vec2 m = (px - u_plane.xy) / u_plane.zw;
    a = 0.0;
    if (m.x >= 0.0 && m.x <= 1.0 && m.y >= 0.0 && m.y <= 1.0) a = texture2D(u_mask, m).a;
    if (u_invert > 0.5) a = 1.0 - a;
  }
  if (u_use_matte > 0.5) {
    float mt = texture2D(u_matte, v_uv).a;
    if (u_matte_invert > 0.5) mt = 1.0 - mt;
    a *= mix(1.0, mt, u_matte_k);
  }
  gl_FragColor = c * a;
}`;

/**
 * O efeito de dentro de um clipe de volta no quadro: a caixa do clipe com o efeito (`u_fx`) recortada pelo desenho do
 * próprio clipe (`u_layer`, a transparência dele). Os dois são quadros fora da tela (de ponta-cabeça) do tamanho do
 * canvas; o retângulo desenhado é a caixa (`u_rect`), e cada ponto lê o mesmo pixel nos dois.
 */
const FX_CUT_FRAG = `
precision highp float;
uniform sampler2D u_fx;
uniform sampler2D u_layer;
uniform vec4 u_rect;
uniform vec2 u_size;
varying vec2 v_uv;
void main() {
  vec2 px = u_rect.xy + v_uv * u_rect.zw;
  vec2 tc = vec2(px.x / u_size.x, 1.0 - px.y / u_size.y);
  float a = texture2D(u_layer, tc).a;
  vec3 c = texture2D(u_fx, tc).rgb;
  gl_FragColor = vec4(min(c, vec3(a)), a);
}`;

interface Sprite {
  tex: WebGLTexture;
  /** Tamanho da imagem, em pixels do projeto vezes `q`. */
  w: number;
  h: number;
  /** Escala em que a imagem foi desenhada (pixels da imagem por pixel do projeto). */
  q: number;
  /** Meio da caixa do texto dentro da imagem, em pixels do projeto. */
  ox: number;
  oy: number;
  /** O quadro em que apareceu por último. */
  used: number;
  /** O desenho que está nela (só na que é refeita no lugar). */
  drawn?: string;
}

/** Imagens de texto guardadas na placa (as usadas há mais tempo saem primeiro). */
const MAX_SPRITES = 48;

/** Escala da imagem do texto: arredondada para cima em degraus de 2^(1/4) (a imagem só encolhe, nunca estica e borra). */
export function spriteScale(s: number): number {
  if (!(s > 0)) return 0;
  return 2 ** (Math.ceil(Math.log2(s) * 4 - 1e-9) / 4);
}

/** O desenho da forma em texto (o mesmo objeto, o mesmo texto: numa cena parada, a conta é feita uma vez só). */
const shapeKeys = new WeakMap<object, string>();
function shapeKey(s: ShapeClip['shape']): string {
  let k = shapeKeys.get(s);
  if (k === undefined) shapeKeys.set(s, (k = JSON.stringify(s)));
  return k;
}

/** Tamanho da imagem do texto em pixels do projeto: caixa, contorno e sombra cabem com folga (a sombra desce e espalha até ~0,5 da fonte). */
function spriteBox(c: TitleClip | CaptionClip, L: TextLayout): { bw: number; bh: number } {
  const s = c.style;
  // Os efeitos de texto tiram letras do lugar (quicar, cair, eco): a imagem ganha a folga deles.
  const margin = textMargin(s, L);
  return { bw: L.width + margin * 2, bh: L.height + margin * 2 };
}

/** A parte fracionária de v, em quartos (0, 0,25, 0,5 ou 0,75). */
function quarterFrac(v: number): number {
  return (Math.round((v - Math.floor(v)) * 4) % 4) / 4;
}

/** O giro de uma camada plana em volta do meio do retângulo dela (pixels do projeto), em pixels do canvas. */
function turnOf(r: { x: number; y: number; w: number; h: number }, deg: number, k: number): Turn | undefined {
  return deg ? { x: (r.x + r.w / 2) * k, y: (r.y + r.h / 2) * k, a: (deg * Math.PI) / 180 } : undefined;
}

/** Escala da forma no instante (largura na tela ÷ largura da forma). */
const evalScale = (shownW: number, w: number) => (w > 0 ? shownW / w : 1);

export class GLCompositor {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext;
  private prog: WebGLProgram;
  /** O programa da cor (tela Cor), criado no primeiro vídeo com cor. null: não compilou nesta placa. */
  private grade: GradeProgram | null | undefined;
  /** O programa das transições, criado na primeira transição. null: não compilou nesta placa. */
  private trans: TransitionProgram | null | undefined;
  /** Dois quadros fora da tela para os lados de uma transição (A e B). */
  private layers: { fb: WebGLFramebuffer; tex: WebGLTexture; w: number; h: number }[] = [];
  private loc: { rect: WebGLUniformLocation; size: WebGLUniformLocation; alpha: WebGLUniformLocation; turn: WebGLUniformLocation };
  private videoTex = new WeakMap<object, WebGLTexture>();
  private imageTex = new WeakMap<object, WebGLTexture>();
  /** A imagem da cena 3D (refeita a cada quadro). */
  private sceneTex: WebGLTexture | null = null;
  /** O programa da máscara, criado na primeira camada com máscara. null: não compilou nesta placa. */
  private maskProg: { prog: WebGLProgram; loc: Record<string, WebGLUniformLocation | null> } | null | undefined;
  /** A textura da máscara de cada camada e a chave da imagem que ela tem. */
  private maskTex = new Map<string, { tex: WebGLTexture; key: string }>();
  /** A textura do molde do recorte por outra camada (refeita a cada quadro). */
  private matteTex: WebGLTexture | null = null;
  /** Os efeitos de vídeo (criados no primeiro efeito) e a cópia do quadro que entra neles. null: não compilou nesta placa. */
  private fx: { er: EffectRenderer; tex: WebGLTexture } | null | undefined;
  /** O vidro das formas e a cópia do que está atrás dele (undefined: ainda não usado; null: a placa não aceita). */
  private glass?: { r: GlassRenderer; tex: WebGLTexture; w: number; h: number } | null;
  /** Os letreiros da câmera (refeitos quando mudam: o relógio anda de segundo em segundo). */
  private osd: { tex: WebGLTexture; key: string } | null = null;
  /** Os letreiros da câmera de um efeito dentro de um clipe (na caixa do clipe). */
  private clipOsd: { tex: WebGLTexture; key: string } | null = null;
  /** O programa que devolve o efeito de dentro do clipe recortado pelo clipe. null: não compilou nesta placa. */
  private fxCut: { prog: WebGLProgram; loc: Record<string, WebGLUniformLocation | null> } | null | undefined;
  /** Onde a camada atual vai parar: o canvas (null) ou o quadro fora da tela de um lado de transição. */
  private target: WebGLFramebuffer | null = null;
  /** Desenhando dentro do quadro à parte de uma camada com máscara. */
  private inMask = false;
  private sprites = new Map<string, Sprite>();
  private scratch = new OffscreenCanvas(1, 1);
  private measure = new OffscreenCanvas(1, 1).getContext('2d')!;
  /** Quantos quadros já foram desenhados. */
  private frames = 0;
  lost = false;
  /** Nome da placa (para a dica do medidor), quando o navegador informa. */
  readonly renderer: string;

  /** null: sem WebGL neste computador (a prévia segue no canvas comum). */
  static create(): GLCompositor | null {
    try {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl', { alpha: false, antialias: false, premultipliedAlpha: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
      if (!gl) return null;
      return new GLCompositor(canvas, gl);
    } catch {
      return null;
    }
  }

  private constructor(canvas: HTMLCanvasElement, gl: WebGLRenderingContext) {
    this.canvas = canvas;
    this.gl = gl;
    const prog = compileProgram(gl, QUAD_VERT, FRAG);
    this.prog = prog;
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    // a_pos é a posição 0 em todos os programas (compileProgram).
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.loc = {
      rect: gl.getUniformLocation(prog, 'u_rect')!,
      size: gl.getUniformLocation(prog, 'u_size')!,
      alpha: gl.getUniformLocation(prog, 'u_alpha')!,
      turn: gl.getUniformLocation(prog, 'u_turn')!,
    };
    gl.enable(gl.BLEND);
    // Tudo com alfa pré-multiplicado, como o canvas comum compõe.
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    this.renderer = String((dbg && gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || '');
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.lost = true;
    });
  }

  private newTexture(): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  /** Um retângulo com a textura atual; `turn` gira em volta do ponto (a camada plana girada). */
  private quad(x: number, y: number, w: number, h: number, alpha: number, turn?: Turn): void {
    const gl = this.gl;
    gl.uniform4f(this.loc.rect, x, y, w, h);
    gl.uniform3f(this.loc.turn, turn?.x ?? 0, turn?.y ?? 0, turn?.a ?? 0);
    gl.uniform1f(this.loc.alpha, Math.min(1, Math.max(0, alpha)));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /**
   * A imagem do texto, desenhada pelo mesmo drawText do canvas comum, na escala `q`. A chave tem o que muda o desenho
   * (as linhas, o estilo, a palavra da vez do karaokê, o destaque, o emoji e a versão das fontes).
   */
  private sprite(c: TitleClip | CaptionClip, L: TextLayout, q: number, k: number, fx = 0, fy = 0, neonPass?: NeonPass): Sprite | null {
    const s = c.style;
    const key = JSON.stringify([L.lines, s, q, k, L.active ?? null, L.emphasis ?? null, L.words ?? null, L.emoji ?? null, L.width, L.height, ...(L.box ? [L.box] : []), fx, fy, fontsVersion(), L.fx?.key ?? null, neonPass ?? null, L.glide ?? null]);
    const hit = this.use(key);
    if (hit) return hit;
    const { bw, bh } = spriteBox(c, L);
    // Um pixel a mais: o texto anda até um pixel dentro da imagem para cair no mesmo meio-pixel da tela.
    const w = Math.max(1, Math.ceil(bw * q) + 1);
    const h = Math.max(1, Math.ceil(bh * q) + 1);
    if (w > 8192 || h > 8192) return null;
    const cv = this.scratch;
    cv.width = w;
    cv.height = h;
    const g = cv.getContext('2d')!;
    g.clearRect(0, 0, w, h);
    g.setTransform(q, 0, 0, q, 0, 0);
    const ox = bw / 2 + fx / q;
    const oy = bh / 2 + fy / q;
    // A imagem sai sem giro: quem gira é o retângulo na placa.
    drawText(g, c, { ...L, cx: ox, cy: oy, scale: 1, stretch: undefined, opacity: 1, turn: 0 }, k, neonPass);
    const gl = this.gl;
    const tex = this.newTexture();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
    const sp: Sprite = { tex, w, h, q, ox, oy, used: this.frames };
    this.remember(key, sp);
    return sp;
  }

  private gradeProgram(): GradeProgram | null {
    if (this.grade === undefined) {
      try {
        this.grade = new GradeProgram(this.gl);
      } catch (e) {
        console.warn('Cor na prévia tocando indisponível:', e);
        this.grade = null;
      }
      this.gl.useProgram(this.prog);
    }
    return this.grade;
  }

  private transitionProgram(): TransitionProgram | null {
    if (this.trans === undefined) {
      try {
        this.trans = new TransitionProgram(this.gl);
      } catch (e) {
        console.warn('Transições na prévia tocando indisponíveis:', e);
        this.trans = null;
      }
      this.gl.useProgram(this.prog);
    }
    return this.trans;
  }

  /** O quadro fora da tela `i` (0 = A, 1 = B), no tamanho pedido. */
  private layer(i: number, w: number, h: number): { fb: WebGLFramebuffer; tex: WebGLTexture } | null {
    const gl = this.gl;
    let l = this.layers[i];
    if (l && l.w === w && l.h === h) return l;
    if (!l) {
      const fb = gl.createFramebuffer();
      if (!fb) return null;
      l = this.layers[i] = { fb, tex: this.newTexture(), w: 0, h: 0 };
    }
    gl.bindTexture(gl.TEXTURE_2D, l.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, l.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, l.tex, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!ok) return null;
    l.w = w;
    l.h = h;
    return l;
  }

  private maskProgram(): { prog: WebGLProgram; loc: Record<string, WebGLUniformLocation | null> } | null {
    if (this.maskProg === undefined) {
      try {
        const gl = this.gl;
        const prog = compileProgram(gl, QUAD_VERT, MASK_FRAG);
        const loc: Record<string, WebGLUniformLocation | null> = {};
        for (const n of ['u_rect', 'u_size', 'u_tex', 'u_mask', 'u_matte', 'u_plane', 'u_invert', 'u_use_mask', 'u_use_matte', 'u_matte_invert', 'u_matte_k', 'u_plane_turn'])
          loc[n] = gl.getUniformLocation(prog, n);
        this.maskProg = { prog, loc };
      } catch (e) {
        console.warn('Máscara na prévia tocando indisponível:', e);
        this.maskProg = null;
      }
      this.gl.useProgram(this.prog);
    }
    return this.maskProg;
  }

  /**
   * Camada com máscara e/ou recorte por outra: `draw` desenha a camada num quadro fora da tela e o programa da máscara
   * a põe no destino, recortada pela mesma imagem de máscara e pelo mesmo molde do canvas comum. Sem os dois, só
   * `draw`. false: a placa falhou.
   */
  private masked(p: Project, c: VideoClip | TitleClip | ImageClip | ShapeClip, t: number, opts: RenderOptions, k: number, width: number, height: number, draw: () => boolean): boolean {
    const set = masksAt(c, t);
    const hasMatte = !!matteAt(p, c, t);
    if (!set && !hasMatte) return draw();
    const pr = set ? planeRect(this.measure, p, c, t, opts) : null;
    if (set && !pr) return true;
    // A chave da máscara sem pintá-la: a imagem só é pedida quando a textura na placa é de outra máscara.
    // A mesma imagem que o canvas comum usa (menor quando a borda é bem larga: ver softMaskScale).
    const mq = set && pr ? softMaskScale(set, pr.pw, pr.ph, k) : k;
    const mk = set && pr ? maskImageKey(set, pr.pw, pr.ph, mq) : null;
    // O molde sai do canvas comum (a outra camada desenhada como ela aparece), do tamanho deste quadro.
    const matte = hasMatte ? (opts.matte ?? matteImage(p, c, t, opts, k)) : null;
    const mp = this.maskProgram();
    const l = this.layer(2, width, height);
    if ((set && !mk) || (hasMatte && !matte) || !mp || !l) return false;
    const gl = this.gl;
    const outer = this.target;
    gl.bindFramebuffer(gl.FRAMEBUFFER, l.fb);
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.target = l.fb;
    const inMask = this.inMask;
    this.inMask = true;
    const ok = draw();
    this.inMask = inMask;
    this.target = outer;
    gl.bindFramebuffer(gl.FRAMEBUFFER, outer);
    gl.viewport(0, 0, width, height);
    if (!ok) return false;
    if (mk && set && pr) {
      let mt = this.maskTex.get(c.id);
      if (!mt) {
        mt = { tex: this.newTexture(), key: '' };
        this.maskTex.set(c.id, mt);
      }
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, mt.tex);
      if (mt.key !== mk) {
        const m = maskImage(set, pr.pw, pr.ph, mq);
        if (!m) return false;
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, m.image);
        mt.key = m.key;
      }
    }
    if (matte) {
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, (this.matteTex ??= this.newTexture()));
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, matte.image);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, l.tex);
    gl.useProgram(mp.prog);
    gl.uniform2f(mp.loc.u_size, width, height);
    gl.uniform4f(mp.loc.u_rect, 0, 0, width, height);
    gl.uniform1i(mp.loc.u_tex, 0);
    gl.uniform1i(mp.loc.u_mask, 1);
    gl.uniform1i(mp.loc.u_matte, 2);
    gl.uniform1f(mp.loc.u_use_mask, mk ? 1 : 0);
    gl.uniform1f(mp.loc.u_use_matte, matte ? 1 : 0);
    gl.uniform1f(mp.loc.u_matte_invert, matte?.invert ? 1 : 0);
    gl.uniform1f(mp.loc.u_matte_k, matte?.strength ?? 1);
    if (pr) gl.uniform4f(mp.loc.u_plane, pr.x * k, pr.y * k, Math.max(1e-6, pr.w * k), Math.max(1e-6, pr.h * k));
    gl.uniform1f(mp.loc.u_invert, set?.cut ? 1 : 0);
    gl.uniform1f(mp.loc.u_plane_turn, (flatTurn(c, t) * Math.PI) / 180);
    this.addLight(opts.neonPass === 'light');
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    this.addLight(false);
    gl.useProgram(this.prog);
    gl.uniform2f(this.loc.size, width, height);
    return true;
  }

  /** Um vídeo (posição, escala, opacidade, cor, máscara e o efeito de dentro) no framebuffer atual. false: a cor ou a placa falharam. */
  private drawVideo(p: Project, c: VideoClip, t: number, opts: RenderOptions, k: number, width: number, height: number): boolean {
    return this.withClipFx(p, c, t, opts, k, width, height, () => this.masked(p, c, t, opts, k, width, height, () => this.drawVideoBare(p, c, t, opts, k, width, height)));
  }

  private fxCutProgram(): { prog: WebGLProgram; loc: Record<string, WebGLUniformLocation | null> } | null {
    if (this.fxCut === undefined) {
      try {
        const gl = this.gl;
        const prog = compileProgram(gl, QUAD_VERT, FX_CUT_FRAG);
        const loc: Record<string, WebGLUniformLocation | null> = {};
        for (const n of ['u_rect', 'u_size', 'u_turn', 'u_fx', 'u_layer']) loc[n] = gl.getUniformLocation(prog, n);
        this.fxCut = { prog, loc };
      } catch (e) {
        console.warn('Efeito dentro do clipe na prévia tocando indisponível:', e);
        this.fxCut = null;
      }
      this.gl.useProgram(this.prog);
    }
    return this.fxCut;
  }

  /**
   * Clipe com efeito dentro dele (videoFx), quando vale agora: `draw` desenha o clipe num quadro fora da tela, a caixa
   * dele passa pelo mesmo shader dos efeitos e volta recortada pelo desenho do clipe (como no canvas comum). Sem efeito
   * agora, só `draw`. false: a placa falhou (o quadro fica com o canvas comum).
   */
  private withClipFx(p: Project, c: VideoClip | ImageClip | ShapeClip, t: number, opts: RenderOptions, k: number, width: number, height: number, draw: () => boolean): boolean {
    const e = clipFxAt(p, c, t);
    if (!e) return draw();
    const box = clipFxBox(p, c, t, opts, k, width, height);
    if (!box) return draw();
    const la = this.layer(3, width, height);
    const lb = this.layer(4, width, height);
    const fx = e.frame ? this.effectRenderer() : null;
    const cut = this.fxCutProgram();
    if (!la || !lb || (e.frame && !fx) || !cut) return false;
    const gl = this.gl;
    const outer = this.target;
    gl.bindFramebuffer(gl.FRAMEBUFFER, la.fb);
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.target = la.fb;
    const ok = draw();
    this.target = outer;
    if (!ok) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, outer);
      gl.viewport(0, 0, width, height);
      return false;
    }
    // Na placa, a linha 0 é a de baixo: a caixa (de cima para baixo no canvas) começa em height − y − h.
    const gy = height - box.y - box.h;
    let src = la.tex;
    if (e.frame && fx) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, la.fb);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, fx.tex);
      gl.copyTexImage2D(gl.TEXTURE_2D, 0, gl.RGBA, box.x, gy, box.w, box.h, 0);
      fx.er.draw(e.frame, fx.tex, true, box.w, box.h, lb.fb, [box.x, gy, box.w, box.h]);
      src = lb.tex;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, outer);
    gl.viewport(0, 0, width, height);
    gl.useProgram(cut.prog);
    gl.uniform4f(cut.loc.u_rect, box.x, box.y, box.w, box.h);
    gl.uniform2f(cut.loc.u_size, width, height);
    gl.uniform3f(cut.loc.u_turn, 0, 0, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, la.tex);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, src);
    gl.uniform1i(cut.loc.u_fx, 0);
    gl.uniform1i(cut.loc.u_layer, 1);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.useProgram(this.prog);
    gl.uniform2f(this.loc.size, width, height);
    if (e.osd) {
      // Os letreiros da câmera na caixa do clipe (o mesmo desenho do canvas comum).
      const key = JSON.stringify([e.osd, box.w, box.h, k]);
      if (this.clipOsd?.key !== key) {
        const cv = this.scratch;
        cv.width = box.w;
        cv.height = box.h;
        const g = cv.getContext('2d')!;
        g.clearRect(0, 0, box.w, box.h);
        g.setTransform(k, 0, 0, k, 0, 0);
        drawCameraOsd(g, box.w / k, box.h / k, e.osd, e.osd.mode);
        g.setTransform(1, 0, 0, 1, 0, 0);
        const tex = this.clipOsd?.tex ?? this.newTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
        this.clipOsd = { tex, key };
      }
      gl.bindTexture(gl.TEXTURE_2D, this.clipOsd.tex);
      this.quad(box.x, box.y, box.w, box.h, 1);
    }
    return true;
  }

  /** Um vídeo (posição, escala, opacidade e cor) no framebuffer atual. false: a cor não compilou nesta placa. */
  private drawVideoBare(p: Project, c: VideoClip, t: number, opts: RenderOptions, k: number, width: number, height: number): boolean {
    const gl = this.gl;
    const f = opts.getVideoFrame(c);
    if (!f || !f.width || !f.height) return true;
    const r = videoRect(p, c, f, t, opts.dragOffset);
    if (r.opacity <= 0) return true;
    const img = f.image as TexImageSource;
    let tex = this.videoTex.get(img);
    if (!tex) {
      tex = this.newTexture();
      this.videoTex.set(img, tex);
    }
    gl.bindTexture(gl.TEXTURE_2D, tex);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    } catch {
      return true;
    }
    const turn = turnOf(r, flatTurn(c, t), k);
    const u = resolveColor(p, c, t);
    if (u) {
      // Vídeo com cor: o mesmo retângulo, pelo shader da cor (as mesmas contas do canvas comum e da exportação).
      const g = this.gradeProgram();
      if (!g) return false;
      g.use(u, [width, height]);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      g.quad(r.x * k, r.y * k, r.w * k, r.h * k, r.opacity, turn);
      gl.useProgram(this.prog);
    } else this.quad(r.x * k, r.y * k, r.w * k, r.h * k, r.opacity, turn);
    return true;
  }

  /** Imagem (PNG, JPG...): a textura sobe uma vez por arquivo (a imagem não muda). */
  private drawImageLayer(p: Project, c: ImageClip, t: number, opts: RenderOptions, k: number): void {
    const gl = this.gl;
    const f = opts.getImage?.(c);
    if (!f || !f.width || !f.height) return;
    const r = imageRect(p, c, f, t, opts.dragOffset);
    if (r.opacity <= 0) return;
    let tex = this.imageTex.get(f.image as object);
    if (!tex) {
      tex = this.newTexture();
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, f.image as TexImageSource);
      } catch {
        return;
      }
      this.imageTex.set(f.image as object, tex);
    }
    gl.bindTexture(gl.TEXTURE_2D, tex);
    this.quad(r.x * k, r.y * k, r.w * k, r.h * k, r.opacity, turnOf(r, flatTurn(c, t), k));
  }

  /** Forma plana: desenhada uma vez numa imagem (como o texto) e só movida depois. */
  private drawShapeLayer(p: Project, c: ShapeClip, t: number, opts: RenderOptions, k: number): boolean {
    if (isGlass(c)) return this.drawGlass(glassAt(p, c, t, opts, k, this.canvas.width, this.canvas.height));
    const gl = this.gl;
    const r = shapeRect(p, c, t, opts.dragOffset);
    if (r.opacity <= 0 || r.w <= 0 || r.h <= 0) return true;
    // A imagem é da forma sem esticar; o esticado entra só no tamanho em que ela vai para a tela.
    const sc = evalScale(r.w / r.ex, c.shape.width);
    const q = spriteScale(sc * k * Math.max(1, r.ex, r.ey));
    // Fundo que se mexe (degradê girando, luzes, grid andando): a imagem é refeita a cada quadro, na mesma textura.
    const moving = shapeMoves(c.shape);
    // A roupa que dobra com a junta muda de desenho a cada quadro: uma textura só por camada, refeita quando o desenho muda.
    const bends = !!c.shape.follow?.length;
    const drawn = `${shapeKey(c.shape)}|${q}`;
    const key = bends ? `bend|${c.id}` : moving ? `live|${c.id}|${drawn}` : `shape|${drawn}`;
    let sp = this.use(key);
    const stale = sp && bends && sp.drawn !== drawn ? sp : undefined;
    if (stale) sp = undefined;
    if (sp && moving) {
      const cv = this.scratch;
      cv.width = sp.w;
      cv.height = sp.h;
      const g = cv.getContext('2d')!;
      g.clearRect(0, 0, sp.w, sp.h);
      const pad = sp.ox * q - (c.shape.width * q) / 2;
      paintShape(g, c, pad, pad, c.shape.width * q, c.shape.height * q, 1, t - c.start);
      gl.bindTexture(gl.TEXTURE_2D, sp.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
    } else if (!sp) {
      // Um pixel de folga em volta para a borda lisa não ser cortada (e o que o desfoque e o contorno passam dela).
      const pad = 2 + Math.ceil(shapeBleed(c) * q);
      const w = Math.max(1, Math.ceil(c.shape.width * q) + pad * 2);
      const h = Math.max(1, Math.ceil(c.shape.height * q) + pad * 2);
      if (w > 8192 || h > 8192) return true;
      const cv = this.scratch;
      cv.width = w;
      cv.height = h;
      const g = cv.getContext('2d')!;
      g.clearRect(0, 0, w, h);
      paintShape(g, c, pad, pad, c.shape.width * q, c.shape.height * q, 1, t - c.start);
      const tex = stale?.tex ?? this.newTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
      sp = { tex, w, h, q, ox: pad / q + c.shape.width / 2, oy: pad / q + c.shape.height / 2, used: this.frames, ...(bends ? { drawn } : {}) };
      this.remember(key, sp);
    }
    gl.bindTexture(gl.TEXTURE_2D, sp.tex);
    const s = (sc * k) / q;
    this.quad(r.x * k - (sp.ox - c.shape.width / 2) * sc * k * r.ex, r.y * k - (sp.oy - c.shape.height / 2) * sc * k * r.ey, sp.w * s * r.ex, sp.h * s * r.ey, r.opacity, turnOf(r, flatTurn(c, t), k));
    return true;
  }

  /**
   * Um vidro: o pedaço do quadro que está atrás dele é copiado do canvas da placa e volta entortado, pelo mesmo shader do
   * canvas comum. null: ele não aparece agora. false: a placa falhou (o quadro fica com o canvas comum).
   */
  private drawGlass(fr: GlassFrame | null): boolean {
    if (!fr) return true;
    const gl = this.gl;
    if (this.glass === undefined) {
      const r = new GlassRenderer(gl);
      if (r.warm()) this.glass = { r, tex: this.newTexture(), w: 0, h: 0 };
      else {
        r.dispose();
        this.glass = null;
      }
      gl.useProgram(this.prog);
    }
    const s = this.glass;
    if (!s) return false;
    const { width, height } = this.canvas;
    const { x, y, w, h } = fr.from;
    // O que está atrás é sempre o quadro, mesmo que o vidro esteja indo para um quadro à parte (com máscara).
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, s.tex);
    // O canvas da placa não tem transparência: a cópia é RGB (e vem de ponta-cabeça, como todo quadro lido da placa).
    if (s.w === w && s.h === h) gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, x, height - y - h, w, h);
    else gl.copyTexImage2D(gl.TEXTURE_2D, 0, gl.RGB, x, height - y - h, w, h, 0);
    [s.w, s.h] = [w, h];
    s.r.draw(fr, s.tex, true, { fb: this.target, w: width, h: height, x: 0, y: 0 });
    gl.useProgram(this.prog);
    return true;
  }

  private remember(key: string, sp: Sprite): void {
    this.sprites.delete(key);
    this.sprites.set(key, sp);
    // Sai a que ficou mais tempo sem uso. A que aparece neste quadro (ou apareceu no de antes) fica, mesmo passando do
    // teto: numa cena com centenas de formas, tirar e refazer todas a cada quadro é o que deixa a prévia lenta.
    for (const [k, old] of this.sprites) {
      if (this.sprites.size <= MAX_SPRITES || old.used >= this.frames - 1) break;
      this.gl.deleteTexture(old.tex);
      this.sprites.delete(k);
    }
  }
  /** A imagem guardada, que passa a ser a mais recente (a lista fica na ordem de uso). */
  private use(key: string): Sprite | undefined {
    const sp = this.sprites.get(key);
    if (sp) {
      sp.used = this.frames;
      this.sprites.delete(key);
      this.sprites.set(key, sp);
    }
    return sp;
  }

  private drawTextLayer(p: Project, c: TitleClip | CaptionClip, t: number, opts: RenderOptions, k: number): void {
    const gl = this.gl;
    const L = layoutText(this.measure, p, c, t, opts.dragOffset);
    if (L.opacity <= 0 || L.scale <= 0) return;
    // A luz do neon é só desfoque: uma imagem menor dá no mesmo e pesa bem menos.
    const [ex, ey] = L.stretch ?? [1, 1];
    const q = spriteScale(L.scale * k * Math.max(1, ex, ey) * (opts.neonPass === 'light' ? 0.5 : 1));
    const s = (L.scale * k) / q;
    // Sem esticar (o comum), a imagem cai em pixels inteiros da tela e o texto vai desenhado dentro dela no mesmo
    // meio-pixel em que o canvas comum o desenharia: nada de borrar a letra nem de pular um pixel (em quartos de pixel,
    // para o texto que anda não refazer a imagem a cada quadro).
    let fx = 0;
    let fy = 0;
    if (Math.abs(s - 1) < 1e-6 && !L.stretch) {
      const { bw, bh } = spriteBox(c, L);
      fx = quarterFrac(L.cx * k - (bw / 2) * q);
      fy = quarterFrac(L.cy * k - (bh / 2) * q);
    }
    const sp = this.sprite(c, L, q, k, fx, fy, opts.neonPass);
    if (!sp) return;
    gl.bindTexture(gl.TEXTURE_2D, sp.tex);
    // Num quadro à parte (com máscara ou atrás da pessoa) a luz entra comum; ela soma quando ele volta para o vídeo.
    this.addLight(opts.neonPass === 'light' && !this.inMask);
    // A imagem foi desenhada na escala q; na tela ela fica na escala do instante (L.scale × k).
    const turn = L.turn ? { x: L.cx * k, y: L.cy * k, a: (L.turn * Math.PI) / 180 } : undefined;
    this.quad(L.cx * k - sp.ox * L.scale * k * ex, L.cy * k - sp.oy * L.scale * k * ey, sp.w * s * ex, sp.h * s * ey, L.opacity, turn);
    this.addLight(false);
  }

  /** Liga a soma de luz (o "screen" do canvas comum) para o próximo desenho; desligada, a mistura de sempre. */
  private addLight(on: boolean): void {
    this.gl.blendFunc(this.gl.ONE, on ? this.gl.ONE_MINUS_SRC_COLOR : this.gl.ONE_MINUS_SRC_ALPHA);
  }

  /**
   * Cena 3D: a imagem pronta do passe 3D (o mesmo do canvas comum e da exportação) como textura no quadro inteiro.
   * Sem o passe, cada camada sai plana. false: a cor ou a placa falharam.
   */
  private drawScene(p: Project, clips: Layer3DClip[], t: number, opts: RenderOptions, k: number, width: number, height: number, hide?: Layer3DClip[]): boolean {
    const gl = this.gl;
    const [one] = clips;
    if (opts.scene3d && clips.length === 1 && isGlass(one)) {
      // Recortado por outra camada: o canvas comum.
      return !matteAt(p, one, t) && this.drawGlass(glassAt(p, one, t, opts, k, width, height, true));
    }
    const img = opts.scene3d?.(sceneWithMattes(p, t, clips, opts, k, hide), width, height, sceneSource(p, t, opts, k), k) ?? null;
    if (!img) {
      for (const c of flatWithout3D(clips, opts)) if (!this.drawFlat(p, c, t, opts, k, width, height)) return false;
      return true;
    }
    gl.useProgram(this.prog);
    gl.bindTexture(gl.TEXTURE_2D, (this.sceneTex ??= this.newTexture()));
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img as TexImageSource);
    } catch {
      return false;
    }
    this.quad(0, 0, width, height, 1);
    return true;
  }

  /** Uma camada plana. false: a cor não compilou nesta placa. */
  private drawFlat(p: Project, c: TitleClip | CaptionClip | VideoClip | ImageClip | ShapeClip, t: number, opts: RenderOptions, k: number, width: number, height: number): boolean {
    if (c.kind === 'video') return this.drawVideo(p, c, t, opts, k, width, height);
    if ((c.kind === 'title' || c.kind === 'caption') && c.style.neon && !opts.neonPass) {
      // Neon: a luz somada ao que já está no quadro e o tubo por cima (como no canvas comum).
      const matte = matteAt(p, c, t) ? matteImage(p, c, t, opts, k) : null;
      for (const neonPass of ['light', 'tube'] as const)
        if (!this.drawFlat(p, c, t, { ...opts, neonPass, ...(matte ? { matte: neonMatte(matte, neonPass) } : {}) }, k, width, height)) return false;
      return true;
    }
    if (c.kind === 'caption') {
      this.drawTextLayer(p, c, t, opts, k);
      return true;
    }
    const plain = () =>
      this.masked(p, c, t, opts, k, width, height, () => {
        if (c.kind === 'image') this.drawImageLayer(p, c, t, opts, k);
        else if (c.kind === 'shape') return this.drawShapeLayer(p, c, t, opts, k);
        else this.drawTextLayer(p, c, t, opts, k);
        return true;
      });
    return c.kind === 'image' || c.kind === 'shape' ? this.withClipFx(p, c, t, opts, k, width, height, plain) : plain();
  }

  /** Os dois lados em quadros fora da tela e a mistura pelo shader das transições (o mesmo do canvas comum). */
  private drawTransition(p: Project, s: TransitionSpan, u: number, t: number, opts: RenderOptions, k: number, width: number, height: number): boolean {
    const gl = this.gl;
    const tp = this.transitionProgram();
    const la = tp && this.layer(0, width, height);
    const lb = tp && this.layer(1, width, height);
    if (!tp || !la || !lb) return false;
    const outer = this.target;
    for (const [l, c] of [
      [la, s.a],
      [lb, s.b],
    ] as const) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, l.fb);
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      // Um lado no 3D entra como a cena só com ele (a câmera continua vendo o vídeo durante a troca).
      this.target = l.fb;
      const ok = in3D(c) ? this.drawScene(p, [c], t, opts, k, width, height) : this.drawVideo(p, c, t, opts, k, width, height);
      this.target = outer;
      if (!ok) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, outer);
        return false;
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, outer);
    gl.viewport(0, 0, width, height);
    tp.use({ type: s.type, progress: u, direction: s.direction, seed: s.seed }, [width, height], true);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, lb.tex);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, la.tex);
    tp.draw(width, height);
    gl.useProgram(this.prog);
    return true;
  }

  private effectRenderer(): { er: EffectRenderer; tex: WebGLTexture } | null {
    if (this.fx === undefined) {
      const er = new EffectRenderer(this.gl);
      if (er.warm()) this.fx = { er, tex: this.newTexture() };
      else {
        er.dispose();
        this.fx = null;
      }
      this.gl.useProgram(this.prog);
    }
    return this.fx;
  }

  /**
   * Um efeito de vídeo: o que já está no canvas é copiado para uma textura e volta com o efeito, no canvas inteiro
   * (o mesmo shader do canvas comum). Os letreiros da câmera vêm por cima, desenhados pelo mesmo código. false: a
   * placa falhou.
   */
  private drawEffect(p: Project, c: EffectClip, t: number, k: number, width: number, height: number): boolean {
    const e = effectAt(p, c, t);
    if (!e) return true;
    const gl = this.gl;
    if (e.frame) {
      const fx = this.effectRenderer();
      if (!fx) return false;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, fx.tex);
      // O canvas da placa não tem transparência: a cópia é RGB (e vem de ponta-cabeça, como todo quadro lido da placa).
      gl.copyTexImage2D(gl.TEXTURE_2D, 0, gl.RGB, 0, 0, width, height, 0);
      fx.er.draw(e.frame, fx.tex, true, width, height, null, [0, 0, width, height]);
      gl.useProgram(this.prog);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
      gl.activeTexture(gl.TEXTURE0);
    }
    if (e.osd) {
      const key = JSON.stringify([e.osd, width, height, k]);
      if (this.osd?.key !== key) {
        const cv = this.scratch;
        cv.width = width;
        cv.height = height;
        const g = cv.getContext('2d')!;
        g.clearRect(0, 0, width, height);
        g.setTransform(k, 0, 0, k, 0, 0);
        drawCameraOsd(g, p.settings.width, p.settings.height, e.osd, e.osd.mode);
        g.setTransform(1, 0, 0, 1, 0, 0);
        const tex = this.osd?.tex ?? this.newTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
        this.osd = { tex, key };
      }
      gl.bindTexture(gl.TEXTURE_2D, this.osd.tex);
      this.quad(0, 0, width, height, 1);
    }
    return true;
  }

  /**
   * Compõe o quadro do tempo `t` no canvas da placa, em `width`×`height` (o
   * projeto vezes `opts.scale`). Devolve false se não conseguiu (contexto perdido).
   */
  render(p: Project, t: number, width: number, height: number, opts: RenderOptions): boolean {
    if (this.lost || this.gl.isContextLost()) {
      this.lost = true;
      return false;
    }
    this.frames++;
    opts = withErased(p, t, withRamp(p, t, opts));
    p = settle(p, t, opts.shownTime, opts.dragOffset);
    const gl = this.gl;
    const k = opts.scale ?? 1;
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    this.target = null;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.useProgram(this.prog);
    gl.uniform2f(this.loc.size, width, height);
    const items = opts.keyView ? drawItemsAt(p, t) : seenItems(drawItemsAt(p, t), t);
    // Texto de vidro, vazado ou negativo precisa do que está atrás dele: este quadro fica com o canvas comum.
    if (items.some((l) => l.kind === 'clip' && (l.clip.kind === 'title' || l.clip.kind === 'caption') && needsBackdrop(l.clip.textFx))) return false;
    // Brilho de metal (pintado nos pixels): o canvas comum, o mesmo desenho da exportação.
    if (needsCanvasFrame(p, t, items, opts.keyView, opts.trail)) return false;
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    for (const l of items) {
      if (l.kind === 'group') return false;
      if (l.kind === 'scene') {
        if (!this.drawScene(p, l.clips, t, opts, k, width, height, l.hide)) return false;
        continue;
      }
      if (l.kind === 'transition') {
        if (!this.drawTransition(p, l.span, l.u, t, opts, k, width, height)) return false;
        continue;
      }
      if (l.kind === 'effect') {
        if (!this.drawEffect(p, l.clip, t, k, width, height)) return false;
        continue;
      }
      if (!this.drawFlat(p, l.clip, t, opts, k, width, height)) return false;
    }
    return true;
  }

  dispose(): void {
    const gl = this.gl;
    this.grade?.dispose();
    this.trans?.dispose();
    this.fx?.er.dispose();
    if (this.fx) gl.deleteTexture(this.fx.tex);
    this.glass?.r.dispose();
    if (this.glass) gl.deleteTexture(this.glass.tex);
    if (this.osd) gl.deleteTexture(this.osd.tex);
    if (this.clipOsd) gl.deleteTexture(this.clipOsd.tex);
    if (this.fxCut) gl.deleteProgram(this.fxCut.prog);
    for (const l of this.layers) {
      gl.deleteFramebuffer(l.fb);
      gl.deleteTexture(l.tex);
    }
    for (const sp of this.sprites.values()) gl.deleteTexture(sp.tex);
    this.sprites.clear();
    if (this.sceneTex) gl.deleteTexture(this.sceneTex);
    for (const m of this.maskTex.values()) gl.deleteTexture(m.tex);
    this.maskTex.clear();
    if (this.matteTex) gl.deleteTexture(this.matteTex);
    if (this.maskProg) gl.deleteProgram(this.maskProg.prog);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
