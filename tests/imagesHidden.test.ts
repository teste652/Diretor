// A imagem fica pronta depois do `onload`, sem depender do `decode()`: com a janela minimizada ou escondida o Chromium
// não responde a ele, e a exportação ficava em 0% para sempre.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const doc = Object.assign(new EventTarget(), { hidden: false });
let decodes: 'nunca' | 'na hora' = 'nunca';
class FakeImage {
  naturalWidth = 640;
  naturalHeight = 360;
  crossOrigin = '';
  decoding = '';
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(_: string) {
    queueMicrotask(() => this.onload?.());
  }
  decode = () => (decodes === 'nunca' ? new Promise<void>(() => undefined) : Promise.resolve());
}

describe('Imagem pronta com a janela escondida', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('document', doc);
    vi.stubGlobal('Image', FakeImage);
    doc.hidden = false;
    decodes = 'nunca';
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  /** Pede a imagem e conta em quantos ms ela ficou pronta (null: não ficou em 10 s). */
  async function readyIn(path: string, during?: () => void): Promise<number | null> {
    const { imagePool } = await import('../src/renderer/images');
    let got: unknown = null;
    void imagePool.probe(path).then((r) => (got = r));
    for (let ms = 0; ms <= 10_000; ms += 100) {
      await vi.advanceTimersByTimeAsync(ms ? 100 : 0);
      if (got) return expect(got).toEqual({ width: 640, height: 360 }), ms;
      if (ms === 100) during?.();
    }
    return null;
  }

  it('escondida: na hora', async () => {
    doc.hidden = true;
    expect(await readyIn('/a.png')).toBe(0);
  });
  it('à vista, com o decode() que não responde: no máximo meio segundo', async () => {
    expect(await readyIn('/b.png')).toBe(500);
  });
  it('minimizada no meio da espera: na hora', async () => {
    expect(
      await readyIn('/c.png', () => {
        doc.hidden = true;
        doc.dispatchEvent(new Event('visibilitychange'));
      }),
    ).toBe(200);
  });
  it('à vista, com o decode() respondendo: como antes', async () => {
    decodes = 'na hora';
    expect(await readyIn('/d.png')).toBe(0);
  });
});
