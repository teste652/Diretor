// Os efeitos de vídeo no caminho do canvas comum (prévia parada, exportação, cache
// de render, galeria). O quadro já desenhado embaixo do efeito vai para uma placa
// de vídeo própria, passa pelo shader do efeito (effectShader.ts) e volta como
// imagem para o renderFrame pôr no lugar. Sem placa de vídeo (raro: o Electron tem
// a placa por software), sai uma versão simples feita com os filtros do canvas,
// para o efeito nunca sumir do vídeo.
import type { EffectFrame } from '../core/effects';
import { EffectRenderer } from './effectShader';

class EffectPass {
  private glCanvas: OffscreenCanvas | null = null;
  private gl: WebGLRenderingContext | null = null;
  private er: EffectRenderer | null = null;
  private tex: WebGLTexture | null = null;
  private inp: OffscreenCanvas;
  private ictx: OffscreenCanvasRenderingContext2D;
  private out: OffscreenCanvas;
  private octx: OffscreenCanvasRenderingContext2D;
  private failed = false;
  /** Quem fez o último efeito: a placa de vídeo ou o processador (para os testes). */
  last: 'gl' | 'cpu' | null = null;
  /** Força o caminho simples (teste). */
  forceCpu = false;

  constructor() {
    this.inp = new OffscreenCanvas(1, 1);
    this.ictx = this.inp.getContext('2d')!;
    this.out = new OffscreenCanvas(1, 1);
    this.octx = this.out.getContext('2d')!;
  }

  private ensureGl(): boolean {
    if (this.failed || this.forceCpu) return false;
    if (this.gl && !this.gl.isContextLost()) return true;
    try {
      this.er?.dispose();
    } catch {
      /* contexto perdido */
    }
    this.gl = null;
    this.er = null;
    try {
      const cv = new OffscreenCanvas(16, 16);
      const gl = cv.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: true, powerPreference: 'default' }) as WebGLRenderingContext | null;
      if (!gl) {
        this.failed = true;
        return false;
      }
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      const er = new EffectRenderer(gl);
      if (!er.warm()) {
        er.dispose();
        this.failed = true;
        return false;
      }
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.disable(gl.BLEND);
      this.glCanvas = cv;
      this.gl = gl;
      this.er = er;
      this.tex = tex;
      return true;
    } catch (e) {
      console.warn('Efeitos sem placa de vídeo:', e);
      this.failed = true;
      return false;
    }
  }

  /** A placa de vídeo está disponível para os efeitos? */
  usesGl(): boolean {
    return this.ensureGl();
  }

  /**
   * O pedaço (`x`, `y`, `w`×`h`) de `src` com o efeito do quadro `fr`. Devolve um canvas reaproveitado: desenhe-o logo,
   * antes de pedir outro efeito.
   */
  apply(fr: EffectFrame, src: CanvasImageSource, x: number, y: number, w: number, h: number): OffscreenCanvas {
    w = Math.max(1, Math.round(w));
    h = Math.max(1, Math.round(h));
    for (const c of [this.inp, this.out]) {
      if (c.width !== w || c.height !== h) {
        c.width = w;
        c.height = h;
      }
    }
    const i = this.ictx;
    i.globalAlpha = 1;
    i.globalCompositeOperation = 'copy';
    i.drawImage(src, x, y, w, h, 0, 0, w, h);
    i.globalCompositeOperation = 'source-over';
    const o = this.octx;
    if (this.ensureGl()) {
      const gl = this.gl!;
      const cv = this.glCanvas!;
      // O buffer da placa só cresce: trocar de tamanho a cada imagem (galeria e prévia juntas) custaria mais.
      if (cv.width < w || cv.height < h) {
        cv.width = Math.max(cv.width, w);
        cv.height = Math.max(cv.height, h);
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.inp);
      // O retângulo fica no alto do canvas (o quad vira de cabeça para baixo no clip space).
      this.er!.draw(fr, this.tex!, false, w, h, null, [0, cv.height - h, w, h]);
      if (!gl.isContextLost()) {
        o.globalCompositeOperation = 'copy';
        o.drawImage(cv, 0, 0, w, h, 0, 0, w, h);
        o.globalCompositeOperation = 'source-over';
        this.last = 'gl';
        return this.out;
      }
    }
    simpleEffect(o, this.inp, fr, w, h);
    this.last = 'cpu';
    return this.out;
  }
}

/**
 * O efeito sem placa de vídeo: só o principal de cada tipo (cor, suavidade, linhas e escurecido das bordas), com os
 * filtros do canvas. Bem mais simples que o shader, mas o vídeo não sai sem o efeito.
 */
function simpleEffect(o: OffscreenCanvasRenderingContext2D, src: OffscreenCanvas, fr: EffectFrame, w: number, h: number): void {
  const P = fr.params;
  const ref = Math.min(w, h) / 1080;
  const f: string[] = [];
  if (fr.type === 'vhs') f.push(`blur(${(0.6 + P.soft * 1.6) * ref}px)`, `saturate(${P.sat})`, `brightness(${1 + P.fade * 0.3})`, `contrast(${1 - P.fade * 0.4})`);
  else if (fr.type === 'retro') f.push(`saturate(${P.sat})`, `contrast(${P.contrast})`, `blur(${P.soft * ref}px)`);
  else if (fr.type === 'hacker') f.push(`grayscale(${P.mono})`, `brightness(${1 - P.darken * 0.5})`, `contrast(1.2)`);
  else if (fr.type === 'film') f.push(`grayscale(${P.bw})`, `sepia(${P.sepia})`, `contrast(${P.contrast})`, `blur(${P.soft * ref}px)`);
  else if (fr.type === 'light') f.push(`brightness(${1 - P.dark * 0.7})`, `saturate(${P.sat})`, `contrast(${P.contrast})`);
  o.save();
  o.globalCompositeOperation = 'copy';
  o.filter = f.join(' ') || 'none';
  o.drawImage(src, 0, 0);
  o.restore();
  o.save();
  if (fr.type === 'hacker') {
    // Verde de monitor de fósforo por cima.
    o.globalCompositeOperation = 'multiply';
    o.fillStyle = `hsl(${Math.round(P.hue * 360)} 100% 55%)`;
    o.globalAlpha = P.mono;
    o.fillRect(0, 0, w, h);
  }
  if (fr.type === 'vhs' || fr.type === 'retro' || fr.type === 'hacker') {
    // Linhas de varredura.
    o.globalCompositeOperation = 'source-over';
    o.globalAlpha = fr.type === 'vhs' ? 0.08 : 0.18 * (P.scan ?? 0.5);
    o.fillStyle = '#000';
    const step = Math.max(2, Math.round(h / 270));
    for (let y = 0; y < h; y += step) o.fillRect(0, y, w, Math.max(1, step / 2));
  }
  const vig = P.vignette ?? 0.3;
  if (vig > 0) {
    o.globalCompositeOperation = 'source-over';
    o.globalAlpha = Math.min(1, vig);
    const g = o.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.hypot(w, h) / 2);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.7)');
    o.fillStyle = g;
    o.fillRect(0, 0, w, h);
  }
  o.restore();
}

export const effectPass = new EffectPass();

/** O gancho `effect` do renderFrame. */
export function effect(fr: EffectFrame, src: CanvasImageSource, x: number, y: number, w: number, h: number): CanvasImageSource | null {
  return effectPass.apply(fr, src, x, y, w, h);
}
