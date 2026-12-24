import { describe, expect, it } from 'vitest';
import { SHOWN_SLACK } from '../src/core/time';
import { frameReadyAt, seekExact } from '../src/renderer/video';

/** Um <video> de mentira: buscar põe `seeking`; quem termina a busca é o teste (como o Chromium, com o evento depois). */
class FakeVideo extends EventTarget {
  readyState = 4;
  seeking = false;
  error: MediaError | null = null;
  duration = 12;
  private t = 0;
  get currentTime(): number {
    return this.t;
  }
  set currentTime(v: number) {
    this.t = v;
    this.seeking = true;
  }
  /** A busca termina: `seeking` cai na hora e o 'seeked' vem numa tarefa depois (a fila de eventos do Chromium). */
  finishSeek(): () => void {
    this.seeking = false;
    return () => this.dispatchEvent(new Event('seeked'));
  }
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

describe('seekExact', () => {
  it('não libera o desenho parcial enquanto um dos vídeos ainda está no quadro antigo', () => {
    const lucia = new FakeVideo();
    const background = new FakeVideo();
    lucia.currentTime = 1.0001;
    lucia.finishSeek()();
    background.currentTime = 0.9001;
    background.finishSeek()();
    const ready = () => [lucia, background].every((v) => frameReadyAt(v as unknown as HTMLVideoElement, 1));
    expect(ready()).toBe(false);
    background.currentTime = 1.0001;
    expect(ready()).toBe(false);
    background.finishSeek()();
    expect(ready()).toBe(true);
  });
  it('não termina com o "seeked" atrasado de uma busca anterior: espera a busca dela acabar', async () => {
    const v = new FakeVideo();
    const el = v as unknown as HTMLVideoElement;
    // Mudou o projeto (velocidade 0,5×): a prévia parada busca 0,625 s.
    let firstDone = false;
    void seekExact(el, 0.625).then(() => (firstDone = true));
    // A busca de 0,625 acaba e o 'seeked' dela fica na fila...
    const staleSeeked = v.finishSeek();
    // ...e antes de ele chegar a agulha vai para 2 s: nova busca (1 s do arquivo).
    let secondDone = false;
    void seekExact(el, 1).then(() => (secondDone = true));
    staleSeeked();
    await flush();
    // O vídeo ainda está buscando 1 s: o quadro de agora é o de 0,625, então ninguém desenha ainda.
    expect(v.seeking).toBe(true);
    expect(secondDone).toBe(false);
    expect(firstDone).toBe(false);
    v.finishSeek()();
    await flush();
    expect(secondDone).toBe(true);
    expect(firstDone).toBe(true);
    expect(v.currentTime).toBeCloseTo(1 + SHOWN_SLACK, 6);
  });

  it('uma busca só termina no "seeked" dela', async () => {
    const v = new FakeVideo();
    let done = false;
    void seekExact(v as unknown as HTMLVideoElement, 2).then(() => (done = true));
    await flush();
    expect(done).toBe(false);
    v.finishSeek()();
    await flush();
    expect(done).toBe(true);
  });
  it('a busca mais nova vence a antiga que ainda esperava o arquivo abrir', async () => {
    // Vídeo recém-importado: a busca do tempo 0 espera o loadedmetadata. O readyState sobe antes de o evento sair, e
    // nessa janela entra a busca nova (um clique na linha do tempo), que põe o tempo na hora.
    const v = new FakeVideo();
    v.readyState = 0;
    const old = seekExact(v as unknown as HTMLVideoElement, 0);
    v.readyState = 1;
    const fresh = seekExact(v as unknown as HTMLVideoElement, 31 / 30);
    expect(v.currentTime).toBeCloseTo(31 / 30 + SHOWN_SLACK, 6);
    // O evento acorda a busca antiga: ela não pode levar o vídeo de volta para o começo.
    v.dispatchEvent(new Event('loadedmetadata'));
    await flush();
    expect(v.currentTime).toBeCloseTo(31 / 30 + SHOWN_SLACK, 6);
    v.readyState = 4;
    v.finishSeek()();
    await Promise.all([old, fresh]);
    expect(v.currentTime).toBeCloseTo(31 / 30 + SHOWN_SLACK, 6);
    expect(v.seeking).toBe(false);
  });
});
