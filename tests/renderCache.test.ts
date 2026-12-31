import { describe, expect, it } from 'vitest';
import { exportAudioFrames, buildFfmpegArgs } from '../src/core/export';
import { createProject } from '../src/core/model';
import { type Op, applyOps } from '../src/core/operations';
import { calmFor, HEAVY_COST, heavyRanges, nextPart, pieceAt, pieces, quickFps, quickKey, rangeBars, rangeKey, rangeSignature, readyRangeAt, renderSize, costOf } from '../src/core/renderCache';
import { base, run, videos } from './fixtures';

const fullHd = () => ({ width: 1920, height: 1080 });
const proxy = () => ({ width: 960, height: 540 });

/** Dois vídeos 1080p: v1 [0, 10) e v2 por cima em [4, 6) (picture-in-picture). */
function pip() {
  let p = videos([
    ['v1', 0, 10, 0],
    ['v2', 4, 2, 0, 'm2'],
  ]);
  p = run(p, [{ op: 'setProperty', clipId: 'v2', prop: 'scale', value: 0.4 }]);
  return p;
}

describe('cache de render: trechos pesados', () => {
  it('um vídeo Full HD com título não pesa; dois vídeos ao mesmo tempo sem proxy pesam', () => {
    const p = pip();
    const ranges = heavyRanges(p, fullHd);
    expect(ranges).toHaveLength(1);
    expect(ranges[0]).toMatchObject({ start: 4, end: 6 });
    expect(ranges[0].reasons).toContain('2 vídeos ao mesmo tempo');
    expect(ranges[0].cost).toBeGreaterThan(HEAVY_COST);
  });

  it('com os proxies (540p) o mesmo trecho deixa de pesar', () => {
    expect(heavyRanges(pip(), proxy)).toEqual([]);
  });

  it('vídeo 4K sem proxy pesa sozinho e diz por quê', () => {
    const p = videos([['v1', 0, 6, 0]]);
    const r = heavyRanges(p, () => ({ width: 3840, height: 2160 }));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ start: 0, end: 6 });
    expect(r[0].reasons[0]).toMatch(/maior que Full HD/);
    // O trecho de 6 s vira dois pedaços de 3 s, juntados num trecho só.
    expect(r[0].pieces).toHaveLength(2);
  });

  it('60 fps pesa o dobro de 30 fps', () => {
    const p = videos([['v1', 0, 4, 0]]);
    const c30 = costOf(p, p.clips, fullHd).cost;
    const p60 = { ...p, settings: { ...p.settings, fps: 60 } };
    expect(costOf(p60, p60.clips, fullHd).cost).toBeCloseTo(c30 * 2);
  });

  it('onde a prévia tropeçou vira trecho pesado, só naquele pedaço', () => {
    const p = videos([['v1', 0, 12, 0]]);
    const list = pieces(p, proxy);
    expect(list.map((x) => [x.start, x.end])).toEqual([
      [0, 4],
      [4, 8],
      [8, 12],
    ]);
    const slow = new Set([pieceAt(list, 5)!.mark]);
    const r = heavyRanges(p, proxy, slow);
    expect(r).toEqual([expect.objectContaining({ start: 4, end: 8, reasons: ['a prévia não acompanhou aqui'] })]);
  });

  it('faixa oculta não pesa', () => {
    let p = pip();
    p = run(p, [{ op: 'updateTrack', trackId: 'trk_video', set: { hidden: true } }]);
    expect(heavyRanges(p, fullHd)).toEqual([]);
  });
});

describe('cache de render: chave do trecho', () => {
  it('muda quando os pontos reais da máscara mudam, mesmo com a marca antiga', () => {
    const a = run(base(), [{ op: 'setMask', clipId: 'v1', points: [[-20, -20], [20, -20], [0, 20]], person: true },
      { op: 'setMaskShape', clipId: 'v1', t: 1, points: [[-20, -20], [20, -20], [0, 20]] }]);
    const b = structuredClone(a);
    const kf = b.clips.find((c) => c.id === 'v1')!.props.maskPath.keyframes[0];
    kf.pts![0][0] += 2;
    expect(kf.v).toBe(a.clips.find((c) => c.id === 'v1')!.props.maskPath.keyframes[0].v);
    expect(rangeKey(b, 0, 3)).not.toBe(rangeKey(a, 0, 3));
  });

  it('muda quando algo do trecho muda e não muda com mudanças fora dele', () => {
    const p = base();
    const k = rangeKey(p, 0, 3);
    expect(rangeKey(p, 0, 3)).toBe(k);
    expect(k).toMatch(/^[0-9a-f]{32}$/);
    // Texto do título (que aparece em [0, 3)): muda.
    expect(rangeKey(run(p, [{ op: 'updateClip', clipId: 't1', set: { text: 'OI' } }]), 0, 3)).not.toBe(k);
    // Animação, volume e mudo também.
    expect(rangeKey(run(p, [{ op: 'setKeyframe', clipId: 't1', prop: 'opacity', t: 1, v: 0.5 }]), 0, 3)).not.toBe(k);
    expect(rangeKey(run(p, [{ op: 'setProperty', clipId: 'v1', prop: 'volume', value: -6 }]), 0, 3)).not.toBe(k);
    expect(rangeKey(run(p, [{ op: 'updateTrack', trackId: 'trk_text', set: { hidden: true } }]), 0, 3)).not.toBe(k);
    // O segundo vídeo (de 6 s em diante) não aparece em [0, 3): não muda.
    expect(rangeKey(run(p, [{ op: 'setProperty', clipId: 'v2', prop: 'volume', value: -14 }]), 0, 3)).toBe(k);
  });

  it('o mesmo conteúdo empurrado para frente tem a mesma chave', () => {
    const a = videos([['v1', 0, 5, 2]]);
    const b = videos([['v1', 3, 5, 2]]);
    expect(rangeKey(a, 0, 5)).toBe(rangeKey(b, 3, 8));
    expect(rangeKey(a, 0, 5)).not.toBe(rangeKey(b, 0, 5));
  });

  it('o tamanho do projeto entra na chave', () => {
    const p = base();
    const q = applyOps(p, [{ op: 'setCanvas', width: 1080, height: 1920 }]).project;
    expect(rangeKey(q, 0, 3)).not.toBe(rangeKey(p, 0, 3));
  });

  it('só os tamanhos em que o Quick Sync misturava quadros antigos são preparados de novo', () => {
    const head = (width: number, height: number) => rangeSignature(applyOps(base(), [{ op: 'setCanvas', width, height }]).project, 0, 3);
    for (const [w, h] of [[1440, 1080], [1080, 1080], [1080, 1350]]) expect(head(w, h)).toContain('"qs":1');
    for (const [w, h] of [[1920, 1080], [1080, 1920], [3840, 2160]]) expect(head(w, h)).not.toContain('"qs"');
  });

  it('trecho pronto que contém o instante', () => {
    const ready = [
      { start: 1, end: 2 },
      { start: 4, end: 6 },
    ];
    expect(readyRangeAt(ready, 4)).toBe(ready[1]);
    expect(readyRangeAt(ready, 5.999)).toBe(ready[1]);
    expect(readyRangeAt(ready, 6)).toBeUndefined();
    expect(readyRangeAt(ready, 3)).toBeUndefined();
  });

  it('as chaves não mudam de uma versão para outra (os trechos já renderizados continuam valendo)', () => {
    // Valores da RENDER_CACHE_VERSION 4 (os trechos de antes podiam ter um quadro do clipe anterior no corte): mudar a chave sem querer joga fora o que a pessoa renderizou.
    const p = base();
    const q = run(p, [{ op: 'setTransition', clipId: 'v1', type: 'dissolve', duration: 1 }]);
    expect([rangeKey(p, 0, 3), rangeKey(p, 2, 9), rangeKey(q, 5, 7)]).toEqual([
      'd6374cd3a7cde375330835ddda271e54',
      '025657f4405af4a5f345f19dbfebe9af',
      'eb55f9d8e07a9587de1325fcc82a902d',
    ]);
  });

  it('com muitas legendas, a chave de cada pedaço só é feita quando alguém lê, e continua certa', () => {
    // 1 vídeo de 10 min cortado em 150 pedaços, 600 legendas e 40 títulos animados: a régua refaz isso a cada mudança.
    const ops: Op[] = [{ op: 'addMedia', media: { id: 'm', path: '/v/a.mp4', name: 'a.mp4', duration: 600, width: 1920, height: 1080, hasAudio: true } }];
    for (let i = 0; i < 150; i++) ops.push({ op: 'addClip', clip: { kind: 'video', id: `v${i}`, mediaId: 'm', start: i * 4, duration: 4, in: i * 4 } });
    for (let i = 0; i < 600; i++) ops.push({ op: 'addClip', clip: { kind: 'caption', id: `c${i}`, text: `Legenda ${i}`, start: i, duration: 0.8 } });
    for (let i = 0; i < 40; i++) ops.push({ op: 'addClip', clip: { kind: 'title', id: `t${i}`, text: 'Título', start: i * 15, duration: 2 } }, { op: 'setKeyframe', clipId: `t${i}`, prop: 'x', t: 1, v: 0 });
    const p = applyOps(createProject(), ops).project;
    const list = pieces(p, fullHd);
    expect(list.length).toBeGreaterThan(1000);
    expect(heavyRanges(p, fullHd)).toEqual([]);
    // A chave lida depois é a mesma do trecho, e um tropeço medido num pedaço leve ainda o marca.
    const pc = list[500];
    expect(pc.key).toBe(rangeKey(p, pc.start, pc.end));
    const marked = heavyRanges(p, fullHd, new Set([pc.mark]));
    expect(marked).toHaveLength(1);
    expect(marked[0]).toMatchObject({ start: pc.start, end: pc.end, pieces: [pc.key], reasons: ['a prévia não acompanhou aqui'] });
  });

  it('tamanho do vídeo renderizado: lado maior até 960, par', () => {
    expect(renderSize(1080, 1920)).toEqual({ width: 540, height: 960 });
    expect(renderSize(1920, 1080)).toEqual({ width: 960, height: 540 });
    expect(renderSize(640, 360)).toEqual({ width: 640, height: 360 });
    expect(renderSize(1001, 777).width % 2).toBe(0);
  });
});

describe('cache de render: o som e o ffmpeg de um trecho', () => {
  it('os argumentos do ffmpeg duram só o trecho', () => {
    const p = base();
    const { args, script } = buildFfmpegArgs(p, '/tmp/o.mp4', '/tmp/o.filtro', { width: 640, height: 360, fps: 30, videoBitrate: 4e6, range: { start: 6, end: 8 } });
    expect(args[args.indexOf('-t') + 1]).toBe('2.000');
    expect(args[args.indexOf('-s') + 1]).toBe('640x360');
    // O som vem mixado do trecho (amostras 6 s a 8 s da linha do tempo).
    expect(exportAudioFrames(p, 30, { start: 6, end: 8 })).toEqual({ frame0: 288000, frames: 96000 });
    expect(script).not.toContain('[aout]');
    const withSound = buildFfmpegArgs(p, '/tmp/o.mp4', '/tmp/o.filtro', { range: { start: 6, end: 8 }, audioFile: '/tmp/o.som' });
    expect(withSound.script).toMatch(/\[1:a\]apad=whole_len=96000\[aout\]/);
  });
});

describe('cache de render: o preparo automático', () => {
  const parts = [0, 4, 8, 12].map((start) => ({ key: `k${start}`, start, end: start + 4 }));

  it('começa pela agulha, segue adiante e só depois volta para trás', () => {
    const order: string[] = [];
    let left = parts;
    while (left.length) {
      const x = nextPart(left, 9)!;
      order.push(x.key);
      left = left.filter((y) => y !== x);
    }
    expect(order).toEqual(['k8', 'k12', 'k4', 'k0']);
    expect(nextPart([], 3)).toBeUndefined();
  });

  it('um trecho comprido fica verde pedaço por pedaço, sem sobrar laranja no fim', () => {
    const bars = (ready: string[], now: string | null = null) => rangeBars(parts, (k) => ready.includes(k), now).map((b) => `${b.start}-${b.end} ${b.state}`);
    expect(bars([])).toEqual(['0-16 heavy']);
    expect(bars(['k4'], 'k12')).toEqual(['0-4 heavy', '4-8 ready', '8-16 rendering']);
    expect(bars(['k0', 'k4', 'k8', 'k12'])).toEqual(['0-4 ready', '4-8 ready', '8-12 ready', '12-16 ready']);
  });

  it('os pedaços de um trecho pesado têm a chave e o lugar de cada arquivo', () => {
    const p = videos([['v1', 0, 6, 0]]);
    const [r] = heavyRanges(p, () => ({ width: 3840, height: 2160 }));
    expect(r.parts.map((x) => [x.start, x.end])).toEqual([[0, 3], [3, 6]]);
    expect(r.parts.map((x) => x.key)).toEqual(r.pieces);
    expect(r.parts[0].key).toBe(rangeKey(p, 0, 3));
  });
});

describe('sossego para o preparo seguir', () => {
  it('quadro leve: o de sempre; quadro pesado: oito vezes o que ele demora, até 20 s', () => {
    expect(calmFor(0, 2000)).toBe(2000);
    expect(calmFor(200, 2000)).toBe(2000);
    expect(calmFor(1000, 2000)).toBe(8000);
    expect(calmFor(5000, 2000)).toBe(20_000);
  });
});

describe('projeto com centenas de camadas', () => {
  /** Vinte segundos de títulos com rastro que entram e saem a cada poucos quadros, em cima de um fundo 3D. */
  function busy(extra: Op[] = []) {
    const ops: Op[] = [{ op: 'addClip', clip: { kind: 'shape', id: 'fundo', start: 0, duration: 20, threeD: true } }];
    for (let i = 0; i < 200; i++)
      ops.push(
        { op: 'addClip', clip: { kind: 'title', id: `t${i}`, text: `T${i}`, start: i * 0.09, duration: 1.7 } },
        { op: 'setKeyframe', clipId: `t${i}`, prop: 'x', t: 0, v: 0 },
        { op: 'setKeyframe', clipId: `t${i}`, prop: 'x', t: 1, v: 300 },
        { op: 'updateClip', clipId: `t${i}`, set: { motionBlur: 50 } },
      );
    return applyOps(createProject(), [...ops, ...extra]).project;
  }

  it('vira poucos arquivos, sem buraco entre eles e sem pedaço de um quadro só', () => {
    const p = busy();
    expect(pieces(p, fullHd).length).toBeGreaterThan(300);
    const parts = heavyRanges(p, fullHd).flatMap((r) => r.parts);
    expect(parts.length).toBeLessThan(16);
    parts.forEach((x, i) => {
      expect(x.end - x.start).toBeLessThanOrEqual(4 + 1e-6);
      expect(x.key).toBe(rangeKey(p, x.start, x.end));
      if (i) expect(x.start).toBeCloseTo(parts[i - 1].end);
      if (i + 1 < parts.length) expect(x.end - x.start).toBeGreaterThan(1);
    });
  });

  it('uma camada nova no começo não joga fora o que já estava pronto adiante', () => {
    const before = heavyRanges(busy(), fullHd).flatMap((r) => r.parts);
    const after = heavyRanges(busy([{ op: 'addClip', clip: { kind: 'title', id: 'novo', text: 'Novo', start: 1.23, duration: 0.5 } }]), fullHd).flatMap((r) => r.parts);
    const had = new Set(before.map((x) => x.key));
    const redo = after.filter((x) => !had.has(x.key));
    expect(redo.length).toBeGreaterThan(0);
    expect(Math.max(...redo.map((x) => x.end))).toBeLessThan(10);
  });

  it('um pedaço com Rastro ao andar tem a versão rápida, com nome próprio', () => {
    const [x] = heavyRanges(busy(), fullHd)[0].parts;
    expect(x.trail).toBe(true);
    expect(quickKey(x.key)).toMatch(/^[0-9a-f]{32}$/);
    expect(quickKey(x.key)).not.toBe(x.key);
    expect(heavyRanges(pip(), fullHd)[0].parts[0].trail).toBeUndefined();
    expect([quickFps(60), quickFps(30), quickFps(24)]).toEqual([30, 30, 24]);
  });

  it('um respiro leve entre dois pesados entra no preparo; um intervalo comprido, não', () => {
    const two = (gap: number) => heavyRanges(videos([['v1', 0, 3, 0], ['v2', 3 + gap, 3, 0]]), () => ({ width: 3840, height: 2160 }));
    expect(two(0.5).map((r) => [r.start, r.end])).toEqual([[0, 6.5]]);
    expect(two(2)).toHaveLength(2);
  });

  it('um tropeço no trecho leve ao lado não muda as chaves do que já está pronto', () => {
    const p = run(busy(), [{ op: 'addClip', clip: { kind: 'title', id: 'fim', text: 'Fim', start: 20, duration: 3 } }]);
    const before = heavyRanges(p, fullHd);
    const light = pieceAt(pieces(p, fullHd), 21)!;
    const after = heavyRanges(p, fullHd, new Set([light.mark]));
    expect(after.slice(0, before.length)).toEqual(before);
    expect(after.slice(before.length)).toEqual([expect.objectContaining({ start: light.start, end: light.end })]);
  });
});
