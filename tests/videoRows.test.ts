// Vídeo por cima de vídeo: a faixa Vídeo tem linhas. A de baixo (0) é a principal; cada linha acima é desenhada por
// cima, não faz emenda com as outras e, ao aparar ou mudar a velocidade, não empurra nada.
import { describe, expect, it } from 'vitest';
import { type Project, type VideoClip, createProject, parseProject } from '../src/core/model';
import { type Op, applyOps, validateOp } from '../src/core/operations';
import { drawItemsAt, visibleClipsAt } from '../src/core/render';
import { partnerOf, videoSeams } from '../src/core/transitions';
import { freezeTarget } from '../src/core/freeze';
import { freeVideoRow, plannedMove, plannedMoveOps, videoRowCount } from '../src/core/videoRows';
import { deleteOps } from '../src/renderer/timelineLogic';

function project(ops: Op[] = []): Project {
  return applyOps(createProject(), [
    { op: 'addMedia', media: { id: 'a', path: '/a.mp4', name: 'a', duration: 30, width: 64, height: 64, hasAudio: true } },
    { op: 'addMedia', media: { id: 'b', path: '/b.mp4', name: 'b', duration: 30, width: 64, height: 64, hasAudio: true } },
    { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'a', start: 0, duration: 10 } },
    { op: 'addClip', clip: { kind: 'video', id: 'v2', mediaId: 'a', start: 10, duration: 10, in: 10 } },
    ...ops,
  ]).project;
}
const vid = (p: Project, id: string) => p.clips.find((c) => c.id === id) as VideoClip;
const ids = (list: { id: string }[]) => list.map((c) => c.id);

describe('vídeo por cima de vídeo', () => {
  it('o vídeo da linha de cima é desenhado por cima, mesmo vindo antes na lista', () => {
    // "top" entra antes de v1 na lista do projeto, mas está na linha 1.
    const p = applyOps(createProject(), [
      { op: 'addMedia', media: { id: 'a', path: '/a.mp4', name: 'a', duration: 30, width: 64, height: 64, hasAudio: true } },
      { op: 'addClip', clip: { kind: 'video', id: 'top', mediaId: 'a', start: 2, duration: 4, row: 1 } },
      { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'a', start: 0, duration: 10 } },
    ]).project;
    expect(ids(visibleClipsAt(p, 3))).toEqual(['v1', 'top']);
    expect(drawItemsAt(p, 3).map((l) => (l.kind === 'clip' ? l.clip.id : l.kind))).toEqual(['v1', 'top']);
    // Fora do pedaço dele, só o de baixo.
    expect(ids(visibleClipsAt(p, 8))).toEqual(['v1']);
    // O congelar usa o de cima (é o que aparece).
    expect(freezeTarget(p, 3)?.id).toBe('top');
  });

  it('vídeos de linhas diferentes não fazem emenda (nem transição) entre si', () => {
    const p = project([{ op: 'addClip', clip: { kind: 'video', id: 'up', mediaId: 'b', start: 20, duration: 5, row: 1 } }]);
    expect(partnerOf(p, vid(p, 'v1'))?.id).toBe('v2');
    // v2 termina em 20 e "up" começa em 20, mas na linha de cima.
    expect(partnerOf(p, vid(p, 'v2'))).toBeUndefined();
    expect(videoSeams(p).map((s) => [s.a.id, s.b.id])).toEqual([['v1', 'v2']]);
    // Na mesma linha de cima, dois vídeos seguidos fazem emenda entre eles.
    const q = applyOps(p, [{ op: 'addClip', clip: { kind: 'video', id: 'up2', mediaId: 'b', start: 25, duration: 3, row: 1 } }]).project;
    expect(partnerOf(q, vid(q, 'up'))?.id).toBe('up2');
  });

  it('aparar ou acelerar o vídeo de cima não empurra nada; o de baixo continua empurrando', () => {
    const p = project([
      { op: 'addClip', clip: { kind: 'video', id: 'up', mediaId: 'b', start: 2, duration: 5, row: 1 } },
      { op: 'addClip', clip: { kind: 'caption', id: 'c1', start: 15, duration: 2, text: 'oi' } },
    ]);
    const trimmed = applyOps(p, [{ op: 'trimClip', clipId: 'up', edge: 'end', delta: -2 }]).project;
    expect(vid(trimmed, 'up').duration).toBe(3);
    expect(vid(trimmed, 'v2').start).toBe(10);
    expect(trimmed.clips.find((c) => c.id === 'c1')!.start).toBe(15);
    const fast = applyOps(p, [{ op: 'updateClip', clipId: 'up', set: { speed: 2 } }]).project;
    expect(vid(fast, 'up').duration).toBe(2.5);
    expect(vid(fast, 'v2').start).toBe(10);
    // O da linha de baixo: aparar o fim puxa o que vem depois (ripple de sempre).
    const main = applyOps(p, [{ op: 'trimClip', clipId: 'v1', edge: 'end', delta: -2 }]).project;
    expect(vid(main, 'v2').start).toBe(8);
    expect(main.clips.find((c) => c.id === 'c1')!.start).toBe(13);
  });

  it('a linha fica guardada no projeto, passa para os pedaços ao dividir e volta para a de baixo com row 0', () => {
    let p = project([{ op: 'addClip', clip: { kind: 'video', id: 'up', mediaId: 'b', start: 2, duration: 6, row: 2 } }]);
    const back = parseProject(JSON.parse(JSON.stringify(p)));
    expect(vid(back, 'up').row).toBe(2);
    expect(vid(back, 'v1').row).toBeUndefined();
    p = applyOps(p, [{ op: 'splitClip', clipId: 'up', at: 4, newId: 'up-b' }]).project;
    expect(vid(p, 'up-b').row).toBe(2);
    p = applyOps(p, [{ op: 'updateClip', clipId: 'up', set: { row: 0 } }]).project;
    expect('row' in vid(p, 'up')).toBe(false);
  });

  it('row só vale para vídeo e de 0 a 8', () => {
    const p = project();
    expect(validateOp(p, { op: 'updateClip', clipId: 'v1', set: { row: 1 } })).toEqual([]);
    expect(validateOp(p, { op: 'updateClip', clipId: 'v1', set: { row: 9 } })[0]?.code).toBe('invalid_param');
    expect(validateOp(p, { op: 'updateClip', clipId: 'v1', set: { row: 1.5 } })[0]?.code).toBe('invalid_param');
    const q = applyOps(p, [{ op: 'addClip', clip: { kind: 'caption', id: 'c1', start: 0, duration: 2, text: 'oi' } }]).project;
    expect(validateOp(q, { op: 'updateClip', clipId: 'c1', set: { row: 1 } })[0]?.code).toBe('invalid_param');
    // Um número estranho no arquivo não quebra o projeto: o vídeo volta para a linha de baixo.
    const raw = JSON.parse(JSON.stringify(p));
    raw.clips[0].row = 'alto';
    expect(vid(parseProject(raw), 'v1').row).toBeUndefined();
  });

  it('soltar um vídeo em cima de outro o leva para a primeira linha livre acima; colado no outro, fica na mesma linha', () => {
    const p = project([{ op: 'addMedia', media: { id: 'c', path: '/c.mp4', name: 'c', duration: 30, width: 64, height: 64, hasAudio: true } }]);
    const q = applyOps(p, [{ op: 'addClip', clip: { kind: 'video', id: 'v3', mediaId: 'c', start: 20, duration: 4 } }]).project;
    // v3 arrastado 15 s para trás: cai em cima de v1 e v2 (5 a 9 s) → linha 1.
    const plan = plannedMove(q, new Set(['v3']), -15, 0);
    expect(plan.get('v3')).toEqual({ start: 5, row: 1 });
    const moved = applyOps(q, plannedMoveOps(q, plan)).project;
    expect(vid(moved, 'v3')).toMatchObject({ start: 5, row: 1 });
    expect(videoRowCount(moved.clips)).toBe(2);
    // Mais um em cima do mesmo pedaço: linha 2.
    expect(freeVideoRow(moved.clips, 6, 2, 1)).toBe(2);
    // Colado depois de v2 (começa em 20): continua na linha de baixo.
    expect(plannedMove(q, new Set(['v3']), 0, 0).get('v3')).toEqual({ start: 20, row: 0 });
    // Arrastado uma linha para baixo, volta para a linha de baixo se ela estiver livre ali.
    const down = plannedMove(moved, new Set(['v3']), 15, -1);
    expect(down.get('v3')).toEqual({ start: 20, row: 0 });
    // Para cima no máximo uma linha nova acima das que existem.
    expect(plannedMove(q, new Set(['v3']), 0, 5).get('v3')).toEqual({ start: 20, row: 1 });
  });

  it('apagar o vídeo de cima tira só ele (o que vem depois não anda)', () => {
    const p = project([{ op: 'addClip', clip: { kind: 'video', id: 'up', mediaId: 'b', start: 22, duration: 3, row: 1 } }]);
    expect(deleteOps(p, ['up'])).toEqual([{ op: 'removeClip', clipId: 'up' }]);
  });
});
