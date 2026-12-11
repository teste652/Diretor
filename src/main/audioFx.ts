// Voz recomendada no disco: passa o som decodificado de um vídeo pela cadeia do
// ffmpeg e grava o resultado ao lado (mesmo formato, mesmas amostras no mesmo
// lugar). Alguns filtros atrasam o som (o tirar ruído atrasa uns 25 ms, e o atraso
// muda entre versões do ffmpeg); o atraso de cada cadeia é medido uma vez com um
// som de teste e descontado, para a fala continuar em cima da boca.

import { type ChildProcess, spawn } from 'node:child_process';
import { splitTempo } from '../core/speed';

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

/** Atraso da cadeia em amostras (0 a 9600), medido pela correlação com o som de teste. */
export function fxLatency(ff: string, chain: string): Promise<number> {
  let p = latencies.get(chain);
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
 * Argumentos que processam o PCM `input` com a cadeia, descontando o atraso. A velocidade (os atempo do fim da cadeia)
 * entra depois do desconto: o atraso é medido só na parte da Voz recomendada, e o som esticado começa no mesmo ponto.
 */
export function fxArgs(input: string, chain: string, latency: number): string[] {
  const { base, tempo } = splitTempo(chain);
  const voice = base ? (latency > 0 ? `apad=pad_len=${latency},${base},atrim=start_sample=${latency}` : base) : null;
  const af = [voice, tempo].filter(Boolean).join(',');
  return ['-hide_banner', '-nostdin', '-loglevel', 'error', '-f', 's16le', '-ar', '48000', '-ac', '2', '-i', input, '-af', af, '-f', 's16le', '-y'];
}

/** Processa e grava em `out` (o chamador cuida do nome temporário). `onProc` recebe o processo (para cancelar). */
export async function processFx(ff: string, input: string, chain: string, out: string, onProc?: (p: ChildProcess) => void): Promise<void> {
  const { base } = splitTempo(chain);
  const latency = base ? await fxLatency(ff, base) : 0;
  await new Promise<void>((resolve, reject) => {
    const p = spawn(ff, [...fxArgs(input, chain, latency), out], { windowsHide: true });
    onProc?.(p);
    let err = '';
    p.stderr?.on('data', (d) => (err = (err + d).slice(-4000)));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.trim().split('\n').pop() || `ffmpeg saiu com código ${code}`))));
  });
}
