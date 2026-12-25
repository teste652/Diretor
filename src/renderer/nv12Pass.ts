// A leitura do quadro pronto da exportação sem parar tudo. Com getImageData, o processador ficava parado até a placa
// terminar o quadro (perto de um terço da exportação no notebook do Bruno) e ainda trazia 8 MB. Aqui a placa mesma
// passa o quadro para NV12 (3 MB, o que o codificador recebe) e guarda numa memória dela; o processador segue com o
// quadro seguinte e busca este quando a placa avisa que ficou pronto.
import { NV12_U, NV12_V, NV12_Y, nv12Fits, nv12Size } from '../core/nv12';

const VERT = `#version 300 es
in vec2 p;
void main() { gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

const vec3 = (k: readonly number[]) => `vec3(${k.map((n) => n.toFixed(9)).join(', ')})`;

// Cada ponto da saída leva 4 bytes seguidos do NV12: 4 luzes nas primeiras linhas; nas de baixo, 2 pares de cor (a média
// de 2×2 pontos). As mesmas contas de rgbaToNv12.
const FRAG = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D image;
uniform int rows;
out vec4 o;
vec3 at(int x, int y) { return texelFetch(image, ivec2(x, y), 0).rgb; }
float luma(int x, int y) { return ${(16 / 255).toFixed(9)} + dot(at(x, y), ${vec3(NV12_Y)}); }
vec2 chroma(int x, int y) {
  vec3 c = (at(x, y) + at(x + 1, y) + at(x, y + 1) + at(x + 1, y + 1)) * 0.25;
  return ${(128 / 255).toFixed(9)} + vec2(dot(c, ${vec3(NV12_U)}), dot(c, ${vec3(NV12_V)}));
}
void main() {
  ivec2 q = ivec2(gl_FragCoord.xy);
  int x = q.x * 4;
  if (q.y < rows) o = vec4(luma(x, q.y), luma(x + 1, q.y), luma(x + 2, q.y), luma(x + 3, q.y));
  else { int y = (q.y - rows) * 2; o = vec4(chroma(x, y), chroma(x + 2, y)); }
}`;

/** Quantos quadros podem estar na placa esperando a leitura enquanto os seguintes são desenhados. */
export const FRAMES_AHEAD = 2;

/** Espera olhando sem parar por este tempo (ms); depois, dorme 1 ms entre uma olhada e outra. */
const SPIN_MS = 3;
/** Passou disto, a placa travou: quem chama refaz os quadros no processador. */
const STUCK_MS = 20_000;

/** Devolve a vez para a janela (o aviso da placa só chega entre uma tarefa e outra), sem a espera mínima do setTimeout. */
const channel = new MessageChannel();
const turns: (() => void)[] = [];
channel.port1.onmessage = () => turns.shift()?.();
const turn = () =>
  new Promise<void>((done) => {
    turns.push(done);
    channel.port2.postMessage(0);
  });

export class Nv12Reader {
  private readonly slots: WebGLBuffer[] = [];
  private readonly waiting: { slot: WebGLBuffer; sync: WebGLSync }[] = [];
  private readonly bytes: Uint8Array<ArrayBuffer>;
  private dead = false;

  private constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly w: number,
    private readonly h: number,
  ) {
    this.bytes = new Uint8Array(nv12Size(w, h));
  }

  /** null: esta placa não faz (ou o tamanho não cabe): a leitura continua pelo getImageData. */
  static open(w: number, h: number): Nv12Reader | null {
    if (!nv12Fits(w, h)) return null;
    let gl: WebGL2RenderingContext | null = null;
    try {
      gl = new OffscreenCanvas(1, 1).getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
      if (!gl || Math.max(w, (h * 3) / 2) > (gl.getParameter(gl.MAX_TEXTURE_SIZE) as number)) throw new Error('sem webgl2 para este tamanho');
      const r = new Nv12Reader(gl, w, h);
      r.setup();
      return r;
    } catch (e) {
      console.warn('Quadro da exportação lido do jeito comum:', e);
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
      return null;
    }
  }

  private setup(): void {
    const { gl, w, h } = this;
    const p = gl.createProgram()!;
    for (const [type, code] of [
      [gl.VERTEX_SHADER, VERT],
      [gl.FRAGMENT_SHADER, FRAG],
    ] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, code);
      gl.compileShader(s);
      gl.attachShader(p, s);
    }
    gl.bindAttribLocation(p, 0, 'p');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'shader do NV12');
    gl.useProgram(p);
    gl.uniform1i(gl.getUniformLocation(p, 'image'), 0);
    gl.uniform1i(gl.getUniformLocation(p, 'rows'), h);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.disable(gl.BLEND);
    gl.disable(gl.DITHER);
    gl.activeTexture(gl.TEXTURE0);
    const out = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, out);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w / 4, (h * 3) / 2);
    gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, out, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('framebuffer do NV12');
    gl.viewport(0, 0, w / 4, (h * 3) / 2);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    // O quadro é opaco: sem isto o Chromium ainda o "desmultiplicaria" pela opacidade.
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    for (let i = 0; i < FRAMES_AHEAD; i++) {
      const b = gl.createBuffer()!;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, b);
      // COPY, e não READ: com READ, o Chromium 156 faz uma cópia a mais de cada quadro que o getBufferSubData não usa.
      gl.bufferData(gl.PIXEL_PACK_BUFFER, this.bytes.byteLength, gl.STREAM_COPY);
      this.slots.push(b);
    }
    const bad = gl.getError();
    if (bad) throw new Error(`webgl2 respondeu ${bad}`);
  }

  /** Quadros já entregues à placa e ainda não buscados. */
  get pending(): number {
    return this.waiting.length;
  }

  /** Manda a placa converter e guardar o quadro que está em `canvas` (dali em diante ele pode ser redesenhado). */
  push(canvas: OffscreenCanvas): boolean {
    const { gl, w, h } = this;
    const slot = this.slots.pop();
    if (this.dead || !slot) return false;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, slot);
    gl.readPixels(0, 0, w / 4, (h * 3) / 2, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    if (!sync || gl.isContextLost()) {
      this.dead = true;
      return false;
    }
    this.waiting.push({ slot, sync });
    return true;
  }

  /** O quadro mais antigo, quando a placa termina (o mesmo Uint8Array toda vez: use antes do próximo). null: a placa falhou. */
  async pull(): Promise<Uint8Array | null> {
    const { gl } = this;
    const next = this.waiting.shift();
    if (!next) return null;
    const began = performance.now();
    while (!this.dead && !gl.isContextLost() && gl.getSyncParameter(next.sync, gl.SYNC_STATUS) !== gl.SIGNALED) {
      const waited = performance.now() - began;
      if (waited > STUCK_MS) this.dead = true;
      await turn();
      if (waited > SPIN_MS) await new Promise((r) => setTimeout(r, 1));
    }
    if (this.dead || gl.isContextLost()) {
      this.dead = true;
      return null;
    }
    gl.deleteSync(next.sync);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, next.slot);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.bytes);
    this.slots.push(next.slot);
    if (gl.isContextLost()) {
      this.dead = true;
      return null;
    }
    return this.bytes;
  }

  dispose(): void {
    this.dead = true;
    this.waiting.length = 0;
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
