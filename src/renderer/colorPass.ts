// A cor no caminho do canvas comum (prévia parada, exportação, cache de render e
// tela Cor). O quadro do vídeo é desenhado no tamanho em que vai aparecer, passa
// pelo shader da cor (colorShader.ts) numa placa de vídeo própria e volta como
// imagem para o renderFrame desenhar no lugar do vídeo. Sem placa de vídeo, a
// mesma conta roda no processador (grade.ts): mais devagar, com as mesmas cores.
// Nunca sai um quadro sem a cor.
import { gradeImageData, resolveColor, type ColorUniforms } from '../core/color/grade';
import type { Project, VideoClip } from '../core/model';
import type { VideoFrame } from '../core/render';
import { GradeProgram } from './colorShader';

class ColorPass {
  private glCanvas: OffscreenCanvas | null = null;
  private gl: WebGLRenderingContext | null = null;
  private prog: GradeProgram | null = null;
  private tex: WebGLTexture | null = null;
  private out: OffscreenCanvas;
  private octx: OffscreenCanvasRenderingContext2D;
  private failed = false;
  /** Quem fez a última cor: a placa de vídeo ou o processador (para os testes e para a dica). */
  last: 'gl' | 'cpu' | null = null;
  /** Força o caminho do processador (teste: as duas contas dão o mesmo quadro). */
  forceCpu = false;

  constructor() {
    this.out = new OffscreenCanvas(1, 1);
    this.octx = this.out.getContext('2d')!;
  }

  private ensureGl(): boolean {
    if (this.failed || this.forceCpu) return false;
    if (this.gl && !this.gl.isContextLost()) return true;
    try {
      this.prog?.dispose();
    } catch {
      /* contexto perdido */
    }
    this.gl = null;
    this.prog = null;
    try {
      const cv = new OffscreenCanvas(16, 16);
      const gl = cv.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: true, powerPreference: 'default' }) as WebGLRenderingContext | null;
      if (!gl) {
        this.failed = true;
        return false;
      }
      const prog = new GradeProgram(gl);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.disable(gl.BLEND);
      this.glCanvas = cv;
      this.gl = gl;
      this.prog = prog;
      this.tex = tex;
      return true;
    } catch (e) {
      console.warn('Cor sem placa de vídeo:', e);
      this.failed = true;
      return false;
    }
  }

  /** A placa de vídeo está disponível para a cor? */
  usesGl(): boolean {
    return this.ensureGl();
  }

  /**
   * A imagem `src` (no tamanho `w`×`h`) com a cor `u`. Devolve um canvas reaproveitado: desenhe-o logo, antes de
   * pedir outra cor.
   */
  apply(u: ColorUniforms, src: CanvasImageSource, w: number, h: number): OffscreenCanvas {
    w = Math.max(1, Math.round(w));
    h = Math.max(1, Math.round(h));
    if (this.out.width !== w || this.out.height !== h) {
      this.out.width = w;
      this.out.height = h;
    }
    const o = this.octx;
    o.globalAlpha = 1;
    o.globalCompositeOperation = 'copy';
    o.drawImage(src, 0, 0, w, h);
    o.globalCompositeOperation = 'source-over';
    if (this.ensureGl()) {
      const gl = this.gl!;
      const cv = this.glCanvas!;
      // O buffer da placa só cresce: trocar de tamanho a cada imagem custaria mais que desenhar num canto dele.
      if (cv.width < w || cv.height < h) {
        cv.width = Math.max(cv.width, w);
        cv.height = Math.max(cv.height, h);
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.out);
      // O retângulo fica no alto do canvas (o quad vira de cabeça para baixo no clip space).
      gl.viewport(0, cv.height - h, w, h);
      this.prog!.use(u, [w, h]);
      this.prog!.quad(0, 0, w, h, 1);
      if (!gl.isContextLost()) {
        o.globalCompositeOperation = 'copy';
        o.drawImage(cv, 0, 0, w, h, 0, 0, w, h);
        o.globalCompositeOperation = 'source-over';
        this.last = 'gl';
        return this.out;
      }
      // Perdeu a placa no meio: refaz a imagem e segue pelo processador.
      o.globalCompositeOperation = 'copy';
      o.drawImage(src, 0, 0, w, h);
      o.globalCompositeOperation = 'source-over';
    }
    const img = o.getImageData(0, 0, w, h);
    gradeImageData(u, img.data);
    o.putImageData(img, 0, 0);
    this.last = 'cpu';
    return this.out;
  }
}

export const colorPass = new ColorPass();

/**
 * O gancho `colorize` do renderFrame: o quadro do vídeo com a cor do clipe no instante `t`, no tamanho em que vai
 * aparecer (no máximo o do próprio vídeo).
 */
export function colorize(p: Project, c: VideoClip, f: VideoFrame, t: number, w: number, h: number): CanvasImageSource | null {
  const u = resolveColor(p, c, t);
  if (!u) return null;
  return colorPass.apply(u, f.image, w, h);
}
