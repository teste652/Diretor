import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => tmpdir() }, shell: {} }));
const { PhoneVersions } = await import('../src/main/phoneVersions');
const roots: string[] = [];
let v: InstanceType<typeof PhoneVersions>;
beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), 'versoes-'));
  roots.push(root);
  v = new PhoneVersions(() => root);
});
afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));
const p = (clips: number, more = {}) => ({ name: 'A', revision: clips, clips: Array(clips).fill({}), ...more });

describe('versões guardadas para o celular', () => {
  it('só guarda de novo quando o vídeo muda', () => {
    expect(v.keep('a', p(1), 'um')).toEqual({ n: 1, isNew: true });
    expect(v.keep('a', { ...p(1), revision: 99, name: 'B', tags: [{}] }, 'dois')).toEqual({ n: 1, isNew: false });
    expect(v.read('a', 1)).toMatchObject({ name: 'B' });
    // Um pedido cortado no meio não suja a cópia de antes com as etiquetas dele.
    expect(v.keep('a', { ...p(1), name: 'C' }, 'dois', false)).toEqual({ n: 1, isNew: false });
    expect(v.read('a', 1)).toMatchObject({ name: 'B' });
    expect(v.keep('a', p(2), 'dois')).toEqual({ n: 2, isNew: true });
  });
  it('volta para uma versão sem repetir os números', () => {
    v.keep('a', p(1), 'um');
    v.keep('a', p(2), 'dois');
    v.setCurrent('a', 1);
    expect(v.keep('a', p(1), 'igual')).toEqual({ n: 1, isNew: false });
    expect(v.keep('a', p(3), 'três')).toEqual({ n: 3, isNew: true });
    expect(v.read('a', 9)).toBeNull();
  });
  it('guarda 12 cópias e 4 vídeos por projeto', () => {
    const out: number[] = [];
    for (let i = 1; i <= 15; i++) out.push(...v.videoSent('a', v.keep('a', p(i), `${i}`).n, 10));
    const { versions } = v.list('a');
    expect(versions.map((x) => x.n)).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    expect(versions.filter((x) => x.video).map((x) => x.n)).toEqual([12, 13, 14, 15]);
    expect(out).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(v.read('a', 3)).toBeNull();
  });
  it('a soma dos vídeos não passa do teto: os mais antigos saem, o novo fica', () => {
    const now = vi.spyOn(Date, 'now');
    for (const [i, id] of ['a', 'b', 'c'].entries()) {
      now.mockReturnValue(1000 + i);
      v.videoSent(id, v.keep(id, p(i + 1), 'x').n, 40);
    }
    now.mockRestore();
    expect(v.trim(130, { id: 'c', n: 1 })).toEqual([]);
    expect(v.trim(90, { id: 'a', n: 1 })).toEqual([{ id: 'b', n: 1 }]);
    expect(v.list('b').versions[0].video).toBeUndefined();
    expect(v.list('a').versions[0].video).toBe(true);
  });
  it('a tira só vale com o vídeo na caixa', () => {
    v.videoSent('d', v.keep('d', p(1), 'x').n, 10, 0.5);
    expect(v.list('d').versions[0]).toMatchObject({ video: true, strip: 0.5 });
    v.noVideos(['d']);
    expect(v.list('d').versions[0].strip).toBeUndefined();
  });
});
