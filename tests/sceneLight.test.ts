import { describe, expect, it } from 'vitest';
import { compactClip } from '../src/core/api';
import { coverageReport } from '../src/core/coverage';
import { findClip, parseProject, type TitleClip } from '../src/core/model';
import { describeOp } from '../src/core/operations';
import { reframeProject } from '../src/core/reframe';
import { drawItemsAt, needsCanvasFrame } from '../src/core/render';
import { rangeKey } from '../src/core/renderCache';
import { applySceneLight, DEFAULT_SCENE_LIGHT } from '../src/core/sceneLight';
import { base, fails, run } from './fixtures';

const title = (p: ReturnType<typeof base>, id = 't1') => findClip(p, id) as TitleClip;

describe('desfoque da camada e luz da cena', () => {
  it('põe, muda só os números mandados, guarda no projeto salvo e tira', () => {
    let p = run(base(), [{ op: 'updateClip', clipId: 't1', set: { blur: 0.9, sceneLight: {} } }]);
    expect(title(p)).toMatchObject({ blur: 0.9, sceneLight: DEFAULT_SCENE_LIGHT });
    const k = rangeKey(p, 0, 3);
    p = run(p, [{ op: 'updateClip', clipId: 't1', set: { sceneLight: { gain: 1.2, radius: 20 } } }]);
    expect(title(p).sceneLight).toEqual({ ...DEFAULT_SCENE_LIGHT, gain: 1.2, radius: 20 });
    expect(rangeKey(p, 0, 3)).not.toBe(k);
    expect(compactClip(title(p), true, p)).toMatchObject({ blur: 0.9, sceneLight: { gain: 1.2 } });
    expect(title(parseProject(JSON.parse(JSON.stringify(p))))).toEqual(title(p));
    expect(needsCanvasFrame(p, 1)).toBe(true);
    p = run(p, [{ op: 'updateClip', clipId: 't1', set: { blur: 0, sceneLight: null } }]);
    expect('blur' in title(p) || 'sceneLight' in title(p)).toBe(false);
    expect(needsCanvasFrame(p, 1)).toBe(false);
    p = run(p, [{ op: 'addClip', clip: { kind: 'title', id: 'n', text: 'N', start: 0, duration: 2, blur: 2, sceneLight: { ambient: 1 } } }]);
    expect(title(p, 'n')).toMatchObject({ blur: 2, sceneLight: { ...DEFAULT_SCENE_LIGHT, ambient: 1 } });
    expect(describeOp({ op: 'updateClip', clipId: 't1', set: { sceneLight: {} } })).toBe('Luz da cena');
  });

  it('recusa o que não vale', () => {
    const p = run(base(), [{ op: 'addClip', clip: { kind: 'shape', id: 's', start: 0, duration: 2, shape: { type: 'rect', width: 10, height: 10, color: '#fff' } } }]);
    expect(fails(p, [{ op: 'updateClip', clipId: 't1', set: { blur: 101 } }])).toMatch(/0 a 100/);
    expect(fails(p, [{ op: 'updateClip', clipId: 's', set: { blur: 1 } }])).toMatch(/shape\.blur/);
    expect(fails(p, [{ op: 'updateClip', clipId: 'v1', set: { sceneLight: {} } }])).toMatch(/título, imagem e forma/);
    expect(fails(p, [{ op: 'updateClip', clipId: 't1', set: { sceneLight: { gain: 9 } } }])).toMatch(/gain vai de 0 a 3/);
    expect(fails(p, [{ op: 'updateClip', clipId: 't1', set: { sceneLight: { luz: 1 } as never } }])).toMatch(/luz não existe/);
  });

  it('a conta: cor × (ambiente + força × brilho) + cor do fundo; sem fundo, a camada fica como é', () => {
    const s = { ambient: 0.4, gain: 0.8, tint: 0.5, radius: 0 };
    const px = new Uint8ClampedArray([200, 100, 0, 128, 200, 100, 0, 255, 9, 9, 9, 0]);
    applySceneLight(px, new Uint8ClampedArray([100, 100, 100, 255, 50, 50, 50, 0, 100, 100, 100, 255]), s);
    const m = 0.4 + (0.8 * 100) / 255;
    expect([...px.slice(0, 4)]).toEqual([200 * m + 50, 100 * m + 50, 50, 128].map(Math.round));
    expect([...px.slice(4)]).toEqual([200, 100, 0, 255, 9, 9, 9, 0]);
  });

  it('no 3D, a camada com luz é desenhada sozinha, na ordem das camadas', () => {
    let p = run(base(), [
      { op: 'addClip', clip: { kind: 'title', id: 't2', text: 'B', start: 0, duration: 3 } },
      { op: 'addClip', clip: { kind: 'title', id: 't3', text: 'C', start: 0, duration: 3 } },
      ...['t1', 't2', 't3'].map((clipId) => ({ op: 'updateClip' as const, clipId, set: { threeD: true } })),
    ]);
    const scenes = () => drawItemsAt(p, 1).flatMap((l) => (l.kind === 'scene' ? [l.clips.map((c) => c.id)] : []));
    expect(scenes()).toEqual([['t1', 't2', 't3']]);
    p = run(p, [{ op: 'updateClip', clipId: 't2', set: { sceneLight: {} } }]);
    expect(scenes()).toEqual([['t1'], ['t2'], ['t3']]);
    expect(needsCanvasFrame(p, 1)).toBe(true);
  });

  it('trocar o formato leva o desfoque e o raio; o vídeo atrás de uma camada com luz não conta como coberto', () => {
    const p = run(base(), [
      { op: 'updateClip', clipId: 't1', set: { blur: 2, sceneLight: { radius: 10 } } },
      { op: 'addClip', clip: { kind: 'shape', id: 's', start: 0, duration: 6, shape: { type: 'rect', width: 4000, height: 4000, color: '#fff' } } },
    ]);
    const { width, height } = p.settings;
    const q = structuredClone(p);
    reframeProject(q, width * 2, height * 2);
    expect(title(q)).toMatchObject({ blur: 4, sceneLight: { ...DEFAULT_SCENE_LIGHT, radius: 20 } });
    expect(coverageReport(p).covered.map((c) => c.clipId)).toEqual(['v1']);
    expect(coverageReport(run(p, [{ op: 'updateClip', clipId: 's', set: { sceneLight: {} } }])).covered).toEqual([]);
  });
});
