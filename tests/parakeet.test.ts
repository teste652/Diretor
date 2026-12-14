// Motor de voz (Parakeet no whisper.cpp): o WAV, os argumentos, a leitura das peças com tempo e o programa
// de verdade trocado por um de mentira em Node (que escreve como o parakeet-cli escreve).
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ParakeetEngine, parakeetArgs, parseTokens, phrasesFromTokens, textOfOutput, voiceThreads, wavFromPcm } from '../src/main/parakeet';

// O que o parakeet-cli -ps escreveu de verdade no CI do Windows (fim de uma frase do FLEURS), mais o começo.
const PS = `
Successfully loaded Parakeet model
Processing file: tmp/voz-1.wav
  [ 0] id=  262 frame=  4 dur_idx= 3 dur_val= 3 p=1.0000 plog=0.0000 t0=  32 t1=  56 word_start=true "▁O"
  [ 1] id= 1095 frame=  8 dur_idx= 2 dur_val= 2 p=1.0000 plog=0.0000 t0=  64 t1=  80 word_start=true "▁gab"
  [ 2] id=  493 frame= 10 dur_idx= 2 dur_val= 2 p=1.0000 plog=0.0000 t0=  80 t1=  96 word_start=false "in"
  [ 3] id=  781 frame= 25 dur_idx= 2 dur_val= 2 p=1.0000 plog=0.0000 t0= 200 t1= 216 word_start=false "ete"
  [12] id=  443 frame= 49 dur_idx= 3 dur_val= 3 p=1.0000 plog=0.0000 t0= 392 t1= 416 word_start=true "▁que"
  [13] id= 7863 frame= 52 dur_idx= 1 dur_val= 1 p=1.0000 plog=0.0000 t0= 416 t1= 424 word_start=true "▁"
  [14] id=  235 frame= 53 dur_idx= 2 dur_val= 2 p=1.0000 plog=0.0000 t0= 424 t1= 440 word_start=false "1"
  [15] id=  243 frame= 57 dur_idx= 4 dur_val= 4 p=1.0000 plog=-0.0000 t0= 456 t1= 488 word_start=false "9"
  [16] id= 7877 frame= 60 dur_idx= 3 dur_val= 3 p=1.0000 plog=0.0000 t0= 488 t1= 488 word_start=false ","
  [17] id= 1600 frame= 61 dur_idx= 3 dur_val= 3 p=1.0000 plog=-0.0000 t0= 488 t1= 512 word_start=true "▁Grã"
  [18] id= 7918 frame= 55 dur_idx= 1 dur_val= 1 p=1.0000 plog=-0.0000 t0= 512 t1= 512 word_start=false "-"
  [19] id= 7963 frame= 56 dur_idx= 2 dur_val= 2 p=1.0000 plog=-0.0000 t0= 512 t1= 540 word_start=false "Bretanha"
  [27] id= 7883 frame= 97 dur_idx= 4 dur_val= 4 p=0.9999 plog=-0.0001 t0= 776 t1= 776 word_start=false "."
  [28] id=  658 frame=120 dur_idx= 3 dur_val= 3 p=1.0000 plog=0.0000 t0= 960 t1= 990 word_start=true "▁Logo"
  [29] id=  659 frame=124 dur_idx= 3 dur_val= 3 p=1.0000 plog=0.0000 t0= 990 t1=1010 word_start=true "▁após"
parakeet_print_timings:     load time =   420.08 ms
`;

describe('Parakeet: formatos', () => {
  it('WAV 16 kHz mono 16 bits, com o som limitado a ±1', () => {
    const wav = wavFromPcm(new Float32Array([0, 0.5, -1, 2]));
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.readUInt32LE(24)).toBe(16000);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect([0, 1, 2, 3].map((i) => wav.readInt16LE(44 + i * 2))).toEqual([0, 16384, -32768, 32767]);
  });

  it('argumentos: modelo e áudio por nomes simples (C:\\Users\\João quebraria), tempos só quando pedidos', () => {
    expect(parakeetArgs('modelo.bin', 'tmp/voz-1.wav', 6, false)).toEqual(['-m', 'modelo.bin', '-t', '6', '-f', 'tmp/voz-1.wav']);
    expect(parakeetArgs('modelo.bin', 'tmp/voz-1.wav', 6, true)).toContain('-ps');
    expect(textOfOutput('  Olá,\r\n tudo bem?\n')).toBe('Olá, tudo bem?');
  });

  it('threads: os núcleos de verdade, entre 4 e 8 nas máquinas maiores', () => {
    expect([2, 4, 8, 12, 32].map((n) => voiceThreads(n))).toEqual([2, 4, 4, 6, 8]);
  });

  it('peças com tempo → palavras (número, hífen e pontuação juntos) → frases que acabam no ponto ou na pausa', () => {
    const tokens = parseTokens(PS);
    expect(tokens).toHaveLength(15);
    expect(tokens[0]).toEqual({ t0: 0.32, t1: 0.56, wordStart: true, text: '▁O' });
    const phrases = phrasesFromTokens(tokens);
    // (As peças 4 a 11 foram tiradas do exemplo: o buraco de 2,16 s a 3,92 s vira pausa e separa a frase.)
    expect(phrases).toEqual([
      { start: 0.32, end: 2.16, text: 'O gabinete' },
      { start: 3.92, end: 7.76, text: 'que 19, Grã-Bretanha.' },
      { start: 9.6, end: 10.1, text: 'Logo após' },
    ]);
  });

  it('pausa de meio segundo e frase longa (10 s) também separam, sempre entre palavras', () => {
    const w = (t0: number, t1: number, text: string) => ({ t0, t1, wordStart: true, text: `▁${text}` });
    expect(phrasesFromTokens([w(0, 0.3, 'um'), w(0.4, 0.6, 'dois'), w(1.2, 1.4, 'três')]).map((p) => p.text)).toEqual(['um dois', 'três']);
    const long = Array.from({ length: 30 }, (_, i) => w(i * 0.4, i * 0.4 + 0.3, `p${i}`));
    const split = phrasesFromTokens(long);
    expect(split.length).toBe(2);
    expect(split.every((p) => (p.end ?? 0) - (p.start ?? 0) <= 10)).toBe(true);
    expect(split.map((p) => p.text).join(' ')).toBe(long.map((t) => t.text.slice(1)).join(' '));
  });
});

// Um parakeet-cli de mentira: confere o modelo e o áudio (relativos à pasta de trabalho), escreve o texto
// na saída padrão e, com -ps, as peças na saída de erro. FAKE_FAIL=1: sai com erro.
const FAKE = `
const fs = require('node:fs');
const a = process.argv.slice(2);
const model = a[a.indexOf('-m') + 1];
const wav = a[a.indexOf('-f') + 1];
if (!fs.existsSync(model) || !fs.existsSync(wav)) { console.error('error: failed to open ' + model + ' / ' + wav); process.exit(3); }
if (process.env.FAKE_FAIL === '1') { console.error('error: out of memory'); process.exit(1); }
const samples = (fs.statSync(wav).size - 44) / 2;
process.stdout.write(Buffer.from('Ação com ' + samples + ' amostras.\\n', 'utf8'));
if (a.includes('-ps')) {
  process.stderr.write(Buffer.from('  [ 0] id= 1 frame= 1 dur_idx= 1 dur_val= 1 p=1.0 plog=0.0 t0=  10 t1=  40 word_start=true "▁Ação"\\n', 'utf8'));
  process.stderr.write('  [ 1] id= 2 frame= 2 dur_idx= 1 dur_val= 1 p=1.0 plog=0.0 t0=  40 t1=  60 word_start=false "."\\n');
}
`;

function engine(extra: Partial<ConstructorParameters<typeof ParakeetEngine>[0]> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'diretor-parakeet-'));
  writeFileSync(join(dir, 'fake.cjs'), FAKE);
  writeFileSync(join(dir, 'modelo.bin'), 'x');
  return { dir, e: new ParakeetEngine({ binDir: dir, modelDir: dir, modelFile: 'modelo.bin', exe: process.execPath, exeArgs: [join(dir, 'fake.cjs')], threads: 2, ...extra }) };
}

describe('Parakeet: o programa', () => {
  it('transcreve (texto em UTF-8), dá frases com tempo e apaga o áudio temporário; pedidos juntos esperam a vez', async () => {
    const { dir, e } = engine();
    expect(e.installed()).toBe(true);
    const [a, b, c] = await Promise.all([e.transcribe(new Float32Array(1600)), e.transcribe(new Float32Array(800)), e.segments(new Float32Array(400))]);
    expect(a).toBe('Ação com 1600 amostras.');
    expect(b).toBe('Ação com 800 amostras.');
    expect(c).toEqual([{ start: 0.1, end: 0.6, text: 'Ação.' }]);
    expect(readdirSync(join(dir, 'tmp'))).toEqual([]);
  });

  it('sem o modelo ou sem o programa, o erro diz o que falta', async () => {
    await expect(engine({ modelFile: 'nao-existe.bin' }).e.transcribe(new Float32Array(10))).rejects.toThrow(/modelo de voz ainda não foi baixado/);
    const sem = engine({ exe: join(tmpdir(), 'nao-existe-parakeet-cli') }).e;
    expect(sem.installed()).toBe(false);
    await expect(sem.start()).rejects.toThrow(/não veio com este Diretor/);
  });

  it('o programa sai com erro: a mensagem traz a linha do erro e o próximo pedido funciona', async () => {
    const { dir, e } = engine();
    process.env.FAKE_FAIL = '1';
    try {
      await expect(e.transcribe(new Float32Array(10))).rejects.toThrow(/parou com erro \(1\): error: out of memory/);
    } finally {
      delete process.env.FAKE_FAIL;
    }
    expect(await e.transcribe(new Float32Array(10))).toBe('Ação com 10 amostras.');
    expect(existsSync(join(dir, 'tmp')) && readdirSync(join(dir, 'tmp'))).toEqual([]);
  });

  it('parar (fechar o Diretor) interrompe a transcrição em andamento', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'diretor-parakeet-lento-'));
    writeFileSync(join(dir, 'lento.cjs'), 'setTimeout(() => {}, 30000);');
    writeFileSync(join(dir, 'modelo.bin'), 'x');
    const e = new ParakeetEngine({ binDir: dir, modelDir: dir, modelFile: 'modelo.bin', exe: process.execPath, exeArgs: [join(dir, 'lento.cjs')] });
    const p = e.transcribe(new Float32Array(10));
    await new Promise((r) => setTimeout(r, 300));
    e.stop();
    await expect(p).rejects.toThrow(/interrompida/);
  });
});
