import { describe, expect, it } from 'vitest';
import { keysText, parseKeys } from '../src/core/keyText';
import { clip, fails, run, videos } from './fixtures';

describe('pontos de animação em texto', () => {
  it('lê CSV, planilha, vírgula decimal e JSON', () => {
    const want = [[0, 10], [0.5, 20.25]];
    expect(parseKeys('0,10\n0.5,20.25')).toEqual(want);
    expect(parseKeys('tempo;valor\n0;10\n0,5;20,25')).toEqual(want);
    expect(parseKeys('0\t10\r\n0,5\t20,25\r\n')).toEqual(want);
    expect(parseKeys('0.5 20.25\n0 10')).toEqual(want);
    expect(parseKeys('[[0,10],[0.5,20.25]]')).toEqual(want);
    expect(parseKeys('[{"t":0,"v":10},{"t":0.5,"v":20.25}]')).toEqual(want);
  });
  it('recusa o que não é lista de pontos', () => {
    for (const t of ['', 'olá mundo', '1,2\nabc', '[1,2', '[]']) expect(parseKeys(t)).toBeNull();
  });
  it('vai e volta', () => {
    expect(parseKeys(keysText([{ t: 0, v: -3 }, { t: 1 / 3, v: 0.5 }]))).toEqual([[0, -3], [0.3333, 0.5]]);
  });
});

describe('setKeyframes e swapMedia', () => {
  const p = () => videos([['v1', 0, 10, 8]]);
  it('troca os pontos da propriedade de uma vez; fora do limite, recusa', () => {
    const a = run(p(), [{ op: 'setKeyframe', clipId: 'v1', prop: 'x', t: 5, v: 9 }, { op: 'setKeyframes', clipId: 'v1', prop: 'x', keys: [[0, 0], [1, 50], [2, 20]] }]);
    expect(clip(a, 'v1').props.x.keyframes.map((k) => [k.t, k.v, k.ease])).toEqual([[0, 0, 'linear'], [1, 50, 'linear'], [2, 20, 'linear']]);
    expect(clip(run(a, [{ op: 'setKeyframes', clipId: 'v1', prop: 'x', keys: [[3, 1]], replace: false }]), 'v1').props.x.keyframes).toHaveLength(4);
    expect(fails(p(), [{ op: 'setKeyframes', clipId: 'v1', prop: 'x', keys: [[0, 0], [11, 1]] }])).toMatch(/entre 0 e 10/);
  });
  it('mantém keyframes e máscara e cabe no arquivo novo', () => {
    let q = run(p(), [
      { op: 'addMedia', media: { id: 'curto', path: '/v/c.mp4', name: 'c.mp4', duration: 6, width: 64, height: 64, hasAudio: true } },
      { op: 'addMedia', media: { id: 'foto', path: '/v/f.png', name: 'f.png', duration: 0, width: 64, height: 64, hasAudio: false, still: true } },
      { op: 'setKeyframes', clipId: 'v1', prop: 'scale', keys: [[0, 1], [4, 2]] },
      { op: 'setMask', clipId: 'v1', shape: 'ellipse' },
    ]);
    const same = clip(run(q, [{ op: 'swapMedia', clipId: 'v1', mediaId: 'm2' }]), 'v1');
    expect(same).toMatchObject({ mediaId: 'm2', name: 'b.mp4', in: 8, duration: 10 });
    q = run(q, [{ op: 'swapMedia', clipId: 'v1', mediaId: 'curto' }]);
    expect(clip(q, 'v1')).toMatchObject({ mediaId: 'curto', in: 0, duration: 6, mask: { shape: 'ellipse' } });
    expect(clip(q, 'v1').props.scale.keyframes.map((k) => k.v)).toEqual([1, 2]);
    expect(fails(q, [{ op: 'swapMedia', clipId: 'v1', mediaId: 'foto' }])).toMatch(/vídeo por outro vídeo/);
  });
});
