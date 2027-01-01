import { expect, it } from 'vitest';
import { PhoneFiles } from '../src/main/phoneFiles';

const cover = (id: string) => ({ id, at: 1, time: 1, width: 1080, height: 1920, bytes: 1 });

it('guarda as 12 capas mais novas e devolve os arquivos das que saem', () => {
  const f = new PhoneFiles(() => null, () => undefined);
  for (let i = 1; i <= 12; i++) expect(f.addCovers('a', [cover(`c${i}`)])).toEqual([]);
  expect(f.addCovers('a', [cover('c13')])).toEqual(['cover/a/c1.jpg', 'cover/a/c1-p.jpg']);
  expect(f.list('a').covers?.[0]).toEqual({ id: 'c13', at: 1, time: 1, width: 1080, height: 1920 });
});

it('o vídeo em alta abre lugar antes de ir: sai o do mesmo projeto e depois os mais antigos, e a soma cabe no teto', () => {
  let saved: unknown;
  const f = new PhoneFiles(() => null, (all) => void (saved = JSON.parse(JSON.stringify(all))));
  f.setFinal('a', { id: 'fa', version: 1, at: 1, bytes: 40 });
  f.setFinal('b', { id: 'fb', version: 1, at: 2, bytes: 40 });
  f.setFinal('c', { id: 'fc', version: 1, at: 3, bytes: 10 });
  expect(f.makeRoom(100, 5, 5)).toEqual([]);
  expect(f.makeRoom(100, 5, 50, 'c')).toEqual(['final/c/fc.mp4', 'final/a/fa.mp4']);
  expect(f.total()).toBe(40);
  expect(saved).toMatchObject({ a: { covers: [] }, b: { final: { id: 'fb' } } });
});
