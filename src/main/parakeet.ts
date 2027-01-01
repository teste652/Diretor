// Voz dentro do Diretor: o Parakeet TDT 0.6B v3 (NVIDIA, licença CC-BY-4.0) rodando no whisper.cpp
// (parakeet-cli.exe, MIT), nativo, com todos os núcleos do processador. Medido no Windows com 24 frases
// em português: 4 vezes mais rápido que o Whisper small de antes (que rodava no navegador, com um núcleo
// só), com acerto igual ou melhor, e sem os 30 s de enchimento do Whisper: uma frase curta sai rápido.
// Cada transcrição abre o programa, que carrega o modelo (~0,4 s com ele na memória do sistema) e sai.
// O áudio vai num arquivo temporário ao lado do modelo e é apagado em seguida; nada sai do computador.

import { type ChildProcess, spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { type SpeechPhrase, type SpeechWord, shortPhrases, timeWords } from '../core/speechTimes';

/** Uma frase com os tempos (segundos desde o começo do áudio). */
export interface SpeechSegment {
  start: number | null;
  end: number | null;
  text: string;
}

export const SPEECH_RATE = 16000;

/** Float32 mono 16 kHz → WAV PCM 16 bits. */
export function wavFromPcm(pcm: Float32Array, rate = SPEECH_RATE): Buffer {
  const data = pcm.length * 2;
  const b = Buffer.alloc(44 + data);
  b.write('RIFF', 0, 'ascii');
  b.writeUInt32LE(36 + data, 4);
  b.write('WAVE', 8, 'ascii');
  b.write('fmt ', 12, 'ascii');
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); // PCM
  b.writeUInt16LE(1, 22); // mono
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36, 'ascii');
  b.writeUInt32LE(data, 40);
  for (let i = 0; i < pcm.length; i++) {
    const s = Math.max(-1, Math.min(1, pcm[i] || 0));
    b.writeInt16LE(Math.round(s < 0 ? s * 32768 : s * 32767), 44 + i * 2);
  }
  return b;
}

/**
 * Quantas threads: os núcleos de verdade (os "virtuais" do hyperthreading quase não ajudam), no máximo 8
 * (acima disso a memória vira o gargalo). Sem saber os físicos, metade dos lógicos nas máquinas maiores.
 */
export function voiceThreads(logical = cpus().length): number {
  if (logical <= 4) return Math.max(1, logical);
  return Math.min(8, Math.max(4, Math.round(logical / 2)));
}

/**
 * Os argumentos do parakeet-cli. Modelo e áudio vão por nomes simples, relativos à pasta do modelo (o cwd):
 * o programa lê caminhos pela página de código antiga do Windows, e C:\Users\João\... quebraria.
 */
export function parakeetArgs(modelFile: string, wavRel: string, threads: number, withTimes: boolean): string[] {
  return ['-m', modelFile, '-t', String(threads), ...(withTimes ? ['-ps'] : []), '-f', wavRel];
}

/** A transcrição na saída padrão: uma linha por arquivo, sem espaços sobrando. */
export function textOfOutput(stdout: string): string {
  return stdout.replace(/\s+/g, ' ').trim();
}

export interface SpeechToken {
  /** Segundos desde o começo do áudio. */
  t0: number;
  t1: number;
  wordStart: boolean;
  text: string;
}

/**
 * As peças de palavra que o -ps escreve na saída de erro, com os tempos em centésimos de segundo:
 *   [ 5] id=  458 frame= 27 dur_idx= 3 dur_val= 3 p=1.0000 plog=-0.0000 t0= 216 t1= 240 word_start=true "▁do"
 */
export function parseTokens(stderr: string): SpeechToken[] {
  const out: SpeechToken[] = [];
  const re = /^\s*\[\s*\d+\]\s+id=.*?\bt0=\s*(\d+)\s+t1=\s*(\d+)\s+word_start=(true|false)\s+"(.*)"\s*$/;
  for (const line of stderr.split(/\r?\n/)) {
    const m = re.exec(line);
    if (m) out.push({ t0: Number(m[1]) / 100, t1: Number(m[2]) / 100, wordStart: m[3] === 'true', text: m[4] });
  }
  return out;
}

const SENTENCE_END = /[.!?…]$/;
/** Pausa (s) entre palavras que separa duas frases. */
const PAUSE_S = 0.5;
/**
 * Uma frase não passa disso (s), para fala corrida sem pausa. O Legendar pela fala divide cada frase em legendas
 * curtas, de preferência na vírgula; um teto baixo (6 s) cortava a frase no meio e deixava uma palavra sozinha.
 */
const MAX_PHRASE_S = 10;

/** Peças → palavras com tempo: uma palavra começa no "▁"; pontuação gruda na palavra de antes. */
export function wordsFromTokens(tokens: SpeechToken[]): SpeechWord[] {
  const words: SpeechWord[] = [];
  for (const t of tokens) {
    const piece = t.text.replace(/▁/g, ' ');
    const isNew = t.wordStart || t.text.startsWith('▁') || !words.length;
    const glue = /^[.,!?;:…)%"'»]+$/.test(piece.trim());
    if (isNew && !glue) words.push({ start: t.t0, end: t.t1, text: piece.trim() });
    else {
      const w = words.at(-1)!;
      w.text += piece.trim() ? piece.replace(/^\s+/, glue ? '' : ' ').trimEnd() : '';
      w.end = Math.max(w.end, t.t1);
    }
  }
  return words;
}

/**
 * Peças → frases com tempo (Legendar pela fala e o ditado). A frase acaba no ponto final, numa pausa de meio
 * segundo ou aos 10 s (na palavra, nunca no meio dela).
 */
export function phrasesFromTokens(tokens: SpeechToken[]): SpeechSegment[] {
  const phrases: SpeechSegment[] = [];
  let cur: SpeechWord[] = [];
  const flush = () => {
    const text = cur.map((w) => w.text).filter(Boolean).join(' ').trim();
    if (text) phrases.push({ start: cur[0].start, end: Math.max(cur.at(-1)!.end, cur[0].start + 0.1), text });
    cur = [];
  };
  for (const w of wordsFromTokens(tokens)) {
    const prev = cur.at(-1);
    if (prev && (w.start - prev.end >= PAUSE_S || w.end - cur[0].start > MAX_PHRASE_S)) flush();
    cur.push(w);
    if (SENTENCE_END.test(w.text)) flush();
  }
  flush();
  return phrases;
}

export interface ParakeetOptions {
  /** Pasta com parakeet-cli(.exe) e as DLLs. */
  binDir: string;
  /** Pasta do modelo (vira a pasta de trabalho) e o nome do arquivo dentro dela. */
  modelDir: string;
  modelFile: string;
  threads?: number;
  /** Testes: outro programa no lugar do parakeet-cli (ex.: node + um script de mentira). */
  exe?: string;
  exeArgs?: string[];
}

export const parakeetExe = (binDir: string) => join(binDir, process.platform === 'win32' ? 'parakeet-cli.exe' : 'parakeet-cli');

/** O motor: uma transcrição por vez; cancelar (ou fechar o Diretor) mata a que estiver rodando. */
export class ParakeetEngine {
  private line: Promise<unknown> = Promise.resolve();
  private running = new Set<ChildProcess>();
  private seq = 0;
  private warmed = false;

  constructor(private readonly opts: ParakeetOptions) {}

  private exe(): string {
    return this.opts.exe ?? parakeetExe(this.opts.binDir);
  }

  /** O motor veio com o app? */
  installed(): boolean {
    return existsSync(this.exe());
  }

  /**
   * Confere o motor e o modelo e, na primeira vez, lê o modelo uma vez em segundo plano: ele fica na memória
   * do sistema e a primeira frase não espera o disco.
   */
  async start(): Promise<void> {
    if (!this.installed()) throw new Error('O motor de voz não veio com este Diretor. Reinstale o Diretor pelo link de sempre.');
    const model = join(this.opts.modelDir, this.opts.modelFile);
    if (!existsSync(model)) throw new Error('O modelo de voz ainda não foi baixado.');
    if (!this.warmed) {
      this.warmed = true;
      createReadStream(model, { highWaterMark: 4 * 1024 * 1024 })
        .on('error', () => undefined)
        .resume();
    }
  }

  stop(): void {
    for (const p of this.running) p.kill();
    this.running.clear();
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.line.then(fn, fn);
    this.line = next.catch(() => undefined);
    return next;
  }

  private run(pcm: Float32Array, withTimes: boolean): Promise<{ stdout: string; stderr: string }> {
    return this.serial(async () => {
      await this.start();
      const tmpDir = join(this.opts.modelDir, 'tmp');
      mkdirSync(tmpDir, { recursive: true });
      const name = `voz-${process.pid}-${++this.seq}.wav`;
      const wav = join(tmpDir, name);
      writeFileSync(wav, wavFromPcm(pcm));
      try {
        return await new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
          const args = [...(this.opts.exeArgs ?? []), ...parakeetArgs(this.opts.modelFile, `tmp/${name}`, this.opts.threads ?? voiceThreads(), withTimes)];
          const p = spawn(this.exe(), args, { cwd: this.opts.modelDir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
          this.running.add(p);
          const out: Buffer[] = [];
          const err: Buffer[] = [];
          p.stdout!.on('data', (d: Buffer) => out.push(d));
          p.stderr!.on('data', (d: Buffer) => err.push(d));
          // Até 2 min de ditado num processador lento: generoso, mas nunca preso para sempre.
          const timer = setTimeout(() => p.kill(), Math.max(60_000, (pcm.length / SPEECH_RATE) * 5000));
          p.on('error', (e) => {
            clearTimeout(timer);
            this.running.delete(p);
            reject(new Error(`O motor de voz não abriu: ${e.message}`));
          });
          p.on('close', (code, signal) => {
            clearTimeout(timer);
            this.running.delete(p);
            const stdout = Buffer.concat(out).toString('utf8');
            const stderr = Buffer.concat(err).toString('utf8');
            if (code === 0) return resolve({ stdout, stderr });
            const why = stderr
              .split(/\r?\n/)
              .filter((l) => /error|fail|erro/i.test(l))
              .pop();
            reject(new Error(signal ? 'A transcrição foi interrompida.' : `O motor de voz parou com erro (${code})${why ? `: ${why.trim().slice(0, 200)}` : ''}.`));
          });
        });
      } finally {
        rmSync(wav, { force: true });
      }
    });
  }

  async transcribe(pcm: Float32Array): Promise<string> {
    return textOfOutput((await this.run(pcm, false)).stdout);
  }

  /** Frases com tempo (Legendar pela fala). Sem as peças na saída (versão diferente do programa), o texto inteiro vira uma frase. */
  async segments(pcm: Float32Array): Promise<SpeechSegment[]> {
    const { stdout, stderr } = await this.run(pcm, true);
    const phrases = phrasesFromTokens(parseTokens(stderr));
    if (phrases.length) return phrases;
    const text = textOfOutput(stdout);
    return text ? [{ start: 0, end: null, text }] : [];
  }

  /**
   * Trechos curtos com o tempo de cada palavra, acertado pelo som (o filtro de vídeos curtos e a fala lida pela IA).
   * Sem as peças na saída, o texto inteiro vira um trecho sem palavras.
   */
  async phrases(pcm: Float32Array): Promise<SpeechPhrase[]> {
    const { stdout, stderr } = await this.run(pcm, true);
    const phrases = shortPhrases(timeWords(wordsFromTokens(parseTokens(stderr)), pcm, SPEECH_RATE));
    if (phrases.length) return phrases;
    const text = textOfOutput(stdout);
    return text ? [{ start: 0, end: null, text, words: [] }] : [];
  }
}
