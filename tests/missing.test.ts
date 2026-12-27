import { afterEach, describe, expect, it } from 'vitest';
import { missingFiles, missingIn, placesNearby } from '../src/core/missing';
import { createProject, type MediaItem, type Project } from '../src/core/model';
import { applyOps, type Op } from '../src/core/operations';

const media = (id: string, path: string, over: Partial<MediaItem> = {}): MediaItem => ({ id, path, name: path.split(/[\\/]/).pop()!, duration: 10, width: 1920, height: 1080, hasAudio: true, ...over });
const add = (p: Project, ops: Op[]) => applyOps(p, ops).project;
const base = () =>
  add(createProject('x'), [
    { op: 'addMedia', media: media('v', 'C:\\Downloads\\aula.mp4', { beats: [1, 2], beatForce: [1, 1] }) },
    { op: 'addMedia', media: media('solto', 'C:\\Downloads\\solto.mp4') },
    { op: 'addMedia', media: media('m', 'C:\\Downloads\\musica.mp3', { width: 0, height: 0 }) },
    { op: 'addClip', clip: { kind: 'video', id: 'c1', mediaId: 'v', start: 0, in: 2, duration: 4 } },
  ]);
const file = { path: 'D:\\Vídeos\\aula final.mp4', name: 'aula final.mp4', duration: 10, width: 1280, height: 720, hasAudio: true };

afterEach(() => void missingFiles.note([['C:\\Downloads\\aula.mp4', true], ['C:\\Downloads\\solto.mp4', true]]));

describe('arquivos apagados do computador', () => {
  it('diz o que sumiu e o que voltou, e avisa só quando muda', () => {
    let calls = 0;
    const off = missingFiles.subscribe(() => calls++);
    expect(missingFiles.note([['C:\\Downloads\\aula.mp4', false]])).toEqual({ lost: ['C:\\Downloads\\aula.mp4'], back: [] });
    expect(missingFiles.note([['C:\\Downloads\\aula.mp4', false]])).toEqual({ lost: [], back: [] });
    expect(calls).toBe(1);
    expect(missingFiles.note([['C:\\Downloads\\aula.mp4', true]])).toEqual({ lost: [], back: ['C:\\Downloads\\aula.mp4'] });
    expect(calls).toBe(2);
    off();
  });

  it('lista primeiro os que estão na linha do tempo', () => {
    missingFiles.note([['C:\\Downloads\\aula.mp4', false], ['C:\\Downloads\\solto.mp4', false]]);
    expect(missingIn(base()).map((x) => [x.media.id, x.clips])).toEqual([['v', 1], ['solto', 0]]);
  });

  it('procura os outros na mesma subpasta e ao lado do que a pessoa achou', () => {
    expect(placesNearby('C:\\Vídeo\\a.mp4', 'D:\\Novo\\a.mp4', 'C:\\Vídeo\\sons\\b.mp3')).toEqual(['D:\\Novo\\sons\\b.mp3', 'D:\\Novo\\b.mp3']);
    expect(placesNearby('/x/a.mp4', '/y/a.mp4', '/z/b.mp3')).toEqual(['/y/b.mp3']);
    // Renomeado na mesma pasta: o outro não está em lugar nenhum diferente de onde já se procurou.
    expect(placesNearby('/x/a.mp4', '/x/novo.mp4', '/x/b.mp3')).toEqual([]);
  });
});

describe('relinkMedia', () => {
  it('troca o caminho e mantém o clipe com o corte dele', () => {
    const p = add(base(), [{ op: 'relinkMedia', mediaId: 'v', file }]);
    expect(p.media[0]).toMatchObject({ id: 'v', path: file.path, name: 'aula final.mp4', width: 1280, beats: [1, 2] });
    expect(p.clips[0]).toMatchObject({ mediaId: 'v', in: 2, duration: 4, name: 'aula final.mp4' });
  });

  it('o nome dado pela pessoa continua; outra duração esquece as batidas', () => {
    const q = base();
    q.media[0].name = 'Entrevista';
    const p = add(q, [{ op: 'relinkMedia', mediaId: 'v', file: { ...file, duration: 8 } }]);
    expect(p.media[0].name).toBe('Entrevista');
    expect(p.media[0].beats).toBeUndefined();
    expect(p.media[0].beatForce).toBeUndefined();
  });

  it('recusa um tipo diferente', () => {
    expect(() => add(base(), [{ op: 'relinkMedia', mediaId: 'm', file }])).toThrow(/som/);
    expect(() => add(base(), [{ op: 'relinkMedia', mediaId: 'v', file: { ...file, width: 0, height: 0 } }])).toThrow(/vídeo/);
  });
});
