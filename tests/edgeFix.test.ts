import { describe, expect, it } from 'vitest';
import { FIX_PUSHES, fixHelps, pickPush, planFix, type SpotBlob, spots } from '../src/core/edgeFix';
import { applyOps, type Op } from '../src/core/operations';
import { createProject } from '../src/core/model';
import { run } from './fixtures';

const blob = (kind: SpotBlob['kind'], x: number, y: number, px: number, w = 20, h = 6): SpotBlob => ({ kind, x, y, w, h, px });

function person() {
  const p = applyOps(createProject(), [
    { op: 'addMedia', media: { id: 'm1', path: '/v/a.mp4', name: 'a.mp4', duration: 10, width: 1920, height: 1080, hasAudio: false } },
    { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', start: 2, duration: 6 } },
    { op: 'setMask', clipId: 'v1', points: [[-20, -20], [20, -20], [20, 20], [-20, 20]], set: {} } as Op,
  ]).project;
  const c = p.clips.find((x) => x.id === 'v1') as { mask?: object };
  return run(p, [{ op: 'updateClip', clipId: 'v1', set: { mask: { ...c.mask, person: true } } } as Op]);
}

describe('Corrigir a pior mancha', () => {
  it('segue a mancha de um quadro para o outro (também com um buraco curto) e põe a que mais aparece primeiro', () => {
    const frames = Array.from({ length: 20 }, (_, i) => ({
      t: i / 30,
      blobs: [...(i >= 4 && i <= 12 && i !== 8 ? [blob('vao', 100 + i * 5, 50, 10 + (i === 10 ? 9 : 0))] : []), ...(i === 15 ? [blob('invasao', 400, 300, 60)] : [])],
    }));
    const s = spots(frames);
    expect(s.map((x) => [x.kind, x.frames, x.px])).toEqual([
      ['vao', 8, 89],
      ['invasao', 1, 60],
    ]);
    expect(s[0]).toMatchObject({ from: 4 / 30, to: 12 / 30, t: 10 / 30, box: { x: 150, y: 50 } });
  });

  it('monta o traço na borda, no tempo e do tamanho da mancha: vão encolhe a máscara, letra sobre a pessoa cresce', () => {
    const p = person();
    const { width: W, height: H, fps } = p.settings;
    // Onde o meio do lado de cima da máscara (−20% de altura) aparece na tela.
    const at = (kind: SpotBlob['kind']) => spots([3, 3 + 1 / fps].map((t) => ({ t, blobs: [blob(kind, W / 2 - 10, H / 2 - (0.2 * W * 9) / 16 - 3, 30)] })))[0];
    const vao = planFix(p, 'v1', at('vao'), 'e1');
    if ('error' in vao) throw new Error(vao.error);
    expect(vao.tries.map((x) => x.push)).toEqual(FIX_PUSHES.map((x) => -x));
    const e = (run(p, vao.tries[2].ops).clips.find((x) => x.id === 'v1') as { mask?: { edits?: Record<string, number>[] } }).mask!.edits![0];
    expect(e.at).toBeCloseTo(0.5, 1);
    expect(e.push).toBe(-1.5);
    expect(e.span).toBe(10);
    expect(e.from).toBeCloseTo(1 - 0.5 / fps, 2);
    expect(e.to).toBeCloseTo(1 + 1.5 / fps, 2);
    const over = planFix(p, 'v1', at('invasao'), 'e1');
    if ('error' in over) throw new Error(over.error);
    expect(over.tries[0].push).toBe(FIX_PUSHES[0]);
  });

  it('longe da borda ou sem contorno por pontos: diz o motivo; só vale quando melhora de verdade', () => {
    const p = person();
    const s = spots([{ t: 3, blobs: [blob('vao', 2, 2, 30)] }])[0];
    expect(planFix(p, 'v1', s, 'e1')).toEqual({ error: 'Esta mancha está longe da borda da máscara: corrija a forma ali.' });
    expect(planFix(p, 'nada', s, 'e1')).toHaveProperty('error');
    // 4 px tira 88 de 90: fica com ela, sem ir até 6 px por mais 2 px de mancha.
    expect(pickPush(100, [90, 60, 12, 10, 40].map((px) => ({ px })))).toBe(2);
    expect([fixHelps(100, 95), fixHelps(100, 80), fixHelps(6, 3)]).toEqual([false, true, false]);
  });
});
