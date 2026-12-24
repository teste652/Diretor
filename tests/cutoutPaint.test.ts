import { describe, expect, it } from 'vitest';
import { normalizePaint, paintAt, paintOn, type PaintStroke } from '../src/core/cutoutPaint';
import { maskItems } from '../src/core/mask';
import { solveStore } from '../src/core/glue';
import { createProject, type Project, type VideoClip } from '../src/core/model';
import { applyOps, type Op, OpValidationError } from '../src/core/operations';

const W = 1080;
const base = (): Project =>
  applyOps(
    { ...createProject('t', { width: W, height: 1920, fps: 30 }), media: [{ id: 'm', path: '/v.mp4', name: 'v.mp4', duration: 10, width: 1920, height: 1080, hasAudio: false }] } as Project,
    [
      { op: 'addClip', clip: { kind: 'video', id: 'v', mediaId: 'm', start: 1, in: 2, duration: 4 } },
      { op: 'updateClip', clipId: 'v', set: { cutout: true } },
      { op: 'setProperty', clipId: 'v', prop: 'scale', value: 2 },
    ] as Op[],
  ).project;
const run = (p: Project, ops: unknown[]) => applyOps(p, ops as Op[]).project;
const strokes = (p: Project): PaintStroke[] => (p.clips.find((c) => c.id === 'v') as VideoClip).cutoutPaint ?? [];
const put = (extra = {}) => ({ op: 'paintCutout', clipId: 'v', mode: 'person', points: [[540, 960], [756, 960]], time: 2, size: 54, ...extra });

describe('pincel do recorte automático', () => {
  it('guarda o traço em larguras do vídeo e tempo do arquivo: o zoom de agora não importa depois', () => {
    const p = run(base(), [put()]);
    const [s] = strokes(p);
    // O vídeo está com 2160 px de largura na tela.
    expect(s.pts).toEqual([[0, 0], [0.1, 0]]);
    expect(s.size).toBeCloseTo(0.025, 5);
    expect(s.src).toBeCloseTo(3, 4);
    expect(paintOn(s, 0) && paintOn(s, 9)).toBe(true);
    expect(normalizePaint(JSON.parse(JSON.stringify(strokes(p))))).toEqual(strokes(p));
  });

  it('de/até, mudar um traço e apagar', () => {
    let p = run(base(), [put({ from: 2, to: 3 }), put({ mode: 'back' })]);
    const [a, b] = strokes(p);
    expect([a.from, a.to, b.mode]).toEqual([3, 4, 'back']);
    expect(paintOn(a, 2.9)).toBe(false);
    p = run(p, [{ op: 'paintCutout', clipId: 'v', id: a.id, mode: 'back', size: 108, to: null }]);
    expect(strokes(p)[0]).toMatchObject({ id: a.id, mode: 'back', size: 0.05, from: 3 });
    expect(strokes(p)[0].to).toBeUndefined();
    p = run(p, [{ op: 'paintCutout', clipId: 'v', id: a.id, remove: true }]);
    expect(strokes(p).map((s) => s.id)).toEqual([b.id]);
    expect(strokes(run(p, [{ op: 'paintCutout', clipId: 'v', remove: true }]))).toEqual([]);
  });

  it('segue o pedaço (lugar, tamanho e giro) a partir do quadro pintado e para onde o caminho acaba', () => {
    const t = Array.from({ length: 61 }, (_, i) => 2 + i / 30);
    // Anda 0,1 largura por segundo e cresce 10% por segundo, contado do quadro 2 s.
    const m = t.map((v) => {
      const k = 1 + 0.1 * (v - 2);
      return [k, 0, 0, 0.1 * (v - 2), 0, k, 0, 0, 0, 0, 0, 1];
    });
    solveStore.set('sg', { id: 'sg', mediaId: 'm', kind: 'surface', t, m, focal: 1, t0: 2, miss: 0, orbit: 0, points: [] });
    const p = run(base(), [put({ solveId: 'sg' })]);
    const [s] = strokes(p);
    expect([s.from, s.to]).toEqual([2, 4]);
    expect(paintAt(s, 3).pts[0][0]).toBeCloseTo(0, 5);
    // Em 4 s o vídeo andou 0,2 e cresceu 1,2 (contra 0,1 e 1,1 no quadro pintado).
    const far = paintAt(s, 4);
    expect(far.k).toBeCloseTo(1.2 / 1.1, 4);
    expect(far.pts[0][0]).toBeCloseTo((-0.1 / 1.1) * 1.2 + 0.2, 4);
    expect(paintOn(s, 4.2)).toBe(false);
    expect(strokes(run(p, [{ op: 'paintCutout', clipId: 'v', id: s.id, solveId: null }]))[0].path).toBeUndefined();
  });

  it('só uma cor debaixo do traço: guarda, muda, tira e recusa cor errada', () => {
    let p = run(base(), [put({ pick: { color: '#1A2B3C' } })]);
    const id = strokes(p)[0].id;
    expect(strokes(p)[0].pick).toEqual({ color: '#1a2b3c', tol: 25 });
    expect(normalizePaint(JSON.parse(JSON.stringify(strokes(p))))).toEqual(strokes(p));
    p = run(p, [{ op: 'paintCutout', clipId: 'v', id, pick: { color: '#1a2b3c', tol: 60 } }]);
    expect(strokes(p)[0].pick?.tol).toBe(60);
    expect(() => run(p, [{ op: 'paintCutout', clipId: 'v', id, pick: { color: 'azul' } }])).toThrow(/pick deve ser/);
    expect(strokes(run(p, [{ op: 'paintCutout', clipId: 'v', id, pick: null }]))[0].pick).toBeUndefined();
  });

  it('o retoque por contorno vale em qualquer máscara, não só na primeira', () => {
    const pts = [{ x: -10, y: -10 }, { x: 10, y: -10 }, { x: 0, y: 10 }];
    let p = base();
    for (const [index, retouch] of ['add', 'subtract', 'intersect'].entries()) p = run(p, [{ op: 'setMask', clipId: 'v', index, points: pts, retouch }]);
    expect(maskItems((p.clips[0] as VideoClip).mask).map((m) => m.retouch)).toEqual(['add', 'subtract', 'intersect']);
  });

  it('erros dizem o que falta', () => {
    const bad = (op: unknown, q = base()) => {
      try {
        run(q, [op]);
      } catch (e) {
        return (e as OpValidationError).errors.map((x) => x.message).join(' ');
      }
      return '';
    };
    expect(bad({ op: 'paintCutout', clipId: 'v', points: [[1, 1]] })).toMatch(/Falta mode/);
    expect(bad(put({ solveId: 'nada' }))).toMatch(/track_point/);
    expect(bad(put({ id: 'x' }))).toMatch(/Não há traço/);
    expect(bad(put(), run(base(), [{ op: 'updateClip', clipId: 'v', set: { cutout: false } }]))).toMatch(/recorte automático/);
    expect(bad(put({ size: 0 }))).toMatch(/size/);
  });
});
