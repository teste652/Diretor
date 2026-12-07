import { describe, expect, it } from 'vitest';
import { type AudioSegment, sliceSegments } from '../src/core/exportAudio';
import { buildFfmpegArgs } from '../src/core/export';
import { applyOps } from '../src/core/operations';
import { HEAVY_COST, heavyRanges, pieceAt, pieces, rangeKey, readyRangeAt, renderSize, costOf } from '../src/core/renderCache';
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
    const slow = new Set([pieceAt(list, 5)!.key]);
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
  it('muda quando algo do trecho muda e não muda com mudanças fora dele', () => {
    const p = base();
    const k = rangeKey(p, 0, 3);
    expect(rangeKey(p, 0, 3)).toBe(k);
    expect(k).toMatch(/^[0-9a-f]{32}$/);
    // Texto do título (que aparece em [0, 3)): muda.
    expect(rangeKey(run(p, [{ op: 'updateClip', clipId: 't1', set: { text: 'OI' } }]), 0, 3)).not.toBe(k);
    // Animação, volume e mudo também.
    expect(rangeKey(run(p, [{ op: 'setKeyframe', clipId: 't1', prop: 'opacity', t: 1, v: 0.5 }]), 0, 3)).not.toBe(k);
    expect(rangeKey(run(p, [{ op: 'updateClip', clipId: 'v1', set: { volume: 0.5 } }]), 0, 3)).not.toBe(k);
    expect(rangeKey(run(p, [{ op: 'updateTrack', trackId: 'trk_text', set: { hidden: true } }]), 0, 3)).not.toBe(k);
    // O segundo vídeo (de 6 s em diante) não aparece em [0, 3): não muda.
    expect(rangeKey(run(p, [{ op: 'updateClip', clipId: 'v2', set: { volume: 0.2 } }]), 0, 3)).toBe(k);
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

  it('tamanho do vídeo renderizado: lado maior até 960, par', () => {
    expect(renderSize(1080, 1920)).toEqual({ width: 540, height: 960 });
    expect(renderSize(1920, 1080)).toEqual({ width: 960, height: 540 });
    expect(renderSize(640, 360)).toEqual({ width: 640, height: 360 });
    expect(renderSize(1001, 777).width % 2).toBe(0);
  });
});

describe('cache de render: o som e o ffmpeg de um trecho', () => {
  const seg = (tl0: number, src0: number, n: number): AudioSegment => ({ mediaId: 'm', path: '/a.mp4', tl0, src0, n, volume: 1 });

  it('corta os segmentos de som no trecho e conta o tempo a partir do começo dele', () => {
    const out = sliceSegments([seg(0, 100, 1000), seg(1000, 5000, 1000), seg(3000, 0, 500)], 500, 1500);
    expect(out).toEqual([
      { ...seg(0, 600, 500) },
      { ...seg(500, 5000, 500) },
    ]);
  });

  it('os argumentos do ffmpeg duram só o trecho', () => {
    const p = base();
    const { args, script } = buildFfmpegArgs(p, '/tmp/o.mp4', '/tmp/o.filtro', { width: 640, height: 360, fps: 30, videoBitrate: 4e6, range: { start: 6, end: 8 } });
    expect(args[args.indexOf('-t') + 1]).toBe('2.000');
    expect(args[args.indexOf('-s') + 1]).toBe('640x360');
    // O som do segundo vídeo começa no lugar certo do arquivo (in 6 s): amostra 6 × 48000, no começo do trecho.
    expect(script).toMatch(/atrim=start_sample=288000:end_sample=384000/);
    expect(script).toMatch(/apad=whole_len=96000\[aout\]/);
  });
});
