// Zoom da cena, zoom que atravessa o corte e borda preta (src/core/sceneZoom.ts, bars.ts).
import { afterEach, describe, expect, it } from 'vitest';
import { settleClip } from '../src/core/attach';
import { coverScale, frameBars, joinBars, NO_BARS, setBarsSource, usefulBox, zoomLimit } from '../src/core/bars';
import { coverageReport, imageAlphaChanged } from '../src/core/coverage';
import type { Project, VideoClip } from '../src/core/model';
import { evalClipProp, evalProp } from '../src/core/properties';
import { matchingZoom, readCutZoom, readZoom } from '../src/core/sceneZoom';
import { base, clip, fails, run } from './fixtures';

afterEach(() => setBarsSource(null));

/** Onde está na tela (px do quadro) o ponto do vídeo que em `t0` estava em `q`. */
function follow(p: Project, id: string, q: [number, number], t0: number, t: number, was = p): [number, number] {
  const [W, H] = [p.settings.width / 2, p.settings.height / 2];
  const at = (pr: Project, when: number) => ['x', 'y', 'scale'].map((k) => evalClipProp(clip(pr, id), k, when));
  const [x0, y0, s0] = at(was, t0);
  const [x, y, s] = at(p, t);
  return [W + x + ((q[0] - W - x0) / s0) * s, H + y + ((q[1] - H - y0) / s0) * s];
}

/** O vídeo de 1280×720 no quadro do projeto, preenchendo e com folga. */
const filled = (k = 1, p = base()) => {
  const fit = usefulBox(p, clip(p, 'v1') as VideoClip, NO_BARS)!;
  const cover = coverScale(p, fit, { x: 0, y: 0, turn: 0 });
  return run(p, ['v1', 'v2'].map((id) => ({ op: 'setProperty', clipId: id, prop: 'scale', value: cover * k })));
};

describe('zoom da cena', () => {
  it('o ponto focal não sai do lugar em nenhum quadro, com uma curva só', () => {
    const p0 = filled(1.2);
    const s = evalClipProp(clip(p0, 'v1'), 'scale', 0);
    const q: [number, number] = [p0.settings.width * 0.7, p0.settings.height * 0.4];
    const p = run(p0, [{ op: 'sceneZoom', clipId: 'v1', from: s, to: s * 1.5, start: 1, end: 4, at: q, time: 0 }]);
    for (const t of [0.5, 1, 1.7, 2.5, 3.9, 5]) {
      const [x, y] = follow(p, 'v1', q, 0, t, p0);
      expect(Math.hypot(x - q[0], y - q[1])).toBeLessThan(0.2);
    }
    expect(evalClipProp(clip(p, 'v1'), 'scale', 5)).toBeCloseTo(s * 1.5, 3);
    const z = readZoom(clip(p, 'v1'))!;
    expect(z).toMatchObject({ start: 1, end: 4, center: false, ease: 'easeInOut' });
    // Mudar só o fim guarda o ponto focal e o resto.
    const p2 = run(p, [{ op: 'sceneZoom', clipId: 'v1', to: s * 2 }]);
    const [x, y] = follow(p2, 'v1', q, 0, 4, p0);
    expect(Math.hypot(x - q[0], y - q[1])).toBeLessThan(0.6);
    expect(readZoom(clip(p2, 'v1'))).toMatchObject({ start: 1, end: 4 });
    // Tirar volta ao que era.
    const p3 = run(p2, [{ op: 'sceneZoom', clipId: 'v1', remove: true }]);
    expect(clip(p3, 'v1').props).toEqual(clip(p0, 'v1').props);
    expect(clip(p3, 't1')).toEqual(clip(p0, 't1'));
  });

  it('"ao meio" leva o ponto para o centro, e para quando a borda do vídeo chegaria no quadro', () => {
    const p0 = filled(1);
    const s = evalClipProp(clip(p0, 'v1'), 'scale', 0);
    const [W, H] = [p0.settings.width, p0.settings.height];
    const near: [number, number] = [W * 0.55, H * 0.52];
    const p = run(p0, [{ op: 'sceneZoom', clipId: 'v1', to: s * 2, at: near, time: 0, center: true }]);
    const [x, y] = follow(p, 'v1', near, 0, 5.999, p0);
    expect(Math.hypot(x - W / 2, y - H / 2)).toBeLessThan(1);
    // No canto, sem sobra: chega até onde dá e nunca mostra preto.
    const far = run(p0, [{ op: 'sceneZoom', clipId: 'v1', to: s * 1.3, at: [0, 0], time: 0, center: true }]);
    for (let t = 0; t < 6; t += 0.25) {
      const c = clip(far, 'v1') as VideoClip;
      expect(coverScale(far, usefulBox(far, c)!, { x: evalClipProp(c, 'x', t), y: evalClipProp(c, 'y', t), turn: 0 })).toBeLessThanOrEqual(evalClipProp(c, 'scale', t) * 1.002);
    }
  });

  it('afastar para na sobra do vídeo, contando a faixa preta do arquivo; bars: true aceita', () => {
    const p0 = filled(1.5);
    const s = evalClipProp(clip(p0, 'v1'), 'scale', 0);
    const end = (p: Project) => evalClipProp(clip(p, 'v1'), 'scale', 5.99);
    expect(end(run(p0, [{ op: 'sceneZoom', clipId: 'v1', from: s, to: s / 3 }]))).toBeCloseTo(s / 1.5, 2);
    setBarsSource(() => ({ l: 0, r: 0, t: 0.1, b: 0.1 }));
    expect(end(run(p0, [{ op: 'sceneZoom', clipId: 'v1', from: s, to: s / 3 }]))).toBeCloseTo(s / 1.5 / 0.8, 2);
    expect(end(run(p0, [{ op: 'sceneZoom', clipId: 'v1', from: s, to: s / 3, bars: true }]))).toBeCloseTo(s / 3, 3);
  });

  it('os títulos da cena vão junto sem keyframe; carry: false solta', () => {
    const p0 = run(filled(1), [{ op: 'setProperty', clipId: 't1', prop: 'x', value: 200 }]);
    const s = evalClipProp(clip(p0, 'v1'), 'scale', 0);
    const p = run(p0, [{ op: 'sceneZoom', clipId: 'v1', to: s * 2, start: 0, end: 2 }]);
    const t1 = clip(p, 't1');
    expect(Object.values(t1.props).every((a) => !a.keyframes.length)).toBe(true);
    const now = settleClip(p, t1, 2);
    expect(evalClipProp(now, 'x', 2)).toBeCloseTo(400, 1);
    expect(evalClipProp(now, 'scale', 2)).toBeCloseTo(2, 3);
    const off = run(p, [{ op: 'sceneZoom', clipId: 'v1', carry: false }]);
    expect(evalClipProp(settleClip(off, clip(off, 't1'), 2), 'x', 2)).toBe(200);
    // E continua solto quando só o tamanho muda.
    const more = run(off, [{ op: 'sceneZoom', clipId: 'v1', to: s * 3 }]);
    expect(evalClipProp(settleClip(more, clip(more, 't1'), 2), 'x', 2)).toBe(200);
  });

  it('pin com videoId: a camada só acompanha o zoom e a posição do vídeo', () => {
    let p = run(filled(1), [{ op: 'setProperty', clipId: 't1', prop: 'x', value: 100 }, { op: 'pin', clipId: 't1', videoId: 'v1' }]);
    p = run(p, [{ op: 'setProperty', clipId: 'v1', prop: 'x', value: 50 }]);
    expect(evalClipProp(settleClip(p, clip(p, 't1'), 1), 'x', 1)).toBeCloseTo(150, 2);
    expect(fails(p, [{ op: 'pin', clipId: 't1', videoId: 't1' }])).toContain('videoId');
  });

  it('trocar o formato do projeto não tira do lugar a camada que vai junto', () => {
    const p0 = run(filled(1), [{ op: 'setProperty', clipId: 't1', prop: 'x', value: 100 }]);
    const s = evalClipProp(clip(p0, 'v1'), 'scale', 0);
    const p = run(p0, [{ op: 'sceneZoom', clipId: 'v1', to: s * 1.5, start: 0, end: 2 }]);
    const tall = { op: 'setFormat' as const, width: 1080, height: 1920, fit: 'fill' as const };
    const [q, free] = [run(p, [tall]), run(p0, [tall])];
    const place = (pr: Project, t: number) => ['x', 'y', 'scale'].map((k) => evalClipProp(settleClip(pr, clip(pr, 't1'), t), k, t));
    // No quadro em que foi presa ela está onde um título solto estaria; no fim, uma vez e meia mais longe do meio.
    place(q, 0).forEach((v, i) => expect(v).toBeCloseTo(place(free, 0)[i], 1));
    expect(place(q, 2)[2]).toBeCloseTo(place(q, 0)[2] * 1.5, 2);
    expect(place(q, 2)[0]).toBeCloseTo(place(q, 0)[0] * 1.5, 1);
  });

  it('recusa o que não dá', () => {
    expect(fails(base(), [{ op: 'sceneZoom', clipId: 't1' }])).toContain('vídeo ou de uma imagem');
    expect(fails(base(), [{ op: 'sceneZoom', clipId: 'v1', to: 20 }])).toContain('0.05 a 10');
    expect(fails(base(), [{ op: 'sceneZoom', clipId: 'v1', remove: true }])).toContain('não tem zoom');
    expect(fails(base(), [{ op: 'cutZoom', clipId: 'v2' }])).toContain('antes de um corte');
  });
});

describe('zoom que atravessa o corte', () => {
  /** Velocidade relativa do tamanho (por segundo) em `t`, só de um lado. */
  const speed = (p: Project, id: string, t: number, d: number) => {
    const c = clip(p, id);
    const v = (x: number) => Math.log(evalProp(c.props.scale, x - c.start, 1));
    return (v(t + d) - v(t)) / d;
  };

  for (const dir of ['in', 'out'] as const) {
    it(`${dir}: a velocidade continua no corte e nenhum lado mostra preto`, () => {
      const p0 = filled(1);
      const p = run(p0, [{ op: 'cutZoom', clipId: 'v1', dir, zoom: 1.4, before: 0.5, after: 0.5 }]);
      const [va, vb] = [speed(p, 'v1', 6, -1e-3), speed(p, 'v2', 6, 1e-3)];
      expect(Math.sign(va)).toBe(dir === 'in' ? 1 : -1);
      expect(Math.abs(va - vb)).toBeLessThan(0.05 * Math.abs(va));
      for (const id of ['v1', 'v2']) for (const k of clip(p, id).props.scale.keyframes) expect(k.v).toBeGreaterThanOrEqual(evalClipProp(clip(p0, id), 'scale', 0) - 1e-3);
      const z = readCutZoom(clip(p, 'v1'), clip(p, 'v2'))!;
      expect(z).toMatchObject({ dir, before: 0.5, after: 0.5, at: [0, 0], tight: dir === 'out' });
      expect(z.zoom).toBeCloseTo(1.4, 2);
      expect(z.zoomAfter).toBeCloseTo(matchingZoom(dir, 1.4, 0.5, 0.5), 2);
      const off = run(p, [{ op: 'cutZoom', clipId: 'v1', remove: true }]);
      expect(off.clips.map((c) => c.props)).toEqual(p0.clips.map((c) => c.props));
    });
  }

  it('com sobra em volta, o tamanho de antes e o de depois não mudam longe do corte', () => {
    const p0 = filled(1.6);
    const s = evalClipProp(clip(p0, 'v1'), 'scale', 0);
    const p = run(p0, [{ op: 'cutZoom', clipId: 'v1', dir: 'out', zoom: 1.3 }]);
    expect(evalClipProp(clip(p, 'v1'), 'scale', 2)).toBe(s);
    expect(evalClipProp(clip(p, 'v2'), 'scale', 8)).toBeCloseTo(s, 3);
    expect(readCutZoom(clip(p, 'v1'), clip(p, 'v2'))!.tight).toBe(false);
  });

  it('com zoom da cena no mesmo clipe, os dois convivem e mudam separados', () => {
    const p0 = filled(1);
    const s = evalClipProp(clip(p0, 'v1'), 'scale', 0);
    let p = run(p0, [{ op: 'sceneZoom', clipId: 'v1', to: s * 1.2 }, { op: 'cutZoom', clipId: 'v1', zoom: 1.5, before: 0.5, after: 0.5 }]);
    expect(readZoom(clip(p, 'v1'))!.end).toBeCloseTo(5.5 - 1 / p.settings.fps, 2);
    expect(evalClipProp(clip(p, 'v1'), 'scale', 5.5)).toBeCloseTo(s * 1.2, 3);
    expect(evalProp(clip(p, 'v1').props.scale, 6, 1)).toBeCloseTo(s * 1.2 * 1.5, 2);
    p = run(p, [{ op: 'sceneZoom', clipId: 'v1', to: s * 1.4 }]);
    expect(evalProp(clip(p, 'v1').props.scale, 6, 1)).toBeCloseTo(s * 1.4 * 1.5, 2);
    expect(readCutZoom(clip(p, 'v1'), clip(p, 'v2'))!.zoom).toBeCloseTo(1.5, 2);
    p = run(p, [{ op: 'sceneZoom', clipId: 'v1', remove: true }]);
    expect(evalProp(clip(p, 'v1').props.scale, 6, 1)).toBeCloseTo(s * 1.5, 2);
  });
});

describe('faixa preta do arquivo', () => {
  /** Quadro cinza com faixas em cima e embaixo. */
  const frame = (w: number, h: number, top: number, bottom: number, v = 120) => Uint8Array.from({ length: w * h }, (_, i) => (Math.floor(i / w) < top || Math.floor(i / w) >= h - bottom ? 5 : v));

  it('acha as faixas, ignora quadro escuro e não confunde um céu preto com faixa', () => {
    expect(frameBars(frame(100, 200, 20, 20), 100, 200)).toEqual({ l: 0, r: 0, t: 0.1, b: 0.1 });
    expect(frameBars(frame(100, 200, 0, 0, 10), 100, 200)).toBeNull();
    const j = joinBars([frameBars(frame(100, 200, 20, 20), 100, 200), null, frameBars(frame(100, 200, 60, 20), 100, 200)]);
    expect(j.t).toBeCloseTo(0.101, 6);
    expect(j.b).toBeCloseTo(0.101, 6);
    expect(joinBars([frameBars(frame(100, 200, 80, 0), 100, 200)])).toEqual(NO_BARS);
    expect(joinBars([null])).toEqual(NO_BARS);
  });

  it('o limite do Tamanho e o aviso de borda contam a faixa do arquivo', () => {
    // Vídeo deitado preenchendo um quadro em pé.
    const p = filled(1, run(base(), [{ op: 'setCanvas', width: 1080, height: 1920 }]));
    const c = clip(p, 'v1') as VideoClip;
    const s = evalClipProp(c, 'scale', 0);
    expect(zoomLimit(p, c, 1)).toMatchObject({ short: false });
    expect(coverageReport({ ...p }).borders).toHaveLength(0);
    setBarsSource(() => ({ l: 0, r: 0, t: 0.1, b: 0.1 }));
    imageAlphaChanged();
    const z = zoomLimit(p, c, 1)!;
    expect(z).toMatchObject({ short: true, why: 'faixa' });
    expect(z.least).toBeCloseTo(s / 0.8, 2);
    expect(coverageReport({ ...p }).borders[0]?.edges).toEqual(['top', 'bottom']);
    // Inteiro na tela, de propósito: sem aviso.
    const whole = run(p, [{ op: 'setProperty', clipId: 'v1', prop: 'scale', value: 1 }]);
    expect(zoomLimit(whole, clip(whole, 'v1') as VideoClip, 1)).toBeNull();
  });
});
