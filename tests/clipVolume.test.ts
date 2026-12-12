// Volume do pedaço pela barrinha (Propriedades e tela Áudio): o valor no tempo da agulha, o que a onda mostra
// enquanto ela é arrastada e a operação gravada ao soltar.
import { describe, expect, it } from 'vitest';
import { clampVolume, fmtVolume, volumeAt, volumeKeyframeOp, volumeOf, volumeOps, withVolumeAt } from '../src/core/audio/clipVolume';
import { waveGain } from '../src/core/audio/plan';
import { createProject, type MediaClip, type Project } from '../src/core/model';
import { type Op, applyOps } from '../src/core/operations';
import { editorPropsForKind, evalProp } from '../src/core/properties';

function project(ops: Op[] = []): Project {
  return applyOps(createProject(), [
    { op: 'addMedia', media: { id: 'v', path: '/v.mp4', name: 'v', duration: 20, width: 64, height: 64, hasAudio: true } },
    { op: 'addMedia', media: { id: 'mu', path: '/musica.mp3', name: 'música', duration: 60, width: 0, height: 0, hasAudio: true } },
    { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'v', start: 2, duration: 10, in: 0 } },
    { op: 'addClip', clip: { kind: 'audio', id: 'a1', mediaId: 'mu', start: 0, duration: 10, in: 5 } },
    ...ops,
  ]).project;
}
const clipOf = (p: Project, id: string) => p.clips.find((c) => c.id === id) as MediaClip;
/** applyOps recusa (com erro) uma operação inválida: aqui todas têm de passar. */
const apply = (p: Project, ops: Op[]) => applyOps(p, ops).project;

describe('barrinha de Volume do pedaço', () => {
  it('passo de 0,5 dB entre −60 (sem som) e +12; o texto em dB', () => {
    expect(clampVolume(-6.3)).toBe(-6.5);
    expect(clampVolume(-6.2)).toBe(-6);
    expect(clampVolume(-80)).toBe(-60);
    expect(clampVolume(30)).toBe(12);
    expect(fmtVolume(0)).toBe('0,0 dB');
    expect(fmtVolume(-6)).toBe('−6,0 dB');
    expect(fmtVolume(3.5)).toBe('+3,5 dB');
    expect(fmtVolume(-60)).toBe('sem som');
  });

  it('sem pontos: muda o pedaço todo, num passo só', () => {
    const p = project();
    const c = clipOf(p, 'v1');
    expect(volumeAt(volumeOf(c), 3).value).toBe(0);
    const ops = volumeOps(c, 3, -10);
    expect(ops).toEqual([{ op: 'setProperty', clipId: 'v1', prop: 'volume', value: -10 }]);
    const after = clipOf(apply(p, ops), 'v1');
    expect(after.props.volume).toEqual({ value: -10, keyframes: [] });
    // O que a onda mostra durante o arraste é o mesmo que fica gravado.
    expect(withVolumeAt(volumeOf(c), 3, -10)).toEqual(after.props.volume);
  });

  it('com pontos: muda o ponto do tempo da agulha, ou cria um ali (linha reta até os vizinhos)', () => {
    // O ◆ no começo e no fim do pedaço: dois pontos, de 0 dB a −20 dB.
    let p = project();
    p = apply(p, [volumeKeyframeOp(clipOf(p, 'v1'), 0)]);
    p = apply(p, volumeOps(clipOf(p, 'v1'), 0, 0));
    p = apply(p, [volumeKeyframeOp(clipOf(p, 'v1'), 8)]);
    p = apply(p, volumeOps(clipOf(p, 'v1'), 8, -20));
    let ap = volumeOf(clipOf(p, 'v1'));
    expect(ap.keyframes.map((k) => [k.t, k.v, k.ease])).toEqual([
      [0, 0, 'linear'],
      [8, -20, 'linear'],
    ]);
    expect(volumeAt(ap, 4).value).toBeCloseTo(-10, 6);
    expect(volumeAt(ap, 8).keyframe?.v).toBe(-20);

    // A agulha no meio, sem ponto ali: a barrinha cria um ponto nesse tempo.
    const live = withVolumeAt(ap, 4, -30);
    const ops = volumeOps(clipOf(p, 'v1'), 4, -30);
    expect(ops[0]).toMatchObject({ op: 'setKeyframe', prop: 'volume', t: 4, v: -30, ease: 'linear' });
    p = apply(p, ops);
    ap = volumeOf(clipOf(p, 'v1'));
    expect(ap.keyframes.map((k) => [k.t, k.v])).toEqual([
      [0, 0],
      [4, -30],
      [8, -20],
    ]);
    for (const t of [0, 2, 4, 6, 8]) expect(evalProp(live, t, 0)).toBeCloseTo(evalProp(ap, t, 0), 6);

    // Em cima de um ponto: muda só ele (o tempo fica).
    const at8 = ap.keyframes[2];
    p = apply(p, volumeOps(clipOf(p, 'v1'), 8, -6));
    ap = volumeOf(clipOf(p, 'v1'));
    expect(ap.keyframes.length).toBe(3);
    expect(ap.keyframes[2]).toMatchObject({ id: at8.id, t: 8, v: -6 });

    // O ◆ em cima de um ponto o tira.
    const op = volumeKeyframeOp(clipOf(p, 'v1'), 4);
    expect(op.op).toBe('removeKeyframe');
    p = apply(p, [op]);
    expect(volumeOf(clipOf(p, 'v1')).keyframes.map((k) => k.t)).toEqual([0, 8]);
  });

  it('a música também tem a barrinha; a onda encolhe com o volume ao vivo', () => {
    const p = project();
    const m = clipOf(p, 'a1');
    const ops = volumeOps(m, 2, -6);
    const after = apply(p, ops);
    expect(clipOf(after, 'a1').props.volume?.value).toBe(-6);
    // −6 dB ≈ metade da altura da onda (a faixa Música do mixer fica em −12 dB e também encolhe a onda).
    const g0 = waveGain(p, m)(1);
    const live = waveGain(p, m, withVolumeAt(volumeOf(m), 2, -6))(1);
    expect(live / g0).toBeCloseTo(0.501, 2);
  });

  it('a Animação à mão não repete o Volume (ele tem a barrinha em Som)', () => {
    expect(editorPropsForKind('video').map((d) => d.name)).not.toContain('volume');
    expect(editorPropsForKind('audio')).toEqual([]);
  });
});
