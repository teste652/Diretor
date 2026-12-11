import { describe, expect, it } from 'vitest';
import {
  FRAME,
  STT_RATE,
  audioBlocks,
  autoCaptionOps,
  captionRange,
  captionsIn,
  cleanSpeechText,
  cuesFromPhrases,
  dropRepeats,
  frameLevels,
  isJunkText,
  silentBetween,
  soundThreshold,
  speechSpans,
  speechWindows,
  splitPhrase,
  windowPhrases,
} from '../src/core/autoCaptions';
import { type CaptionClip, type Project, type VideoClip, createProject } from '../src/core/model';
import { applyOps } from '../src/core/operations';
import { base, run, videos } from './fixtures';

/** Áudio de teste a 16 kHz: [início, fim, volume] em segundos; o resto é um chiado bem baixo. */
function audio(total: number, parts: [number, number, number][]): Float32Array {
  const a = new Float32Array(Math.round(total * STT_RATE));
  let seed = 1;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.002;
  for (let i = 0; i < a.length; i++) a[i] = noise();
  for (const [s, e, v] of parts) for (let i = Math.round(s * STT_RATE); i < Math.round(e * STT_RATE); i++) a[i] = Math.sin(i / 7) * v;
  return a;
}

describe('de onde vem a fala', () => {
  it('usa o som dos vídeos que tocam no trecho, com o pedaço certo do arquivo', () => {
    const p = videos([
      ['a', 0, 4, 2],
      ['b', 4, 3, 10, 'm2'],
    ]);
    const { spans, fromMusic } = speechSpans(p, 1, 6);
    expect(fromMusic).toBe(false);
    expect(spans).toEqual([
      { path: '/v/a.mp4', start: 1, in: 3, duration: 3 },
      { path: '/v/b.mp4', start: 4, in: 10, duration: 2 },
    ]);
  });

  it('pula vídeo mudo e, sem vídeo com som, usa a faixa Música', () => {
    let p = videos([['a', 0, 4, 0]]);
    p = run(p, [
      { op: 'updateClip', clipId: 'a', set: { muted: true } },
      { op: 'addClip', clip: { kind: 'audio', id: 'm', mediaId: 'm2', start: 0, duration: 5 } },
    ]);
    const { spans, fromMusic } = speechSpans(p, 0, 5);
    expect(fromMusic).toBe(true);
    expect(spans).toEqual([{ path: '/v/b.mp4', start: 0, in: 0, duration: 5 }]);
  });

  it('pedaços perto no mesmo arquivo viram uma leitura só do ffmpeg', () => {
    const spans = [
      { path: 'a', start: 0, in: 0, duration: 2 },
      { path: 'b', start: 2, in: 5, duration: 1 },
      { path: 'a', start: 3, in: 2.5, duration: 2 },
      { path: 'a', start: 5, in: 60, duration: 1 },
    ];
    expect(audioBlocks(spans).map((b) => [b.path, b.from, b.duration, b.spans.length])).toEqual([
      ['a', 0, 4.5, 2],
      ['a', 60, 1, 1],
      ['b', 5, 1, 1],
    ]);
  });

  it('clipe com velocidade: o pedaço do arquivo segue a velocidade e vira uma leitura só, já esticada', () => {
    // a: 0 a 4 s na tela, a 2× a partir de 2 s do arquivo (gasta 8 s do arquivo); b: 4 a 7 s, normal.
    const p = videos([
      ['a', 0, 4, 2],
      ['b', 4, 3, 10, 'm2'],
    ]);
    (p.clips.find((c) => c.id === 'a') as VideoClip).speed = 2;
    const { spans } = speechSpans(p, 1, 6);
    expect(spans).toEqual([
      { path: '/v/a.mp4', start: 1, in: 4, duration: 3, speed: 2 },
      { path: '/v/b.mp4', start: 4, in: 10, duration: 2 },
    ]);
    // O pedaço a 2× não se junta a outro do mesmo arquivo: o ffmpeg lê 6 s do arquivo e entrega 3 s esticados.
    const blocks = audioBlocks([...spans, { path: '/v/a.mp4', start: 6, in: 11, duration: 1 }]);
    expect(blocks.map((b) => [b.path, b.from, b.duration, b.spans.length, b.speed])).toEqual([
      ['/v/a.mp4', 4, 6, 1, 2],
      ['/v/a.mp4', 11, 1, 1, undefined],
      ['/v/b.mp4', 10, 2, 1, undefined],
    ]);
  });

  it('sem nada com som: nenhum pedaço', () => {
    expect(speechSpans(createProject(), 0, 10)).toEqual({ spans: [], fromMusic: false });
  });

  it('o trecho é o marcado ou o projeto inteiro', () => {
    const p = videos([['a', 0, 4, 0]]);
    expect(captionRange(p, null)).toEqual([0, 4]);
    expect(captionRange(p, [1.2, 2.5])).toEqual([1.2, 2.5]);
  });
});

describe('janelas para o Whisper', () => {
  it('pula o silêncio e fecha a janela numa pausa longa', () => {
    const a = audio(20, [
      [1, 4, 0.2],
      [4.6, 6, 0.2],
      [12, 15, 0.2],
    ]);
    const lv = frameLevels(a);
    expect(lv.length).toBe(Math.ceil(a.length / FRAME));
    const w = speechWindows(lv);
    expect(w).toHaveLength(2);
    // A pausa curta (0,6 s) fica dentro da primeira janela; a longa (6 s) separa as duas.
    expect(w[0][0]).toBeCloseTo(0.75, 1);
    expect(w[0][1]).toBeCloseTo(6.25, 1);
    expect(w[1][0]).toBeCloseTo(11.75, 1);
    expect(w[1][1]).toBeCloseTo(15.25, 1);
  });

  it('fala sem pausa longa: corta antes de 28 s, no ponto mais quieto', () => {
    // Fala em blocos de 3 s com respiros de 0,5 s; um respiro mais fundo (mais quieto) aos 21 s.
    const parts: [number, number, number][] = [];
    for (let t = 0; t < 60; t += 3.5) parts.push([t, t + 3, 0.2]);
    const a = audio(60, parts);
    for (let i = Math.round(21 * STT_RATE); i < Math.round(21.5 * STT_RATE); i++) a[i] = 0;
    const w = speechWindows(frameLevels(a));
    expect(w.length).toBeGreaterThanOrEqual(3);
    for (const [s, e] of w) expect(e - s).toBeLessThanOrEqual(28.01);
    expect(w[0][1]).toBeGreaterThan(21);
    expect(w[0][1]).toBeLessThan(21.5);
    // As janelas encostam: nenhuma fala fica de fora.
    for (let i = 1; i < w.length; i++) expect(w[i][0]).toBeCloseTo(w[i - 1][1], 1);
    expect(w.at(-1)![1]).toBeGreaterThan(59);
  });

  it('tom constante (como o vídeo de teste) conta como som', () => {
    const w = speechWindows(frameLevels(audio(4, [[0, 4, 0.12]])));
    expect(w).toEqual([[0, 4]]);
  });

  it('tudo mudo ou só um estalo: nenhuma janela', () => {
    expect(speechWindows(frameLevels(new Float32Array(STT_RATE * 5)))).toEqual([]);
    expect(speechWindows(frameLevels(audio(5, [[2, 2.1, 0.5]])))).toEqual([]);
  });

  it('reconhece trecho mudo (onde o Whisper inventa frases)', () => {
    const lv = frameLevels(audio(10, [[2, 4, 0.2]]));
    const thr = soundThreshold(lv);
    expect(silentBetween(lv, thr, 5, 9)).toBe(true);
    expect(silentBetween(lv, thr, 3, 5)).toBe(false);
  });
});

describe('limpeza do texto', () => {
  it('tira notas, marcações e espaços', () => {
    expect(cleanSpeechText(' ♪ Olá , pessoal [Música] (risos) tudo bem ? ')).toBe('Olá, pessoal tudo bem?');
  });

  it('descarta créditos inventados e texto sem letras', () => {
    expect(isJunkText('Legendas pela comunidade Amara.org')).toBe(true);
    expect(isJunkText('...')).toBe(true);
    expect(isJunkText('Obrigado por assistir!')).toBe(false);
  });

  it('frases de uma janela vão para a linha do tempo; a última sem fim ganha um fim estimado', () => {
    const ph = windowPhrases(
      [
        { start: 0.5, end: 2, text: ' Oi, gente.' },
        { start: 2.2, end: 2.8, text: ' ♪♪ ' },
        { start: 3, end: null, text: ' Hoje eu vou mostrar' },
      ],
      10,
      6,
    );
    expect(ph).toEqual([
      { start: 10.5, end: 12, text: 'Oi, gente.' },
      { start: 13, end: 14.357, text: 'Hoje eu vou mostrar' },
    ]);
  });

  it('nada passa do fim da janela', () => {
    const [p] = windowPhrases([{ start: 4, end: 9, text: 'fim' }], 0, 5);
    expect(p.end).toBe(5);
  });

  it('repetição em laço vira uma frase só', () => {
    const out = dropRepeats([
      { start: 0, end: 1, text: 'Valeu!' },
      { start: 1.2, end: 2, text: 'valeu!' },
      { start: 5, end: 6, text: 'Valeu!' },
    ]);
    expect(out).toEqual([
      { start: 0, end: 2, text: 'Valeu!' },
      { start: 5, end: 6, text: 'Valeu!' },
    ]);
  });
});

describe('divisão em legendas', () => {
  it('frase curta: uma legenda com o tempo da frase', () => {
    expect(splitPhrase({ start: 1, end: 2.5, text: 'Bom dia!' })).toEqual([{ start: 1, end: 2.5, text: 'Bom dia!' }]);
  });

  it('frase longa: partes de tamanho parecido, quebrando depois da pontuação, cobrindo o tempo todo', () => {
    const p = { start: 0, end: 6, text: 'Hoje eu vou te mostrar, passo a passo, como fazer um pão caseiro bem fofinho.' };
    const parts = splitPhrase(p);
    expect(parts.length).toBeGreaterThanOrEqual(2);
    for (const c of parts) expect(c.text.length).toBeLessThanOrEqual(38);
    expect(parts[0].text).toBe('Hoje eu vou te mostrar,');
    expect(parts.map((c) => c.text).join(' ')).toBe(p.text);
    expect(parts[0].start).toBe(0);
    expect(parts.at(-1)!.end).toBe(6);
    for (let i = 1; i < parts.length; i++) expect(parts[i].start).toBeCloseTo(parts[i - 1].end, 6);
  });

  it('fala lenta: nenhuma legenda passa de 3,5 s', () => {
    const parts = splitPhrase({ start: 0, end: 12, text: 'então assim é isso aí mesmo né gente' });
    expect(parts.length).toBeGreaterThanOrEqual(4);
    for (const c of parts) expect(c.end - c.start).toBeLessThanOrEqual(3.5 + 1e-9);
  });

  it('palavrinha sozinha no fim junta com a de antes', () => {
    const parts = splitPhrase({ start: 0, end: 4, text: 'Esse é o melhor jeito de começar o seu dia, viu' });
    expect(parts.at(-1)!.text.split(' ').length).toBeGreaterThan(1);
  });

  it('legendas finais: no quadro, sem sobrepor, presas à seguinte em pausa curta e dentro do trecho', () => {
    const cues = cuesFromPhrases(
      [
        { start: 0.51, end: 1.2, text: 'Oi!' },
        { start: 1.4, end: 1.5, text: 'Tudo bem?' },
        { start: 5, end: 12, text: 'Fim.' },
      ],
      30,
      0,
      8,
    );
    expect(cues).toEqual([
      { start: 0.5, end: 1.4, text: 'Oi!' },
      { start: 1.4, end: 2.1, text: 'Tudo bem?' },
      { start: 5, end: 8, text: 'Fim.' },
    ]);
  });
});

describe('operações', () => {
  const cues = [
    { start: 0, end: 1.5, text: 'Primeira legenda' },
    { start: 1.5, end: 3, text: 'Segunda legenda' },
  ];

  it('troca as legendas do trecho pelas da fala, com o modelo, o estilo e a altura da que existia', () => {
    let p: Project = run(base(), [
      { op: 'styleCaptions', clipIds: ['c1'], preset: 'karaoke' },
      { op: 'setProperty', clipId: 'c1', prop: 'y', value: -300 },
    ]);
    let n = 0;
    const ops = autoCaptionOps(p, cues, 0, 9, () => `auto${++n}`);
    p = applyOps(p, ops).project;
    const caps = p.clips.filter((c): c is CaptionClip => c.kind === 'caption').sort((a, b) => a.start - b.start);
    expect(caps.map((c) => [c.id, c.start, c.duration, c.text, c.preset, c.props.y?.value])).toEqual([
      ['auto1', 0, 1.5, 'Primeira legenda', 'karaoke', -300],
      ['auto2', 1.5, 1.5, 'Segunda legenda', 'karaoke', -300],
    ]);
  });

  it('só as legendas do trecho marcado saem', () => {
    const p = run(base(), [{ op: 'addClip', clip: { kind: 'caption', id: 'c2', text: 'depois', start: 6, duration: 1 } }]);
    expect(captionsIn(p, 5, 9).map((c) => c.id)).toEqual(['c2']);
    let n = 0;
    const next = applyOps(p, autoCaptionOps(p, [{ start: 5, end: 7, text: 'nova' }], 5, 9, () => `auto${++n}`)).project;
    expect(next.clips.filter((c) => c.kind === 'caption').map((c) => c.id).sort()).toEqual(['auto1', 'c1']);
  });

  it('projeto sem legendas: modelo padrão', () => {
    const p = videos([['a', 0, 4, 0]]);
    const next = applyOps(p, autoCaptionOps(p, cues, 0, 4, () => 'x' + Math.random())).project;
    const caps = next.clips.filter((c): c is CaptionClip => c.kind === 'caption');
    expect(caps).toHaveLength(2);
    expect(caps.every((c) => c.preset === 'caixa')).toBe(true);
  });
});

describe('palavras de ligação', () => {
  it('a legenda não termina em "o", "com", "de": elas descem junto da palavra que ligam', () => {
    const parts = splitPhrase({ start: 0, end: 6, text: 'Hoje eu vou mostrar como editar um vídeo inteiro só com o celular, sem gastar nada.' });
    for (const c of parts.slice(0, -1)) expect(['o', 'com', 'so', 'de', 'um', 'como']).not.toContain(c.text.split(' ').at(-1)!.toLowerCase().replace(/[^a-z]/g, ''));
    expect(parts.map((c) => c.text).join(' ')).toBe('Hoje eu vou mostrar como editar um vídeo inteiro só com o celular, sem gastar nada.');
  });
});

describe('som para o Whisper (processo principal)', () => {
  it('pede ao ffmpeg só o som, mono, 16 kHz, do pedaço certo', async () => {
    const { speechPcmArgs } = await import('../src/main/speechAudio');
    const a = speechPcmArgs('C:/v/vídeo.mp4', 2.5, 3);
    expect(a.slice(a.indexOf('-ss'), a.indexOf('-ss') + 6)).toEqual(['-ss', '2.500', '-t', '3.000', '-i', 'C:/v/vídeo.mp4']);
    expect(a).toEqual(expect.arrayContaining(['-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1']));
    expect(a).not.toContain('-af');
    // Com velocidade, o som sai esticado sem mudar o tom (o mesmo atempo da prévia e da exportação).
    const b = speechPcmArgs('C:/v/vídeo.mp4', 2.5, 6, 2);
    expect(b[b.indexOf('-af') + 1]).toBe('atempo=2');
    expect(speechPcmArgs('x', 0, 1, 0.25)[speechPcmArgs('x', 0, 1, 0.25).indexOf('-af') + 1]).toBe('atempo=0.5,atempo=0.5');
  });

  it('bytes desalinhados viram amostras certas', async () => {
    const { toFloat32 } = await import('../src/main/speechAudio');
    const src = new Float32Array([0.5, -0.25, 1]);
    const big = Buffer.alloc(13);
    Buffer.from(src.buffer).copy(big, 1);
    expect(Array.from(toFloat32(big.subarray(1)))).toEqual([0.5, -0.25, 1]);
  });

  it('recusa arquivo que não existe e trecho inválido', async () => {
    const { extractSpeechPcm } = await import('../src/main/speechAudio');
    expect(await extractSpeechPcm('ffmpeg', 'sem ffmpeg', '/nao/existe.mp4', 0, 1)).toMatchObject({ ok: false });
    expect(await extractSpeechPcm('ffmpeg', 'sem ffmpeg', __filename, 0, -1)).toEqual({ ok: false, error: 'Trecho de áudio inválido.' });
  });
});

describe('som de um vídeo de verdade (ffmpeg)', () => {
  it('tira o pedaço certo em 16 kHz mono, e as janelas acham o som dele', async () => {
    const { execFileSync } = await import('node:child_process');
    const { mkdtempSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const { FFMPEG } = await import('./audioHelpers');
    const { extractSpeechPcm } = await import('../src/main/speechAudio');
    const file = join(mkdtempSync(join(tmpdir(), 'diretor-fala-')), 'fala com acento.mp4');
    // 6 s: silêncio até 2 s, um tom de 2 a 4 s, silêncio no fim (estéreo 48 kHz, como um vídeo comum).
    execFileSync(FFMPEG, [
      '-y', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'color=c=black:s=64x64:r=30:d=6',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=6,volume=enable=\'lt(t,2)+gte(t,4)\':volume=0,pan=stereo|c0=c0|c1=c0',
      '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', file,
    ]);
    const got = await extractSpeechPcm(FFMPEG, 'sem ffmpeg', file, 1, 4);
    if (!got.ok) throw new Error(got.error);
    expect(got.pcm.length).toBeGreaterThan(4 * STT_RATE - 400);
    expect(got.pcm.length).toBeLessThan(4 * STT_RATE + 400);
    // No pedaço (1 s a 5 s do arquivo), o tom fica entre 1 s e 3 s.
    const w = speechWindows(frameLevels(got.pcm));
    expect(w).toHaveLength(1);
    expect(w[0][0]).toBeCloseTo(0.75, 0);
    expect(w[0][1]).toBeCloseTo(3.25, 0);
    // A 2×: os mesmos 4 s do arquivo viram 2 s, e o tom (de 1 s a 3 s do pedaço) fica entre 0,5 s e 1,5 s.
    const fast = await extractSpeechPcm(FFMPEG, 'sem ffmpeg', file, 1, 4, 2);
    if (!fast.ok) throw new Error(fast.error);
    expect(fast.pcm.length).toBeGreaterThan(2 * STT_RATE - 800);
    expect(fast.pcm.length).toBeLessThan(2 * STT_RATE + 800);
    const wf = speechWindows(frameLevels(fast.pcm));
    expect(wf).toHaveLength(1);
    expect(wf[0][0]).toBeGreaterThan(0.2);
    expect(wf[0][0]).toBeLessThan(0.6);
    expect(wf[0][1]).toBeGreaterThan(1.4);
    expect(wf[0][1]).toBeLessThan(1.8);
  }, 30_000);
});
