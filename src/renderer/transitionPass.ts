// As transições no caminho do canvas comum (prévia parada, exportação, cache de
// render). Os dois lados são desenhados em canvas transparentes do tamanho do
// quadro, passam pelo shader das transições (transitionShader.ts) numa placa de
// vídeo própria e voltam como uma imagem só para o renderFrame. Sem placa de
// vídeo, uma versão mais simples no canvas comum (mesmos movimentos, sem os
// rastros finos): o vídeo nunca sai sem a transição.
import type { TransitionSpan } from '../core/transitions';
import { directionVector, TransitionProgram } from './transitionShader';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const smooth = (a: number, b: number, x: number) => {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
};
const ease = (x: number) => {
  const u = Math.min(1, Math.max(0, x));
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
};

class TransitionPass {
  private glCanvas: OffscreenCanvas | null = null;
  private gl: WebGLRenderingContext | null = null;
  private prog: TransitionProgram | null = null;
  private texA: WebGLTexture | null = null;
  private texB: WebGLTexture | null = null;
  private failed = false;
  private layerA = new OffscreenCanvas(1, 1);
  private layerB = new OffscreenCanvas(1, 1);
  private ctxA = this.layerA.getContext('2d')!;
  private ctxB = this.layerB.getContext('2d')!;
  private out = new OffscreenCanvas(1, 1);
  private octx = this.out.getContext('2d')!;
  private scratch = new OffscreenCanvas(1, 1);
  private sctx = this.scratch.getContext('2d')!;
  /** Quem fez a última transição: a placa de vídeo ou o canvas comum (testes). */
  last: 'gl' | 'cpu' | null = null;
  /** Força o caminho sem placa (teste). */
  forceCpu = false;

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
      const gl = cv.getContext('webgl', { alpha: true, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: true, powerPreference: 'default' }) as WebGLRenderingContext | null;
      if (!gl) {
        this.failed = true;
        return false;
      }
      const prog = new TransitionProgram(gl);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      const tex = () => {
        const t = gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return t;
      };
      this.texA = tex();
      this.texB = tex();
      gl.disable(gl.BLEND);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      this.glCanvas = cv;
      this.gl = gl;
      this.prog = prog;
      return true;
    } catch (e) {
      console.warn('Transições sem placa de vídeo:', e);
      this.failed = true;
      return false;
    }
  }

  usesGl(): boolean {
    return this.ensureGl();
  }

  private size(cv: OffscreenCanvas, w: number, h: number): void {
    if (cv.width !== w || cv.height !== h) {
      cv.width = w;
      cv.height = h;
    }
  }

  /** O quadro da transição `s` no andamento `u`, em `w`×`h`. Devolve um canvas reaproveitado: desenhe-o logo. */
  apply(s: TransitionSpan, u: number, paint: (ctx: Ctx2D, side: 'a' | 'b') => void, w: number, h: number): OffscreenCanvas {
    w = Math.max(1, Math.round(w));
    h = Math.max(1, Math.round(h));
    for (const cv of [this.layerA, this.layerB, this.out]) this.size(cv, w, h);
    this.ctxA.clearRect(0, 0, w, h);
    this.ctxB.clearRect(0, 0, w, h);
    paint(this.ctxA, 'a');
    paint(this.ctxB, 'b');
    const o = this.octx;
    o.setTransform(1, 0, 0, 1, 0, 0);
    o.globalAlpha = 1;
    o.filter = 'none';
    o.globalCompositeOperation = 'source-over';
    o.clearRect(0, 0, w, h);
    if (this.ensureGl()) {
      const gl = this.gl!;
      const cv = this.glCanvas!;
      if (cv.width < w || cv.height < h) {
        cv.width = Math.max(cv.width, w);
        cv.height = Math.max(cv.height, h);
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.texA);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.layerA);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.texB);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.layerB);
      gl.activeTexture(gl.TEXTURE0);
      gl.viewport(0, cv.height - h, w, h);
      this.prog!.use({ type: s.type, progress: u, direction: s.direction, seed: s.seed }, [w, h], false);
      this.prog!.draw(w, h);
      if (!gl.isContextLost()) {
        o.globalCompositeOperation = 'copy';
        o.drawImage(cv, 0, 0, w, h, 0, 0, w, h);
        o.globalCompositeOperation = 'source-over';
        this.last = 'gl';
        return this.out;
      }
      o.clearRect(0, 0, w, h);
    }
    this.cpu(s, u, w, h);
    this.last = 'cpu';
    return this.out;
  }

  /** Sem placa de vídeo: os mesmos movimentos no canvas comum. */
  private cpu(s: TransitionSpan, u: number, w: number, h: number): void {
    const o = this.octx;
    const A = this.layerA;
    const B = this.layerB;
    const [dx, dy] = directionVector(s.direction);
    const mix = (m: number, a: CanvasImageSource = A, b: CanvasImageSource = B) => {
      o.globalCompositeOperation = 'source-over';
      o.globalAlpha = 1 - m;
      o.drawImage(a, 0, 0);
      o.globalCompositeOperation = 'lighter';
      o.globalAlpha = m;
      o.drawImage(b, 0, 0);
      o.globalCompositeOperation = 'source-over';
      o.globalAlpha = 1;
    };
    const at = (img: CanvasImageSource, x: number, y: number, scale = 1) => {
      o.drawImage(img, w / 2 + x - (w * scale) / 2, h / 2 + y - (h * scale) / 2, w * scale, h * scale);
    };
    const light = (stops: [number, string][], cx: number, cy: number, r: number, amount: number) => {
      if (amount <= 0) return;
      const g = o.createRadialGradient(cx, cy, 0, cx, cy, r);
      for (const [k, c] of stops) g.addColorStop(k, c);
      o.globalCompositeOperation = 'screen';
      o.globalAlpha = Math.min(1, amount);
      o.fillStyle = g;
      o.fillRect(0, 0, w, h);
      o.globalCompositeOperation = 'source-over';
      o.globalAlpha = 1;
    };
    switch (s.type) {
      case 'dissolve':
        return mix(smooth(0, 1, u));
      case 'fadeBlack':
        o.globalAlpha = u < 0.5 ? 1 - smooth(0, 0.5, u) : smooth(0.5, 1, u);
        o.drawImage(u < 0.5 ? A : B, 0, 0);
        o.globalAlpha = 1;
        return;
      case 'flashWhite': {
        mix(smooth(0.42, 0.58, u));
        o.globalAlpha = Math.pow(Math.max(0, 1 - Math.abs(u - 0.5) * 2), 1.6);
        o.fillStyle = '#fff';
        o.fillRect(0, 0, w, h);
        o.globalAlpha = 1;
        return;
      }
      case 'push': {
        const e = ease(u);
        at(A, dx * e * w, dy * e * h);
        at(B, dx * (e - 1) * w, dy * (e - 1) * h);
        return;
      }
      case 'slide': {
        const e = 1 - Math.pow(1 - u, 3);
        at(A, 0, 0);
        at(B, dx * (e - 1) * w, dy * (e - 1) * h);
        return;
      }
      case 'wipe':
      case 'iris': {
        at(A, 0, 0);
        o.save();
        o.beginPath();
        const e = ease(u);
        if (s.type === 'iris') o.arc(w / 2, h / 2, e * Math.hypot(w, h) * 0.52, 0, Math.PI * 2);
        else if (dx) o.rect(dx < 0 ? w * (1 - e) : 0, 0, w * e, h);
        else o.rect(0, dy < 0 ? h * (1 - e) : 0, w, h * e);
        o.clip();
        at(B, 0, 0);
        o.restore();
        return;
      }
      case 'zoom':
      case 'zoomBlur': {
        const sA = 1 + Math.pow(Math.min(1, u * 2), 2) * (s.type === 'zoomBlur' ? 0.8 : 1);
        const sB = 1 + Math.pow(Math.min(1, Math.max(0, 2 - u * 2)), 2) * (s.type === 'zoomBlur' ? 0.8 : 1);
        const m = smooth(0.42, 0.58, u);
        const k = u < 0.5 ? u * 2 : (1 - u) * 2;
        if (s.type === 'zoomBlur') o.filter = `blur(${(k * k * 0.012 * h).toFixed(2)}px)`;
        o.globalAlpha = 1 - m;
        at(A, 0, 0, sA);
        o.globalCompositeOperation = 'lighter';
        o.globalAlpha = m;
        at(B, 0, 0, sB);
        o.globalCompositeOperation = 'source-over';
        o.globalAlpha = 1;
        o.filter = 'none';
        return;
      }
      case 'whip': {
        // Rastro: a média de cópias do empurrar ao longo do movimento.
        const e = ease(u);
        const v = u < 0.5 ? 12 * u * u : 12 * (1 - u) * (1 - u);
        const len = 0.07 * v;
        const N = 10;
        const sc = this.sctx;
        this.size(this.scratch, w, h);
        for (let i = 0; i < N; i++) {
          const off = (i / (N - 1) - 0.5) * len;
          sc.setTransform(1, 0, 0, 1, 0, 0);
          sc.clearRect(0, 0, w, h);
          sc.drawImage(A, (dx * e - dx * off) * w, (dy * e - dy * off) * h);
          sc.drawImage(B, (dx * (e - 1) - dx * off) * w, (dy * (e - 1) - dy * off) * h);
          o.globalCompositeOperation = i ? 'lighter' : 'source-over';
          o.globalAlpha = 1 / N;
          o.drawImage(this.scratch, 0, 0);
        }
        o.globalCompositeOperation = 'source-over';
        o.globalAlpha = 1;
        return;
      }
      case 'blurDissolve': {
        const R = 0.035 * h * 0.6;
        const m = smooth(0.25, 0.75, u);
        o.filter = `blur(${(R * smooth(0, 0.7, u)).toFixed(2)}px)`;
        o.globalAlpha = 1 - m;
        o.drawImage(A, 0, 0);
        o.filter = `blur(${(R * (1 - smooth(0.3, 1, u))).toFixed(2)}px)`;
        o.globalCompositeOperation = 'lighter';
        o.globalAlpha = m;
        o.drawImage(B, 0, 0);
        o.globalCompositeOperation = 'source-over';
        o.globalAlpha = 1;
        o.filter = 'none';
        return;
      }
      case 'lightLeak': {
        mix(smooth(0.35, 0.65, u));
        const env = Math.pow(Math.sin(Math.PI * u), 1.2) * 1.15;
        const cx = (-0.3 + 1.6 * u) * w;
        light([[0, 'rgba(255,140,40,1)'], [0.5, 'rgba(255,70,60,0.5)'], [1, 'rgba(0,0,0,0)']], cx, h * (0.3 + 0.4 * s.seed), h * 0.9, env);
        light([[0, 'rgba(255,210,110,1)'], [1, 'rgba(0,0,0,0)']], cx - w * 0.25, h * 0.7, h * 0.6, env * 0.8);
        return;
      }
      case 'spin': {
        // Sem placa: gira e amplia até cobrir o quadro, sem rastro.
        const sgn = dx + dy < 0 ? -1 : 1;
        const qa = Math.min(1, u * 2);
        const qb = Math.min(1, Math.max(0, 2 - u * 2));
        const m = smooth(0.44, 0.56, u);
        const long = Math.max(w / h, h / w);
        const turn = (img: CanvasImageSource, a: number, zoom: number) => {
          const cover = Math.abs(Math.cos(a)) + long * Math.abs(Math.sin(a));
          o.save();
          o.translate(w / 2, h / 2);
          o.rotate(a);
          o.scale(cover * zoom, cover * zoom);
          o.drawImage(img, -w / 2, -h / 2);
          o.restore();
        };
        o.globalAlpha = 1 - m;
        turn(A, (sgn * Math.PI * qa ** 3) / 2, 1 + 0.3 * qa * qa);
        o.globalCompositeOperation = 'lighter';
        o.globalAlpha = m;
        turn(B, (-sgn * Math.PI * qb ** 3) / 2, 1 + 0.3 * qb * qb);
        o.globalCompositeOperation = 'source-over';
        o.globalAlpha = 1;
        return;
      }
      case 'speedRamp':
        o.drawImage(u < 0.5 ? A : B, 0, 0);
        return;
      case 'filmBurn': {
        mix(smooth(0.42, 0.58, u));
        const env = Math.sin(Math.PI * u);
        const ox = s.seed > 0.5 ? w : 0;
        const r = Math.max(w, h) * (0.3 + 1.2 * env);
        light([[0, 'rgba(255,250,235,1)'], [0.35, 'rgba(255,190,80,1)'], [0.7, 'rgba(255,80,10,0.8)'], [1, 'rgba(0,0,0,0)']], ox, h * s.seed, r, Math.min(1, env * 1.6));
        return;
      }
    }
  }
}

export const transitionPass = new TransitionPass();

/** O gancho `transition` do renderFrame. */
export function transition(s: TransitionSpan, u: number, paint: (ctx: Ctx2D, side: 'a' | 'b') => void, w: number, h: number): CanvasImageSource | null {
  return transitionPass.apply(s, u, paint, w, h);
}
