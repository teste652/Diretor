import { expect, it } from 'vitest';
import { PhoneFiles } from '../src/main/phoneFiles';

const cover = (id: string) => ({ id, at: 1, time: 1, width: 1080, height: 1920, bytes: 1 });

it('guarda as 12 capas mais novas e devolve os arquivos das que saem', () => {
  const f = new PhoneFiles(() => null, () => undefined);
  for (let i = 1; i <= 12; i++) expect(f.addCovers('a', [cover(`c${i}`)])).toEqual([]);
  expect(f.addCovers('a', [cover('c13')])).toEqual(['cover/a/c1.jpg', 'cover/a/c1-p.jpg']);
  expect(f.list('a').covers?.[0]).toEqual({ id: 'c13', at: 1, time: 1, width: 1080, height: 1920 });
});

it('o vídeo em alta abre lugar antes de ir: saem os mais antigos de todos, e a soma cabe no teto', () => {
  let saved: unknown;
  const f = new PhoneFiles(() => null, (all) => void (saved = JSON.parse(JSON.stringify(all))));
  f.addFinal('a', { id: 'fa', version: 1, at: 1, bytes: 40 });
  f.addFinal('b', { id: 'fb', version: 1, at: 2, bytes: 40 });
  f.addFinal('c', { id: 'fc', version: 1, at: 3, bytes: 10 });
  expect(f.makeRoom(100, 5, 5)).toEqual([]);
  expect(f.makeRoom(100, 5, 50, 'c')).toEqual(['final/a/fa.mp4', 'final/b/fb.mp4']);
  expect(f.total()).toBe(10);
  expect(saved).toMatchObject({ a: { finals: [] }, c: { finals: [{ id: 'fc' }] } });
});

it('guarda até 4 vídeos em alta por projeto, exclui um vídeo ou uma capa, e lê a lista de antes, que tinha um só', () => {
  const f = new PhoneFiles(() => ({ a: { covers: [{ ...cover('c1') }], final: { id: 'f0', version: 1, at: 1, bytes: 1 } } }), () => undefined);
  expect(f.list('a').finals?.map((x) => x.id)).toEqual(['f0']);
  for (let i = 1; i <= 3; i++) f.addFinal('a', { id: `f${i}`, version: 1, at: i + 1, bytes: 1, volume: 'original' });
  expect(f.makeRoom(100, 0, 1, 'a')).toEqual(['final/a/f0.mp4']);
  expect(f.remove('a', 'f2')).toEqual(['final/a/f2.mp4']);
  expect(f.remove('a', 'c1')).toEqual(['cover/a/c1.jpg', 'cover/a/c1-p.jpg']);
  expect(f.remove('a', 'c1')).toEqual([]);
  expect(f.list('a')).toEqual({ finals: [expect.objectContaining({ id: 'f3' }), expect.objectContaining({ id: 'f1' })] });
});
