import { describe, expect, it } from 'vitest';
import { createProject, type Project, projectDuration } from '../src/core/model';
import { applyOps, type Op } from '../src/core/operations';
import { quickOps } from '../src/core/phoneQuick';
import { levelOf, soundOf } from '../src/core/phoneSound';
import { phoneLabel } from '../src/core/phoneAsk';
import { cleanPhoneRequest, PHONE_EFFECTS, type PhoneRequest } from '../src/shared/phone';

const ask = (o: Partial<PhoneRequest>): PhoneRequest => ({ id: 'aaaa', at: 1, project: 'bbbb', kind: 'quick', version: 1, ...o });
/** Dois vídeos de 5 s, um título em 6 s e uma música do tamanho do vídeo. */
const sample = (): Project =>
  applyOps(createProject('x', { width: 1080, height: 1920 }), [
    { op: 'addMedia', media: { id: 'v', path: '/v.mp4', name: 'v', duration: 60, width: 1080, height: 1920, hasAudio: true } },
    { op: 'addMedia', media: { id: 'm', path: '/m.mp3', name: 'm', duration: 60, width: 0, height: 0, hasAudio: true } },
    { op: 'addClip', clip: { kind: 'video', id: 'a', mediaId: 'v', start: 0, duration: 5, in: 0 } },
    { op: 'addClip', clip: { kind: 'video', id: 'b', mediaId: 'v', start: 5, duration: 5, in: 20 } },
    { op: 'addClip', clip: { kind: 'title', id: 't', text: 'OI', start: 6, duration: 1 } },
    { op: 'addClip', clip: { kind: 'audio', id: 'music', mediaId: 'm', start: 0, duration: 10 } },
  ] as Op[]).project;
const run = (o: Partial<PhoneRequest>, p = sample()) => {
  const { ops, note } = quickOps(p, ask(o));
  return { p: applyOps(p, ops).project, note };
};
const at = (p: Project, id: string) => p.clips.filter((c) => c.id === id).map((c) => [c.start, c.duration])[0];

describe('cortar e efeitos do celular', () => {
  it('tira o começo e o fim, e a música acaba junto com o vídeo', () => {
    const { p, note } = run({ cuts: [[0, 1], [8, 9.97]] });
    expect(projectDuration(p)).toBeCloseTo(7, 2);
    expect(at(p, 'music')).toEqual([0, 7]);
    expect(at(p, 't')).toEqual([5, 1]);
    expect(note).toBe('Tirei 3,0 s do vídeo.');
  });

  it('tira um pedaço do meio, e o que vem depois encosta', () => {
    const { p } = run({ cuts: [[2, 3.5]] });
    expect(projectDuration(p)).toBeCloseTo(8.5, 2);
    expect(at(p, 't')).toEqual([4.5, 1]);
    expect(p.clips.filter((c) => c.kind === 'video')).toHaveLength(3);
  });

  it('cada efeito pronto entra no vídeo todo ou num trecho', () => {
    for (const e of PHONE_EFFECTS) {
      const { p, note } = run({ fx: { id: e.id } });
      if (e.id === 'zoom') expect(note).toBe('Pus zoom em 1 corte.');
      else expect(p.clips.filter((c) => c.kind === 'effect').map((c) => [c.start, c.duration])).toEqual([[0, 10]]);
    }
    const { p } = run({ cuts: [[0, 2]], fx: { id: 'glitch-leve', from: 4, to: 6 } });
    expect(p.clips.filter((c) => c.kind === 'effect').map((c) => [c.start, c.duration])).toEqual([[2, 2]]);
  });

  it('o zoom pega também os cortes feitos agora', () => expect(run({ cuts: [[2, 3]], fx: { id: 'zoom' } }).note).toBe('Tirei 1,0 s do vídeo. Pus zoom em 2 cortes.'));

  it('não deixa o projeto vazio', () => {
    expect(() => run({ cuts: [[0, 9.9]] })).toThrow(/inteiro/);
    expect(() => run({ fx: { id: 'zoom' } }, applyOps(sample(), [{ op: 'removeClip', clipId: 'b' }]).project)).toThrow(/corte/);
  });

  it('o pedido conferido e o nome da versão', () => {
    const raw = { id: 'aaaa', project: 'bbbb', kind: 'quick', version: 2, cuts: [[0, 1], [3, 2], ['x', 4]], fx: { id: 'vhs-caseira', from: 5, to: 1 } };
    const r = cleanPhoneRequest(raw, 1)!;
    expect(r).toEqual(ask({ version: 2, cuts: [[0, 1]], fx: { id: 'vhs-caseira' } }));
    expect(phoneLabel(r)).toBe('1 corte e Fita VHS');
    expect([cleanPhoneRequest({ ...raw, cuts: [], fx: { id: 'outro' } }, 1), cleanPhoneRequest({ ...raw, version: undefined }, 1)]).toEqual([null, null]);
  });
});

describe('música e volumes pelo celular', () => {
  const song = (p: Project) => soundOf(p)!.music!;
  it('mostra a música e os volumes em números de 0 a 150', () => {
    expect([0, -12, -80].map(levelOf)).toEqual([100, 50, 0]);
    expect(soundOf(sample())).toMatchObject({ video: 100, music: [{ id: 'music', name: 'm', start: 0, duration: 10, from: 0, total: 60 }] });
  });

  it('muda o volume da música e do vídeo, e a tela mostra o que foi pedido', () => {
    const { p, note } = run({ sound: { video: 60, set: [{ id: 'music', level: 25 }] } });
    expect([soundOf(p)!.video, song(p)[0].level]).toEqual([60, 25]);
    expect(note).toBe('O som do vídeo ficou em 60%. m ficou em 25%.');
    const mute = run({ sound: { video: 0, set: [{ id: 'music', level: 0 }] } }).p;
    expect([soundOf(mute)!.video, song(mute)[0].level]).toEqual([0, 0]);
    const back = run({ sound: { video: 100, set: [{ id: 'music', level: 80 }] } }, mute).p;
    expect([soundOf(back)!.video, song(back)[0].level]).toEqual([100, 80]);
  });

  it('a música nova começa no ponto, acaba com o vídeo e some aos poucos; outra sai', () => {
    const p0 = applyOps(sample(), [{ op: 'addMedia', media: { id: 'n', path: '/n.mp3', name: 'nova.mp3', duration: 90, width: 0, height: 0, hasAudio: true } }] as Op[]).project;
    const { ops } = quickOps(p0, ask({ sound: { set: [{ id: 'music', gone: true }], add: [{ link: 'https://x.test/a', start: 4, from: 12, level: 40 }] } }), [{ id: 'n', name: 'nova.mp3', duration: 90 }]);
    const p = applyOps(p0, ops).project;
    expect(song(p)).toEqual([expect.objectContaining({ name: 'nova', start: 4, duration: 6, level: 40, from: 12, total: 90 })]);
    expect(p.clips.find((c) => c.kind === 'audio')).toMatchObject({ fadeOut: 1 });
  });

  it('muda a música de lugar e o trecho que toca, sem passar do vídeo', () => {
    const { p } = run({ sound: { set: [{ id: 'music', start: 3, from: 20 }] } });
    expect(song(p)[0]).toMatchObject({ start: 3, from: 20, duration: 7 });
  });

  it('os cortes do mesmo pedido valem depois do som', () => {
    const { p } = run({ cuts: [[8, 10]], sound: { set: [{ id: 'music', level: 30 }] } });
    expect(song(p)[0]).toMatchObject({ duration: 8, level: 30 });
  });

  it('o pedido de som conferido', () => {
    const raw = { id: 'aaaa', project: 'bbbb', kind: 'quick', version: 1, sound: { video: 999, set: [{ id: 'm', level: 20 }, { id: 'x', level: -3 }, { level: 2 }], add: [{ link: 'file:///etc', start: 1 }, { file: '../a.mp3', start: 1 }, { file: 'f1.mp3', name: 'A', start: 2 }] } };
    const r = cleanPhoneRequest(raw, 1)!;
    expect(r.sound!.add).toEqual([{ file: 'f1.mp3', name: 'A', start: 2, level: 50 }]);
    expect(r.files).toEqual([{ file: 'f1.mp3', name: 'A' }]);
    expect([r.sound!.video, r.sound!.set]).toEqual([undefined, [{ id: 'm', level: 20 }]]);
    expect(cleanPhoneRequest({ ...raw, sound: {} }, 1)).toBeNull();
  });
});
