import { describe, expect, it } from 'vitest';
import { type Clip, type Project, type TitleClip, type VideoClip, projectDuration } from '../src/core/model';
import { snapshotClips, keyframesAt, withEffects } from '../src/core/clipboard';
import { USER_ONLY_OPS } from '../src/core/operations';
import { round } from '../src/core/time';
import { base, clip, fails, run } from './fixtures';

const vids = (p: Project) =>
  p.clips
    .filter((c): c is VideoClip => c.kind === 'video')
    .sort((a, b) => a.start - b.start)
    .map((c) => [c.start, round(c.start + c.duration), round(c.in)]);
const added = (before: Project, after: Project) => after.clips.filter((c) => !before.clips.some((x) => x.id === c.id));

describe('copiar e colar na linha do tempo', () => {
  it('um título colado na agulha fica por cima, com a animação e o estilo, sem empurrar nada', () => {
    const p0 = run(base(), [
      { op: 'animate', clipId: 't1', preset: 'popIn' },
      { op: 'updateClip', clipId: 't1', set: { style: { color: '#ff0000' } } },
    ]);
    const copied = snapshotClips(p0, ['t1']);
    const p = run(p0, [{ op: 'pasteClips', clips: copied, at: 5 }]);
    const [n] = added(p0, p) as TitleClip[];
    expect([n.kind, n.start, n.duration, n.text, n.style.color]).toEqual(['title', 5, 3, 'OLÁ', '#ff0000']);
    expect(n.id).not.toBe('t1');
    const kOld = (clip(p0, 't1') as TitleClip).props.scale.keyframes;
    expect(n.props.scale.keyframes.map((k) => [k.t, k.v])).toEqual(kOld.map((k) => [k.t, k.v]));
    expect(n.props.scale.keyframes.some((k) => kOld.some((o) => o.id === k.id))).toBe(false);
    expect(vids(p)).toEqual(vids(p0));
  });

  it('um vídeo colado no meio de outro abre espaço (divide e empurra tudo depois)', () => {
    const p0 = run(base(), [
      {
        op: 'addClip',
        clip: { kind: 'caption', id: 'c2', text: 'fim', start: 7, duration: 1 },
      },
    ]);
    const copied = snapshotClips(p0, ['v2']);
    const p = run(p0, [{ op: 'pasteClips', clips: copied, at: 2 }]);
    expect(vids(p)).toEqual([
      [0, 2, 0],
      [2, 5, 6],
      [5, 9, 2],
      [9, 12, 6],
    ]);
    expect(clip(p, 'c2').start).toBe(10);
    expect(projectDuration(p)).toBe(12);
  });

  it('recortar e colar: o clipe volta inteiro em outro lugar (Ctrl+X, Ctrl+V)', () => {
    const p0 = run(base(), [{ op: 'setMask', clipId: 't1', template: 'circle' }]);
    const copied = snapshotClips(p0, ['t1', 'c1']);
    const cutP = run(p0, [
      { op: 'removeClip', clipId: 't1' },
      { op: 'removeClip', clipId: 'c1' },
    ]);
    const p = run(cutP, [{ op: 'pasteClips', clips: copied, at: 4 }]);
    const n = added(cutP, p);
    expect(n.map((c) => [c.kind, c.start, c.duration])).toEqual([
      ['title', 4, 3],
      ['caption', 4, 1.2],
    ]);
    expect((n[0] as TitleClip).mask?.shape).toBe('ellipse');
  });

  it('recusa o que não é clipe e é só da pessoa (o Claude não usa)', () => {
    expect(fails(base(), [{ op: 'pasteClips', clips: [{ id: 'x', kind: 'nada' }], at: 0 }])).toMatch(/inválido/);
    expect(
      fails(base(), [
        {
          op: 'pasteClips',
          clips: [{ id: 'x', kind: 'video', mediaId: 'sumiu', start: 0, duration: 1 }],
          at: 0,
        },
      ]),
    ).toMatch(/mídia/);
    expect(fails(base(), [{ op: 'pasteClips', clips: [], at: 0 }])).toMatch(/lista/);
    for (const op of ['pasteClips', 'insertClip', 'pasteEffects', 'insertFreeze'] as const) expect(USER_ONLY_OPS).toContain(op);
  });

  it('colar efeitos: animação (saída no fim), máscara e 3D; o texto, o tempo e o som ficam', () => {
    const p0 = run(base(), [
      {
        op: 'addClip',
        clip: { kind: 'title', id: 't2', text: 'OUTRO', start: 4, duration: 5 },
      },
      { op: 'animate', clipId: 't1', preset: 'enterLeft' },
      { op: 'animate', clipId: 't1', preset: 'fadeOut' },
      { op: 'setMask', clipId: 't1', template: 'rounded' },
    ]);
    const p = run(p0, [{ op: 'pasteEffects', clipId: 't2', from: clip(p0, 't1') }]);
    const t2 = clip(p, 't2') as TitleClip;
    expect([t2.text, t2.start, t2.duration]).toEqual(['OUTRO', 4, 5]);
    expect(t2.mask).toEqual((clip(p0, 't1') as TitleClip).mask);
    // A saída (últimos 0,6 s do t1) continua nos últimos 0,6 s do t2; a entrada fica no começo.
    expect(t2.props.opacity.keyframes.map((k) => round(k.t))).toEqual([4.4, 5]);
    expect(t2.props.x.keyframes[0].t).toBe(0);
  });

  it('colar efeitos entre vídeos leva a cor; sem máscara na origem, a do alvo sai; o rastreio não vai', () => {
    const p0 = run(base(), [
      {
        op: 'setClipColor',
        clipId: 'v1',
        set: { saturation: 40 },
        look: { id: 'frio', amount: 50 },
      },
      { op: 'setMask', clipId: 'v2', template: 'circle' },
      {
        op: 'setKeyframe',
        clipId: 'v1',
        prop: 'x',
        t: 1,
        v: 10,
        group: 'rastreio',
      },
      { op: 'setProperty', clipId: 'v2', prop: 'volume', value: -6 },
    ]);
    const p = run(p0, [{ op: 'pasteEffects', clipId: 'v2', from: clip(p0, 'v1') }]);
    const v2 = clip(p, 'v2') as VideoClip;
    expect(v2.color?.look).toEqual({ id: 'frio', amount: 50 });
    expect(v2.props.saturation.value).toBe(40);
    expect(v2.mask).toBeUndefined();
    expect(v2.props.maskW).toBeUndefined();
    expect(v2.props.x.keyframes).toEqual([]);
    expect(v2.props.volume.value).toBe(-6);
  });

  it('colar efeitos de um título numa legenda leva só o que a legenda tem (opacidade, tamanho e Y)', () => {
    const p0 = run(base(), [{ op: 'animate', clipId: 't1', preset: 'slideUpIn' }]);
    const out = withEffects(clip(p0, 'c1'), clip(p0, 't1')) as Clip;
    expect(Object.keys(out.props).sort()).toEqual(['opacity', 'scale', 'y']);
    expect(out.props.y.keyframes.length).toBeGreaterThan(0);
  });

  it('o ponto de animação copiado guarda valor e curva de cada propriedade naquele instante', () => {
    const p0 = run(base(), [{ op: 'animate', clipId: 't1', preset: 'popIn' }]);
    const t = clip(p0, 't1').props.scale.keyframes[0].t;
    const k = keyframesAt(clip(p0, 't1'), t);
    expect(Object.keys(k)).toContain('scale');
    expect(k.scale.v).toBe(clip(p0, 't1').props.scale.keyframes[0].v);
  });
});
