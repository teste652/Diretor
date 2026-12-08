import { describe, expect, it } from 'vitest';
import { type Project, type VideoClip, parseProject, projectDuration } from '../src/core/model';
import { applyOps, clampTrimDelta } from '../src/core/operations';
import { compactClip } from '../src/core/api';
import { audibleClips, compileAudioPlan } from '../src/core/audio/plan';
import { isContiguous, mapPlayhead } from '../src/core/pieces';
import { evalClipProp } from '../src/core/properties';
import { sourceTime, videosToShow } from '../src/core/render';
import { rangeSignature } from '../src/core/renderCache';
import { transitionSpans } from '../src/core/transitions';
import { round } from '../src/core/time';
import { base, clip, fails, run } from './fixtures';

const vids = (p: Project) =>
  p.clips
    .filter((c): c is VideoClip => c.kind === 'video')
    .sort((a, b) => a.start - b.start)
    .map((c) => [c.start, round(c.start + c.duration), round(c.in), c.freeze === true]);
const frozen = (p: Project) => p.clips.find((c): c is VideoClip => c.kind === 'video' && c.freeze === true)!;

describe('congelar quadro', () => {
  it('no meio do vídeo: divide, põe 3 s do quadro da agulha e empurra o resto em todas as faixas', () => {
    const p0 = run(base(), [
      {
        op: 'addClip',
        clip: {
          kind: 'caption',
          id: 'c2',
          text: 'depois',
          start: 4,
          duration: 1,
        },
      },
    ]);
    const p = run(p0, [{ op: 'freezeFrame', at: 2 }]);
    expect(vids(p)).toEqual([
      [0, 2, 0, false],
      [2, 5, 2, true],
      [5, 9, 2, false],
      [9, 12, 6, false],
    ]);
    // A legenda que começa depois anda junto; o título que passa pelo ponto fica onde está.
    expect(clip(p, 'c2').start).toBe(7);
    expect([clip(p, 't1').start, clip(p, 't1').duration]).toEqual([0, 3]);
    expect(projectDuration(p)).toBe(12);
    const f = frozen(p);
    expect([f.muted, f.fadeIn, f.fadeOut]).toEqual([true, 0, 0]);
  });

  it('com duração e no vídeo escolhido; recusa fora dele, sem vídeo e com duração absurda', () => {
    const p = run(base(), [{ op: 'freezeFrame', clipId: 'v2', at: 7, duration: 1.5 }]);
    expect(vids(p)).toEqual([
      [0, 6, 0, false],
      [6, 7, 6, false],
      [7, 8.5, 7, true],
      [8.5, 10.5, 7, false],
    ]);
    expect(fails(base(), [{ op: 'freezeFrame', clipId: 'v2', at: 2 }])).toMatch(/não aparece/);
    expect(fails(base(), [{ op: 'freezeFrame', at: 50 }])).toMatch(/Nenhum vídeo/);
    expect(fails(base(), [{ op: 'freezeFrame', at: 1, duration: 0 }])).toMatch(/duration/);
    expect(fails(base(), [{ op: 'freezeFrame', clipId: 't1', at: 1 }])).toMatch(/Só vídeo/);
  });

  it('na borda: o primeiro quadro entra antes do vídeo e o último entra depois', () => {
    const start = run(base(), [{ op: 'freezeFrame', at: 6.01 }]);
    expect(vids(start)).toEqual([
      [0, 6, 0, false],
      [6, 9, 6, true],
      [9, 12, 6, false],
    ]);
    const end = run(base(), [{ op: 'freezeFrame', at: 9 }]);
    expect(vids(end)).toEqual([
      [0, 6, 0, false],
      [6, 9, 6, false],
      [9, 12, round(9 - 1 / 30), true],
    ]);
  });

  it('a imagem fica como estava: a animação vira o valor do instante, a cor e a máscara ficam', () => {
    const p0 = run(base(), [
      {
        op: 'setKeyframe',
        clipId: 'v1',
        prop: 'scale',
        t: 0,
        v: 1,
        ease: 'linear',
      },
      {
        op: 'setKeyframe',
        clipId: 'v1',
        prop: 'scale',
        t: 4,
        v: 2,
        ease: 'linear',
      },
      {
        op: 'setClipColor',
        clipId: 'v1',
        set: { contrast: 30 },
        look: { id: 'cinema', amount: 80 },
      },
      { op: 'setMask', clipId: 'v1', template: 'circle' },
    ]);
    const f = frozen(run(p0, [{ op: 'freezeFrame', at: 2 }]));
    expect(f.props.scale).toEqual({ value: 1.5, keyframes: [] });
    expect(f.props.contrast.value).toBe(30);
    expect(f.color?.look).toEqual({ id: 'cinema', amount: 80 });
    expect(f.mask?.shape).toBe('ellipse');
  });

  it('mostra sempre o mesmo quadro, sem som, e não emenda com o vídeo do lado', () => {
    const p = run(base(), [{ op: 'freezeFrame', at: 2 }]);
    const f = frozen(p);
    expect([sourceTime(f, 2), sourceTime(f, 4.9)]).toEqual([2, 2]);
    const shown = videosToShow(p, 3.5);
    expect(shown.map((x) => [x.clip.id, x.src, x.hold])).toEqual([[f.id, 2, true]]);
    expect(audibleClips(p).some((c) => c.id === f.id)).toBe(false);
    expect(compileAudioPlan(p).segments.some((s) => s.clipId === f.id)).toBe(false);
    const [left, , right] = p.clips.filter((c) => c.kind === 'video').sort((a, b) => a.start - b.start);
    expect(isContiguous(left, f)).toBe(false);
    expect(isContiguous(f, right)).toBe(false);
    expect(compactClip(f, true).freeze).toBe(true);
  });

  it('esticar, aparar e dividir o quadro parado mantém o mesmo quadro (sem limite do arquivo)', () => {
    const p = run(base(), [{ op: 'freezeFrame', at: 2 }]);
    const f = frozen(p);
    // Esticar o fim bem além do arquivo (10 s): vale, e o resto anda junto.
    expect(clampTrimDelta(p, f, 'end', 30)).toBe(30);
    const long = run(p, [{ op: 'trimClip', clipId: f.id, edge: 'end', delta: 30 }]);
    expect([frozen(long).duration, frozen(long).in]).toEqual([33, 2]);
    expect(projectDuration(long)).toBe(42);
    const trimmed = run(p, [{ op: 'trimClip', clipId: f.id, edge: 'start', delta: 1 }]);
    expect([frozen(trimmed).in, frozen(trimmed).duration]).toEqual([2, 2]);
    const split = run(p, [{ op: 'splitClip', clipId: f.id, at: 3, newId: 'fz2' }]);
    expect((clip(split, 'fz2') as VideoClip).in).toBe(2);
  });

  it('a transição do fim do vídeo passa para o quadro parado; a de antes chega nele', () => {
    const p0 = run(base(), [{ op: 'setTransition', clipId: 'v1', type: 'dissolve', duration: 1 }]);
    const end = run(p0, [{ op: 'freezeFrame', clipId: 'v1', at: 6 }]);
    expect((clip(end, 'v1') as VideoClip).transitionOut).toBeUndefined();
    expect(frozen(end).transitionOut?.type).toBe('dissolve');
    expect(transitionSpans(end).map((s) => [s.a.id, s.b.id, s.holdA])).toEqual([[frozen(end).id, 'v2', 0]]);
    const start = run(p0, [{ op: 'freezeFrame', clipId: 'v2', at: 6 }]);
    expect(transitionSpans(start).map((s) => [s.a.id, s.b.id, s.holdB])).toEqual([['v1', frozen(start).id, 0]]);
  });

  it('salva e abre; o cache de render muda; a agulha do Antes/Depois acha o quadro parado', () => {
    const p = run(base(), [{ op: 'freezeFrame', at: 2 }]);
    const again = parseProject(JSON.parse(JSON.stringify(p)));
    expect(frozen(again).freeze).toBe(true);
    const f = frozen(p);
    const unfrozen = {
      ...p,
      clips: p.clips.map((c) => (c.id === f.id ? { ...c, freeze: undefined } : c)),
    } as Project;
    expect(rangeSignature(p, 2, 5)).not.toBe(rangeSignature(unfrozen, 2, 5));
    expect(mapPlayhead(p, p, 3.2)).toBe(3.2);
  });

  it('com a faixa travada, recusa; desfazer pelo histórico é uma etapa só (applyOps aplica tudo junto)', () => {
    const locked = run(base(), [
      { op: 'updateTrack', trackId: 'trk_text', set: { locked: true } },
      {
        op: 'addClip',
        clip: { kind: 'caption', id: 'c9', text: 'x', start: 8, duration: 1 },
      },
    ]);
    const r = applyOps(locked, [{ op: 'freezeFrame', at: 2 }]);
    expect(r.applied.map((o) => o.op)).toEqual(['insertFreeze', 'splitClip', 'shiftClips']);
    const textLocked = run(base(), [
      {
        op: 'addClip',
        clip: { kind: 'title', id: 't9', text: 'x', start: 8, duration: 1 },
      },
      { op: 'updateTrack', trackId: 'trk_text', set: { locked: true } },
    ]);
    expect(fails(textLocked, [{ op: 'freezeFrame', at: 2 }])).toMatch(/travada/);
  });

  it('o valor animado é o do instante exato', () => {
    const p0 = run(base(), [
      {
        op: 'setKeyframe',
        clipId: 'v1',
        prop: 'x',
        t: 1,
        v: 0,
        ease: 'linear',
      },
      {
        op: 'setKeyframe',
        clipId: 'v1',
        prop: 'x',
        t: 3,
        v: 100,
        ease: 'linear',
      },
    ]);
    const f = frozen(run(p0, [{ op: 'freezeFrame', at: 2.5 }]));
    expect(f.props.x.value).toBe(evalClipProp(clip(p0, 'v1'), 'x', 2.5));
  });
});
