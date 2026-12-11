import { describe, expect, it } from 'vitest';
import { type Project, type VideoClip, parseProject } from '../src/core/model';
import { applyOps, clampTrimDelta, trimLimits } from '../src/core/operations';
import { compactClip } from '../src/core/api';
import { compileAudioPlan, speechOnTimeline } from '../src/core/audio/plan';
import { mixInto } from '../src/core/audio/mix';
import { isContiguous, mapPlayhead } from '../src/core/pieces';
import { sourceTime, videosToShow } from '../src/core/render';
import { rangeSignature } from '../src/core/renderCache';
import { heldSourceTime, transitionSpans } from '../src/core/transitions';
import { normalizeSpeed, soundOdd, speedLabel, splitTempo, tempoFilter, toSource, toTimeline } from '../src/core/speed';
import { SAMPLE_RATE } from '../src/core/time';
import { fxArgs } from '../src/main/audioFx';
import { elementRate, nextShuttleRate, shuttleLabel } from '../src/renderer/shuttle';
import { base, clip, fails, run, videos } from './fixtures';

const video = (p: Project, id: string) => clip(p, id) as VideoClip;

describe('velocidade: contas', () => {
  it('normaliza, rotula e diz quando o som fica estranho', () => {
    expect(normalizeSpeed(2)).toBe(2);
    expect(normalizeSpeed(0.333333)).toBe(0.33);
    expect(normalizeSpeed(50)).toBe(10);
    expect(normalizeSpeed(0.01)).toBe(0.1);
    expect(normalizeSpeed('2')).toBe(1);
    expect(normalizeSpeed(-1)).toBe(1);
    expect(speedLabel(0.5)).toBe('0,5×');
    expect(speedLabel(2)).toBe('2×');
    expect(soundOdd(0.5)).toBe(false);
    expect(soundOdd(2)).toBe(false);
    expect(soundOdd(0.25)).toBe(true);
    expect(soundOdd(4)).toBe(true);
  });

  it('o atempo do ffmpeg fica entre 0,5 e 100 por filtro e sai da cadeia separado', () => {
    expect(tempoFilter(1)).toBeNull();
    expect(tempoFilter(2)).toBe('atempo=2');
    expect(tempoFilter(0.5)).toBe('atempo=0.5');
    expect(tempoFilter(0.25)).toBe('atempo=0.5,atempo=0.5');
    expect(tempoFilter(0.1)).toBe('atempo=0.5,atempo=0.5,atempo=0.5,atempo=0.8');
    expect(splitTempo('highpass=f=80,acompressor=x,atempo=0.5,atempo=0.5')).toEqual({ base: 'highpass=f=80,acompressor=x', tempo: 'atempo=0.5,atempo=0.5' });
    expect(splitTempo('atempo=2')).toEqual({ base: null, tempo: 'atempo=2' });
    expect(splitTempo('highpass=f=80')).toEqual({ base: 'highpass=f=80', tempo: null });
  });

  it('o atraso da Voz recomendada é descontado antes de esticar o som', () => {
    const af = (args: string[]) => args[args.indexOf('-af') + 1];
    expect(af(fxArgs('in.pcm', 'highpass=f=80,atempo=2', 120))).toBe('apad=pad_len=120,highpass=f=80,atrim=start_sample=120,atempo=2');
    expect(af(fxArgs('in.pcm', 'atempo=0.5', 0))).toBe('atempo=0.5');
    expect(af(fxArgs('in.pcm', 'highpass=f=80', 50))).toBe('apad=pad_len=50,highpass=f=80,atrim=start_sample=50');
  });
});

describe('velocidade no projeto', () => {
  it('o arquivo guarda a velocidade só fora de 1×; o quadro parado não tem', () => {
    const p = run(videos([['a', 0, 4, 2]]), [{ op: 'updateClip', clipId: 'a', set: { speed: 2 } }]);
    const back = parseProject(JSON.parse(JSON.stringify(p)));
    expect(video(back, 'a').speed).toBe(2);
    const raw = JSON.parse(JSON.stringify(p));
    raw.clips[0].speed = 1;
    expect('speed' in parseProject(raw).clips[0]).toBe(false);
    raw.clips[0].speed = 3;
    raw.clips[0].freeze = true;
    expect('speed' in parseProject(raw).clips[0]).toBe(false);
    expect(compactClip(video(p, 'a'), true).speed).toBe(2);
  });

  it('2× mostra o mesmo trecho em metade do tempo; o tempo do arquivo anda dobrado', () => {
    const p = run(videos([['a', 1, 4, 2]]), [{ op: 'updateClip', clipId: 'a', set: { speed: 2 } }]);
    const a = video(p, 'a');
    expect(a.duration).toBe(2);
    expect(a.in).toBe(2);
    expect(sourceTime(a, 1)).toBe(2);
    expect(sourceTime(a, 2)).toBe(4);
    expect(sourceTime(a, 2.5)).toBe(5);
    expect(toTimeline(a, 5)).toBe(2.5);
    expect(videosToShow(p, 2.5)[0].src).toBe(5);
    expect(heldSourceTime(p, a, 2.5)).toEqual({ src: 5, hold: false });
  });

  it('câmera lenta alonga o vídeo e empurra o que vem depois em todas as faixas', () => {
    const p0 = run(videos([['a', 0, 4, 0], ['b', 4, 2, 10]]), [
      { op: 'addClip', clip: { kind: 'title', id: 't', text: 'depois', start: 5, duration: 1 } },
      { op: 'addClip', clip: { kind: 'title', id: 't0', text: 'em cima', start: 1, duration: 1 } },
    ]);
    const p = run(p0, [{ op: 'updateClip', clipId: 'a', set: { speed: 0.5 } }]);
    expect(video(p, 'a').duration).toBe(8);
    expect(video(p, 'b').start).toBe(8);
    expect(clip(p, 't').start).toBe(9);
    // O título por cima do vídeo fica onde estava.
    expect(clip(p, 't0').start).toBe(1);
    // Sem ripple: só o próprio clipe.
    const q = run(p0, [{ op: 'updateClip', clipId: 'a', set: { speed: 0.5 }, ripple: false }]);
    expect(video(q, 'b').start).toBe(4);
  });

  it('acelerar puxa o que vem depois e as legendas de dentro acompanham a fala', () => {
    const p0 = run(videos([['a', 0, 6, 0], ['b', 6, 2, 10]]), [
      { op: 'addClip', clip: { kind: 'caption', id: 'c1', text: 'um', start: 0, duration: 2 } },
      { op: 'addClip', clip: { kind: 'caption', id: 'c2', text: 'dois', start: 3, duration: 3 } },
      { op: 'addClip', clip: { kind: 'caption', id: 'c3', text: 'depois', start: 6.5, duration: 1 } },
    ]);
    const { project: p, applied } = applyOps(p0, [{ op: 'updateClip', clipId: 'a', set: { speed: 2 } }]);
    expect(video(p, 'a').duration).toBe(3);
    expect(video(p, 'b').start).toBe(3);
    expect([clip(p, 'c1').start, clip(p, 'c1').duration]).toEqual([0, 1]);
    expect([clip(p, 'c2').start, clip(p, 'c2').duration]).toEqual([1.5, 1.5]);
    expect(clip(p, 'c3').start).toBe(3.5);
    // Refazer as primitivas gravadas (desfazer/refazer, rascunho aceito) não empurra de novo.
    const again = applyOps(p0, applied).project;
    expect(video(again, 'b').start).toBe(3);
    expect(clip(again, 'c3').start).toBe(3.5);
  });

  it('os pontos de animação acompanham o conteúdo; a entrada e a saída mantêm a duração', () => {
    const p0 = run(videos([['a', 0, 4, 0]]), [
      { op: 'animate', clipId: 'a', preset: 'fadeIn', duration: 0.5 },
      { op: 'animate', clipId: 'a', preset: 'fadeOut', duration: 0.5 },
      { op: 'setKeyframe', clipId: 'a', prop: 'volume', t: 2, v: -6, keyframeId: 'k1' },
    ]);
    const p = run(p0, [{ op: 'updateClip', clipId: 'a', set: { speed: 2 } }]);
    const a = video(p, 'a');
    expect(a.duration).toBe(2);
    expect(a.props.volume.keyframes.find((k) => k.id === 'k1')!.t).toBe(1);
    const op = a.props.opacity.keyframes.map((k) => k.t);
    expect(op).toEqual([0, 0.5, 1.5, 2]);
  });

  it('os fades do som que não cabem mais encolhem junto', () => {
    const p = run(videos([['a', 0, 4, 0]]), [
      { op: 'updateClip', clipId: 'a', set: { fadeIn: 1.5, fadeOut: 1.5 } },
      { op: 'updateClip', clipId: 'a', set: { speed: 2 } },
    ]);
    const a = video(p, 'a');
    expect(a.fadeIn + a.fadeOut).toBeLessThanOrEqual(a.duration);
    expect(a.fadeIn).toBe(1);
  });

  it('dividir um vídeo acelerado continua o arquivo exatamente', () => {
    const p = run(videos([['a', 0, 4, 1]]), [
      { op: 'updateClip', clipId: 'a', set: { speed: 2 } },
      { op: 'splitClip', clipId: 'a', at: 0.5, newId: 'b' },
    ]);
    const a = video(p, 'a');
    const b = video(p, 'b');
    expect(a.duration).toBe(0.5);
    expect(b.in).toBe(2);
    expect(b.speed).toBe(2);
    expect(isContiguous(a, b)).toBe(true);
    expect(sourceTime(b, 1)).toBe(3);
  });

  it('aparar com velocidade anda no arquivo na proporção e respeita o fim dele', () => {
    const p = run(videos([['a', 0, 4, 2]]), [{ op: 'updateClip', clipId: 'a', set: { speed: 2 } }]);
    const a = video(p, 'a');
    // 20 s de arquivo: a partir de in 2 cabem 9 s a 2×; o clipe tem 2 s.
    expect(trimLimits(p, a, 'end')).toEqual({ min: -(2 - 0.04), max: 7 });
    expect(trimLimits(p, a, 'start').min).toBe(-1);
    expect(clampTrimDelta(p, a, 'end', 100)).toBe(7);
    const q = run(p, [{ op: 'trimClip', clipId: 'a', edge: 'start', delta: 0.5 }]);
    expect(video(q, 'a').in).toBe(3);
    expect(video(q, 'a').duration).toBe(1.5);
  });

  it('o quadro parado de um vídeo acelerado pega o quadro certo do arquivo e fica sem velocidade', () => {
    const p = run(videos([['a', 0, 4, 2]]), [
      { op: 'updateClip', clipId: 'a', set: { speed: 2 } },
      { op: 'freezeFrame', at: 1 },
    ]);
    const f = p.clips.find((c): c is VideoClip => c.kind === 'video' && !!c.freeze)!;
    expect(f.in).toBe(4);
    expect(f.speed).toBeUndefined();
  });

  it('recusa velocidade fora da faixa, em quadro parado e em quem não é vídeo nem música', () => {
    const p = run(base(), [{ op: 'freezeFrame', at: 1 }]);
    expect(fails(p, [{ op: 'updateClip', clipId: 'v1', set: { speed: 20 } }])).toMatch(/speed vai de 0.1 a 10/);
    expect(fails(p, [{ op: 'updateClip', clipId: 't1', set: { speed: 2 } }])).toMatch(/só valem para vídeo e áudio/);
    const frozen = p.clips.find((c) => c.kind === 'video' && c.freeze)!;
    expect(fails(p, [{ op: 'updateClip', clipId: frozen.id, set: { speed: 2 } }])).toMatch(/quadro parado/);
    // Duração explícita que passaria do arquivo nessa velocidade.
    expect(fails(base(), [{ op: 'updateClip', clipId: 'v1', set: { speed: 2, duration: 6 } }])).toMatch(/Trecho além do arquivo/);
  });

  it('um vídeo novo na velocidade vai até o fim do arquivo nela', () => {
    const p = run(videos([]), [{ op: 'addClip', clip: { kind: 'video', id: 'n', mediaId: 'm1', in: 4, speed: 4 } }]);
    expect(video(p, 'n').duration).toBe(4);
    expect(video(p, 'n').speed).toBe(4);
  });

  it('a velocidade muda a chave do trecho renderizado', () => {
    const p = videos([['a', 0, 4, 0]]);
    const q = run(p, [{ op: 'updateClip', clipId: 'a', set: { speed: 2 }, ripple: false }, { op: 'updateClip', clipId: 'a', set: { duration: 4 } }]);
    expect(rangeSignature(p, 0, 2)).not.toBe(rangeSignature(q, 0, 2));
  });

  it('a agulha do Antes/Depois acha o mesmo ponto do arquivo num vídeo acelerado', () => {
    const p = videos([['a', 0, 8, 0]]);
    const q = run(p, [{ op: 'updateClip', clipId: 'a', set: { speed: 2 } }]);
    // 3 s em 1× é o ponto 3 do arquivo; em 2× ele aparece em 1,5 s.
    expect(mapPlayhead(p, q, 3)).toBeCloseTo(1.5, 6);
    expect(mapPlayhead(q, p, 1.5)).toBeCloseTo(3, 6);
  });

  it('transição: a sobra do arquivo conta no tempo da tela', () => {
    // a mostra 0–8 do arquivo de 20 s a 2× (4 s na tela): sobram 12 s de arquivo = 6 s de tela.
    const p = run(videos([['a', 0, 8, 0], ['b', 8, 2, 4, 'm2']]), [
      { op: 'updateClip', clipId: 'a', set: { speed: 2 } },
      { op: 'setTransition', clipId: 'a', type: 'dissolve', duration: 1 },
    ]);
    const [sp] = transitionSpans(p);
    expect(sp.cut).toBe(4);
    expect(sp.holdA).toBe(0);
    expect(toSource(video(p, 'a'), sp.t1)).toBeCloseTo(9, 6);
  });
});

describe('velocidade no som', () => {
  it('o plano lê o som esticado (atempo) uma amostra por amostra, a partir de in / speed', () => {
    const p = run(videos([['a', 1, 4, 2]]), [{ op: 'updateClip', clipId: 'a', set: { speed: 2 } }]);
    const [s] = compileAudioPlan(p).segments;
    expect(s.speed).toBe(2);
    expect(s.fx).toBe('atempo=2');
    expect(s.source).not.toBe(s.path);
    expect(s.src0).toBe(SAMPLE_RATE);
    expect(s.n).toBe(2 * SAMPLE_RATE);
    expect(s.tl0).toBe(SAMPLE_RATE);
    // Com a Voz recomendada, a velocidade vem depois dela.
    const v = run(p, [{ op: 'setAudio', set: { voice: { on: true } } }]);
    expect(compileAudioPlan(v).segments[0].fx).toMatch(/^highpass.*,atempo=2$/);
  });

  it('o mixer toca o som esticado no lugar certo da linha do tempo', () => {
    const p = run(videos([['a', 0, 4, 2]]), [{ op: 'updateClip', clipId: 'a', set: { speed: 0.5 } }]);
    const plan = compileAudioPlan(p);
    const seg = plan.segments[0];
    const reads: [string, number][] = [];
    mixInto(plan, SAMPLE_RATE, 10, (src, frame, n) => {
      reads.push([src, frame]);
      return new Int16Array(n * 2);
    });
    // 1 s da linha do tempo = 1 s do som esticado depois de in / speed (2 / 0,5 = 4 s).
    expect(reads).toEqual([[seg.source, 4 * SAMPLE_RATE + SAMPLE_RATE]]);
  });

  it('a fala do vídeo acelerado entra no lugar certo para a música abaixar', () => {
    const p = run(videos([['a', 0, 4, 2]]), [{ op: 'updateClip', clipId: 'a', set: { speed: 2 } }]);
    const runs = speechOnTimeline(p, new Map([['/v/a.mp4', [[4, 6]]]]));
    expect(runs).toEqual([[SAMPLE_RATE, 2 * SAMPLE_RATE]]);
  });
});

describe('J, K e L', () => {
  it('L toca e dobra até 8×; J toca ao contrário e dobra para trás', () => {
    expect(nextShuttleRate(false, 1, 1)).toBe(1);
    expect(nextShuttleRate(true, 1, 1)).toBe(2);
    expect(nextShuttleRate(true, 2, 1)).toBe(4);
    expect(nextShuttleRate(true, 8, 1)).toBe(8);
    expect(nextShuttleRate(true, 4, -1)).toBe(-1);
    expect(nextShuttleRate(true, -1, -1)).toBe(-2);
    expect(nextShuttleRate(false, 1, -1)).toBe(-1);
    expect(nextShuttleRate(true, -4, 1)).toBe(1);
    expect(shuttleLabel(1)).toBe('');
    expect(shuttleLabel(2)).toBe('2×');
    expect(shuttleLabel(-4)).toBe('◀ 4×');
  });

  it('o vídeo toca na velocidade do clipe vezes a da prévia, dentro do que o Chromium aceita', () => {
    expect(elementRate(1, 1)).toBe(1);
    expect(elementRate(0.5, 2)).toBe(1);
    expect(elementRate(4, 8)).toBe(16);
    expect(elementRate(0.1, 0.5)).toBe(0.0625);
  });
});
