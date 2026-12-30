// O vidro no caminho do canvas comum (prévia parada, exportação, trechos preparados, galerias): o que está atrás vai
// para uma placa de vídeo própria, passa pelo mesmo shader da prévia tocando (glassShader.ts) e volta como imagem.
import type { GlassFrame } from '../core/glass';
import { setGlassPass } from '../core/render';
import { GlassRenderer } from './glassShader';

let state: { cv: OffscreenCanvas; gl: WebGLRenderingContext; r: GlassRenderer; tex: WebGLTexture; inp: OffscreenCanvasRenderingContext2D } | null = null;
let failed = false;

function ready(): typeof state {
  if (state && !state.gl.isContextLost()) return state;
  if (failed) return null;
  state = null;
  const cv = new OffscreenCanvas(16, 16);
  const gl = cv.getContext('webgl', { alpha: true, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: true }) as WebGLRenderingContext | null;
  const inp = new OffscreenCanvas(1, 1).getContext('2d');
  if (!gl || !inp) {
    failed = true;
    return null;
  }
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  const r = new GlassRenderer(gl);
  if (!r.warm()) {
    failed = !gl.isContextLost();
    return null;
  }
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  for (const f of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, f, gl.LINEAR);
  for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, w, gl.CLAMP_TO_EDGE);
  return (state = { cv, gl, r, tex, inp });
}

/** O vidro `fr` pronto, no canto de cima à esquerda da imagem devolvida (reaproveitada: desenhe-a logo). `back` pinta o que está atrás. */
export function glassImage(fr: GlassFrame, back: (g: OffscreenCanvasRenderingContext2D) => void): CanvasImageSource | null {
  const s = ready();
  if (!s) return null;
  const { cv, gl, r, tex, inp } = s;
  const { from, box } = fr;
  if (inp.canvas.width !== from.w || inp.canvas.height !== from.h) {
    inp.canvas.width = from.w;
    inp.canvas.height = from.h;
  } else {
    inp.setTransform(1, 0, 0, 1, 0, 0);
    inp.clearRect(0, 0, from.w, from.h);
  }
  back(inp);
  // O buffer da placa só cresce: vidros de tamanhos diferentes no mesmo quadro não o refazem.
  if (cv.width < box.w || cv.height < box.h) {
    cv.width = Math.max(cv.width, box.w);
    cv.height = Math.max(cv.height, box.h);
  }
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, inp.canvas);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  r.draw(fr, tex, false, { fb: null, w: cv.width, h: cv.height, x: box.x, y: box.y });
  return gl.isContextLost() ? null : cv;
}

setGlassPass(glassImage);
