import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { orCancel, PrepCancelled, PrepStalled, prepStep } from '../src/core/prepWatch';

const never = () => new Promise<never>(() => undefined);
/** Como a promessa acabou até agora. */
function watch<T>(p: Promise<T>) {
  const at: { end?: 'ok' | 'erro'; value?: T; error?: unknown } = {};
  p.then(
    (value) => Object.assign(at, { end: 'ok', value }),
    (error) => Object.assign(at, { end: 'erro', error }),
  );
  return at;
}

describe('A vigia do preparo da exportação', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] }));
  afterEach(() => void vi.useRealTimers());

  it('uma etapa que termina devolve o que ela fez e não deixa relógio ligado', async () => {
    expect(await prepStep('abrir os vídeos', new AbortController().signal, async () => 7)).toBe(7);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('sem avançar, para em 60 s dizendo a etapa e o arquivo', async () => {
    const at = watch(prepStep('abrir as imagens', new AbortController().signal, never, () => ({ mark: 'a', file: 'C:\\fotos\\mapa.png' })));
    await vi.advanceTimersByTimeAsync(59_000);
    expect(at.end).toBeUndefined();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(at.error).toBeInstanceOf(PrepStalled);
    const e = at.error as PrepStalled;
    expect([e.stage, e.file, e.seconds]).toEqual(['abrir as imagens', 'C:\\fotos\\mapa.png', 60]);
    expect(e.message).toContain('60 segundos sem avançar na etapa “abrir as imagens”, no arquivo “mapa.png”');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('avançando, pode levar muito mais de 60 s; a mensagem diz o arquivo em que parou de verdade', async () => {
    let n = 0;
    const at = watch(prepStep('recortar a pessoa', new AbortController().signal, never, () => ({ mark: n, file: `${n}.mp4` })));
    for (let i = 0; i < 20; i++) {
      await vi.advanceTimersByTimeAsync(50_000);
      n++;
    }
    expect(at.end).toBeUndefined();
    await vi.advanceTimersByTimeAsync(62_000);
    expect((at.error as PrepStalled).file).toBe('20.mp4');
  });

  it('cancelar solta na hora, mesmo com a etapa presa', async () => {
    const ac = new AbortController();
    const at = watch(prepStep('abrir as imagens', ac.signal, never));
    await vi.advanceTimersByTimeAsync(1_000);
    ac.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(at.error).toBeInstanceOf(PrepCancelled);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('já cancelada, a etapa nem começa', async () => {
    const ac = new AbortController();
    ac.abort();
    const work = vi.fn(never);
    await expect(prepStep('abrir os vídeos', ac.signal, work)).rejects.toBeInstanceOf(PrepCancelled);
    expect(work).not.toHaveBeenCalled();
  });

  it('o computador dormiu uma hora: um passo só do relógio não vira parada', async () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const at = watch(prepStep('abrir os vídeos', new AbortController().signal, never));
    now = 3_600_000;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(at.end).toBeUndefined();
    vi.restoreAllMocks();
  });

  it('o erro da etapa passa como está; orCancel não muda quem termina antes', async () => {
    await expect(prepStep('abrir os vídeos', new AbortController().signal, () => Promise.reject(new Error('x')))).rejects.toThrow('x');
    expect(await orCancel(Promise.resolve(3), new AbortController().signal)).toBe(3);
  });
});
