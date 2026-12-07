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
import type { CaptionClip, Project, TitleClip } from '../core/model';
import { drawText, layoutText, type RenderOptions, videoRect, visibleClipsAt } from '../core/render';
import { compileProgram, GradeProgram, QUAD_VERT } from './colorShader';

const FRAG = `
precision mediump float;
uniform sampler2D u_tex;
uniform float u_alpha;
varying vec2 v_uv;
void main() {
  gl_FragColor = texture2D(u_tex, v_uv) * u_alpha;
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
  used: number;
}

/** Imagens de texto guardadas na placa (as usadas há mais tempo saem primeiro). */
const MAX_SPRITES = 48;

/** Escala da imagem do texto: arredondada para cima em degraus de 2^(1/4) (a imagem só encolhe, nunca estica e borra). */
export function spriteScale(s: number): number {
  if (!(s > 0)) return 0;
  return 2 ** (Math.ceil(Math.log2(s) * 4 - 1e-9) / 4);
}

export class GLCompositor {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext;
  private prog: WebGLProgram;
  /** O programa da cor (tela Cor), criado no primeiro vídeo com cor. null: não compilou nesta placa. */
  private grade: GradeProgram | null | undefined;
  private loc: { rect: WebGLUniformLocation; size: WebGLUniformLocation; alpha: WebGLUniformLocation };
  private videoTex = new WeakMap<object, WebGLTexture>();
  private sprites = new Map<string, Sprite>();
  private scratch = new OffscreenCanvas(1, 1);
  private measure = new OffscreenCanvas(1, 1).getContext('2d')!;
  private stamp = 0;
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
    this.loc = { rect: gl.getUniformLocation(prog, 'u_rect')!, size: gl.getUniformLocation(prog, 'u_size')!, alpha: gl.getUniformLocation(prog, 'u_alpha')! };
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

  private quad(x: number, y: number, w: number, h: number, alpha: number): void {
    const gl = this.gl;
    gl.uniform4f(this.loc.rect, x, y, w, h);
    gl.uniform1f(this.loc.alpha, Math.min(1, Math.max(0, alpha)));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /** A imagem do texto, desenhada pelo mesmo drawText do canvas comum, na escala `q`. */
  private sprite(c: TitleClip | CaptionClip, lines: string[], q: number, k: number): Sprite | null {
    const s = c.style;
    const key = JSON.stringify([c.text, s, q, k]);
    const hit = this.sprites.get(key);
    if (hit) {
      hit.used = ++this.stamp;
      return hit;
    }
    const ctx = this.measure;
    ctx.font = `${s.fontWeight} ${s.fontSize}px ${s.fontFamily}`;
    const lineHeight = s.fontSize * 1.2;
    const width = Math.max(1, ...lines.map((l) => ctx.measureText(l).width));
    const height = lineHeight * lines.length;
    // Caixa e sombra cabem com folga: a sombra desce e espalha até ~0,5 da fonte.
    const margin = s.fontSize * 0.45 + s.fontSize * 0.6;
    const bw = width + margin * 2;
    const bh = height + margin * 2;
    const w = Math.max(1, Math.ceil(bw * q));
    const h = Math.max(1, Math.ceil(bh * q));
    if (w > 8192 || h > 8192) return null;
    const cv = this.scratch;
    cv.width = w;
    cv.height = h;
    const g = cv.getContext('2d')!;
    g.clearRect(0, 0, w, h);
    g.setTransform(q, 0, 0, q, 0, 0);
    drawText(g, c, { lines, lineHeight, width, height, cx: bw / 2, cy: bh / 2, scale: 1, opacity: 1 }, k);
    const gl = this.gl;
    const tex = this.newTexture();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
    const sp: Sprite = { tex, w, h, q, ox: bw / 2, oy: bh / 2, used: ++this.stamp };
    this.sprites.set(key, sp);
    if (this.sprites.size > MAX_SPRITES) {
      const old = [...this.sprites.entries()].sort((a, b) => a[1].used - b[1].used)[0];
      gl.deleteTexture(old[1].tex);
      this.sprites.delete(old[0]);
    }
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

  /**
   * Compõe o quadro do tempo `t` no canvas da placa, em `width`×`height` (o
   * projeto vezes `opts.scale`). Devolve false se não conseguiu (contexto perdido).
   */
  render(p: Project, t: number, width: number, height: number, opts: RenderOptions): boolean {
    if (this.lost || this.gl.isContextLost()) {
      this.lost = true;
      return false;
    }
    const gl = this.gl;
    const k = opts.scale ?? 1;
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    gl.uniform2f(this.loc.size, width, height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    for (const c of visibleClipsAt(p, t)) {
      if (c.kind === 'video') {
        const f = opts.getVideoFrame(c);
        if (!f || !f.width || !f.height) continue;
        const r = videoRect(p, c, f, t, opts.dragOffset);
        if (r.opacity <= 0) continue;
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
          continue;
        }
        const u = resolveColor(p, c, t);
        if (u) {
          // Vídeo com cor: o mesmo retângulo, pelo shader da cor (as mesmas contas do canvas comum e da exportação).
          const g = this.gradeProgram();
          if (!g) return false;
          g.use(u, [width, height]);
          gl.bindTexture(gl.TEXTURE_2D, tex);
          g.quad(r.x * k, r.y * k, r.w * k, r.h * k, r.opacity);
          gl.useProgram(this.prog);
        } else this.quad(r.x * k, r.y * k, r.w * k, r.h * k, r.opacity);
      } else {
        const L = layoutText(this.measure, p, c, t, opts.dragOffset);
        if (L.opacity <= 0 || L.scale <= 0) continue;
        const q = spriteScale(L.scale * k);
        const sp = this.sprite(c, L.lines, q, k);
        if (!sp) continue;
        gl.bindTexture(gl.TEXTURE_2D, sp.tex);
        // A imagem foi desenhada na escala q; na tela ela fica na escala do instante (L.scale × k).
        const s = (L.scale * k) / q;
        const w = sp.w * s;
        const h = sp.h * s;
        this.quad(L.cx * k - sp.ox * L.scale * k, L.cy * k - sp.oy * L.scale * k, w, h, L.opacity);
      }
    }
    return true;
  }

  dispose(): void {
    const gl = this.gl;
    this.grade?.dispose();
    for (const sp of this.sprites.values()) gl.deleteTexture(sp.tex);
    this.sprites.clear();
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
