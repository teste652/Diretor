// Voz recomendada no disco: passa o som decodificado de um vídeo pela cadeia do
// ffmpeg e grava o resultado ao lado (mesmo formato, mesmas amostras no mesmo
// lugar). Alguns filtros atrasam o som (o tirar ruído atrasa uns 25 ms, e o atraso
// muda entre versões do ffmpeg); o atraso de cada cadeia é medido uma vez com um
// som de teste e descontado, para a fala continuar em cima da boca.

import { type ChildProcess, spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { splitTempo } from '../core/speed';
import { SOUND_FX_MARK } from '../core/audio/soundFx';

const SR = 48000;

/** Ruído de teste (sempre o mesmo): 0,5 s de silêncio, 0,5 s de ruído forte, 0,5 s de silêncio. */
function probeSignal(): Int16Array {
  const n = Math.round(1.5 * SR);
  const out = new Int16Array(n * 2);
  let x = 12345;
  for (let i = 0; i < n; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    const r = ((x >>> 8) / 0xffffff - 0.5) * 2;
    const v = i >= SR / 2 && i < SR ? r * 12000 : r * 60;
    out[i * 2] = v;
    out[i * 2 + 1] = v;
  }
  return out;
}

function runFfmpeg(ff: string, args: string[], input: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const p = spawn(ff, args, { windowsHide: true });
    const chunks: Buffer[] = [];
    let err = '';
    p.stdout.on('data', (d: Buffer) => chunks.push(d));
    p.stderr.on('data', (d) => (err = (err + d).slice(-4000)));
    p.stdin.on('error', () => undefined);
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(err.trim().split('\n').pop() || `ffmpeg saiu com código ${code}`))));
    p.stdin.end(input);
  });
}

const latencies = new Map<string, Promise<number>>();

/**
 * "Sílabas" de teste para os efeitos de som (sempre as mesmas): tons com harmônicos de 110 a 220 Hz e chiados, com
 * envelope suave, durações e pausas variadas, como uma fala. Um efeito que muda o tom ou a fase (esquilo, robô,
 * sussurro) não deixa comparar amostra por amostra, mas mantém o sobe e desce do volume de cada sílaba.
 */
export function syllableSignal(secs: number, seed = 777): Int16Array {
  const n = Math.round(secs * SR);
  const out = new Int16Array(n * 2);
  let x = seed >>> 0;
  const rnd = () => ((x = (Math.imul(x, 1103515245) + 12345) >>> 0) >>> 8) / 0xffffff;
  let t = Math.round(0.3 * SR);
  while (t < n - SR / 2) {
    const len = Math.round((0.06 + 0.2 * rnd()) * SR);
    const f0 = 110 + 110 * rnd();
    const noisy = rnd() < 0.3;
    const amp = 0.25 + 0.25 * rnd();
    let ph = 0;
    for (let i = 0; i < len && t + i < n; i++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / len);
      ph += f0 / SR;
      let s = 0;
      if (!noisy) for (let h = 1; h <= 12; h++) s += Math.sin(2 * Math.PI * h * ph) / h;
      const v = (noisy ? (rnd() - 0.5) * 2 : s * 0.6) * amp * w * 32767;
      out[(t + i) * 2] = v;
      out[(t + i) * 2 + 1] = v;
    }
    t += len + Math.round((0.03 + 0.27 * rnd()) * SR);
  }
  return out;
}

/** Envelope do volume (canal esquerdo) a cada meio milissegundo (24 amostras), suavizado em 10 ms. */
function envelope(a: Int16Array): Float64Array {
  const n = Math.floor(a.length / 2 / 24);
  const e = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    let s = 0;
    for (let j = 0; j < 24; j++) {
      const v = a[(k * 24 + j) * 2] / 32768;
      s += v * v;
    }
    e[k] = s;
  }
  const out = new Float64Array(n);
  let acc = 0;
  for (let k = 0; k < n; k++) {
    acc += e[k];
    if (k >= 20) acc -= e[k - 20];
    out[k] = Math.sqrt(Math.max(0, acc) / 20);
  }
  return out;
}

/** Atraso (amostras, com sinal; de −9600 a 9600) de `b` em relação a `a`, pelo envelope do volume, em passos de 0,5 ms. */
export function envelopeLag(a: Int16Array, b: Int16Array): number {
  const ea = envelope(a);
  const eb = envelope(b);
  let best = -Infinity;
  let lag = 0;
  for (let d = -400; d <= 400; d++) {
    let s = 0;
    for (let i = 0; i < ea.length; i++) s += ea[i] * (eb[i + d] ?? 0);
    if (s > best) {
      best = s;
      lag = d;
    }
  }
  return lag * 24;
}

/** Atraso da cadeia em amostras: de 0 a 9600 (Voz recomendada), ou de −9600 a 9600 com um efeito de som. */
export function fxLatency(ff: string, chain: string): Promise<number> {
  let p = latencies.get(chain);
  if (!p && chain.includes(SOUND_FX_MARK)) {
    // Com efeito de som: pelo envelope das sílabas de teste (o esquilo do rubberband chega a sair ADIANTADO).
    p = (async () => {
      const src = syllableSignal(4);
      const out = await runFfmpeg(ff, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-f', 's16le', '-ar', '48000', '-ac', '2', '-i', 'pipe:0', '-af', chain, '-f', 's16le', 'pipe:1'], Buffer.from(src.buffer));
      return envelopeLag(src, new Int16Array(out.buffer, out.byteOffset, Math.floor(out.byteLength / 2)));
    })();
    latencies.set(chain, p);
    p.catch(() => latencies.delete(chain));
  }
  if (!p) {
    p = (async () => {
      const src = probeSignal();
      const out = await runFfmpeg(ff, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-f', 's16le', '-ar', '48000', '-ac', '2', '-i', 'pipe:0', '-af', chain, '-f', 's16le', 'pipe:1'], Buffer.from(src.buffer));
      const got = new Int16Array(out.buffer, out.byteOffset, Math.floor(out.byteLength / 2));
      const a0 = SR / 2 + 2000;
      const len = 6000;
      let best = 0;
      let bestLag = 0;
      for (let lag = 0; lag <= 9600; lag++) {
        let s = 0;
        for (let i = a0; i < a0 + len; i += 2) s += src[i * 2] * (got[(i + lag) * 2] ?? 0);
        if (s > best) {
          best = s;
          bestLag = lag;
        }
      }
      return bestLag;
    })();
    latencies.set(chain, p);
    p.catch(() => latencies.delete(chain));
  }
  return p;
}

/**
 * Argumentos que processam o PCM `input` com a cadeia, descontando o atraso (os dois sentidos). A velocidade (os atempo do fim da cadeia)
 * entra depois do desconto: o atraso é medido só na parte da Voz recomendada, e o som esticado começa no mesmo ponto.
 */
export function fxArgs(input: string, chain: string, latency: number): string[] {
  const { base, tempo } = splitTempo(chain);
  // Atrasada: começa `latency` amostras depois (e o fim ganha o mesmo tanto de silêncio); adiantada: silêncio no começo.
  const voice = base ? (latency > 0 ? `apad=pad_len=${latency},${base},atrim=start_sample=${latency}` : latency < 0 ? `${base},adelay=${-latency}S:all=1` : base) : null;
  const af = [voice, tempo].filter(Boolean).join(',');
  return ['-hide_banner', '-nostdin', '-loglevel', 'error', '-f', 's16le', '-ar', '48000', '-ac', '2', '-i', input, '-af', af, '-f', 's16le', '-y'];
}

/**
 * Processa e grava em `out` (o chamador cuida do nome temporário). `onProc` recebe o processo (para cancelar).
 * `span`: só as amostras [start, end) do PCM de entrada (end null: até o fim), passadas pela entrada padrão.
 */
export async function processFx(ff: string, input: string, chain: string, out: string, onProc?: (p: ChildProcess) => void, span?: { start: number; end: number | null }): Promise<void> {
  const { base } = splitTempo(chain);
  const latency = base ? await fxLatency(ff, base) : 0;
  const piece = !!span && (span.start > 0 || span.end !== null);
  await new Promise<void>((resolve, reject) => {
    const p = spawn(ff, [...fxArgs(piece ? 'pipe:0' : input, chain, latency), out], { windowsHide: true, stdio: [piece ? 'pipe' : 'ignore', 'ignore', 'pipe'] });
    onProc?.(p);
    if (piece && p.stdin) {
      const rs = createReadStream(input, { start: span!.start * 4, ...(span!.end !== null ? { end: Math.max(span!.start * 4, span!.end * 4 - 1) } : {}) });
      rs.on('error', (e) => {
        p.kill();
        reject(e);
      });
      p.stdin.on('error', () => undefined);
      rs.pipe(p.stdin);
    }
    let err = '';
    p.stderr?.on('data', (d) => (err = (err + d).slice(-4000)));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.trim().split('\n').pop() || `ffmpeg saiu com código ${code}`))));
  });
}

/**
 * Um pedacinho de som (PCM 48 kHz estéreo) pela cadeia, com o mesmo desconto de atraso do arquivo inteiro: o "Ouvir"
 * dos efeitos de som, que toca na hora sem esperar o arquivo todo ficar pronto.
 */
export async function processFxBuffer(ff: string, pcm: Buffer, chain: string): Promise<Buffer> {
  const { base } = splitTempo(chain);
  const latency = base ? await fxLatency(ff, base) : 0;
  return runFfmpeg(ff, [...fxArgs('pipe:0', chain, latency), 'pipe:1'], pcm);
}
