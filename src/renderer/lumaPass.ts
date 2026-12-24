// O recorte pela luz na placa de vídeo: a luz de cada ponto da outra camada vira a transparência do molde, sem trazer o
// quadro inteiro para o processador (num quadro de 1080x1920 isso custava uns 60 ms por molde na exportação). A mesma
// conta de lumaToAlpha (src/core/mask.ts); sem placa, quem desenha usa a do processador.
import { isRealGpu } from '../core/exportSurface';
import { lumaMatte, setLumaPass } from '../core/render';

const VERT = `attribute vec2 p; varying vec2 v; void main() { v = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

// A cor chega já multiplicada pela opacidade: a luz dela é a luz vezes a opacidade, que é o alfa do molde (branco).
const LUMA = `precision highp float;
varying vec2 v;
uniform sampler2D image;
void main() {
  gl_FragColor = vec4(dot(texture2D(image, v).rgb, vec3(0.2126, 0.7152, 0.0722)));
}`;

interface Kit {
  cv: OffscreenCanvas;
  gl: WebGLRenderingContext;
  /** Placa de verdade: numa simulada pelo processador, trazer o resultado de volta custa mais do que a conta. */
  real: boolean;
}

let kit: Kit | null = null;
let failed = false;

function open(): Kit | null {
  if (kit?.gl.isContextLost()) kit = null;
  if (!kit) {
    if (failed) return null;
    try {
      const cv = new OffscreenCanvas(1, 1);
      const gl = cv.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true }) as WebGLRenderingContext | null;
      if (!gl) throw new Error('sem webgl');
      const p = gl.createProgram()!;
      for (const [type, code] of [
        [gl.VERTEX_SHADER, VERT],
        [gl.FRAGMENT_SHADER, LUMA],
      ] as const) {
        const s = gl.createShader(type)!;
        gl.shaderSource(s, code);
        gl.compileShader(s);
        gl.attachShader(p, s);
      }
      gl.bindAttribLocation(p, 0, 'p');
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'shader do recorte pela luz');
      gl.useProgram(p);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.disable(gl.BLEND);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      // Ponto a ponto, sem misturar vizinhos: a imagem tem o tamanho do molde.
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.uniform1i(gl.getUniformLocation(p, 'image'), 0);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      kit = { cv, gl, real: isRealGpu(String((dbg && gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || '')) };
    } catch (e) {
      console.warn('Recorte pela luz sem placa de vídeo:', e);
      failed = true;
      return null;
    }
  }
  return kit;
}

/** Vale a pena fazer na placa: há uma de verdade (ou o teste pediu a simulada). */
function ready(): boolean {
  const k = open();
  return !!k && (k.real || lumaMatte.emulated);
}

/** O molde pela luz de `image` (`w`×`h`) num canvas reaproveitado (desenhe-o logo), ou null sem placa. */
export function lumaAlphaGl(image: CanvasImageSource, w: number, h: number): OffscreenCanvas | null {
  const k = open();
  if (!k) return null;
  const { gl } = k;
  if (k.cv.width !== w || k.cv.height !== h) {
    k.cv.width = w;
    k.cv.height = h;
  }
  gl.viewport(0, 0, w, h);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image as TexImageSource);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  return gl.isContextLost() ? null : k.cv;
}

setLumaPass({ ready, run: lumaAlphaGl });
