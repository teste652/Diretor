import { describe, expect, it } from 'vitest';
import { type Project, type VideoClip } from '../src/core/model';
import { type VideoFrame, hitTest, hitTestAll, isBackdrop } from '../src/core/render';
import { clip, run, videos } from './fixtures';

// Com zoom na prévia, o esquerdo no vídeo de fundo arrasta a imagem: o fundo é o vídeo da linha de baixo ou o que
// cobre o quadro inteiro; o resto (vídeo menor por cima, texto, forma) continua sendo pego embaixo do mouse.

const ctx = new Proxy({}, { get: (_t, k) => (k === 'measureText' ? (s: string) => ({ width: s.length * 10 }) : () => undefined) }) as unknown as CanvasRenderingContext2D;
// Quadro do vídeo do mesmo tamanho do projeto (1280×720 por padrão): encaixa no quadro inteiro.
const frames = (_c: VideoClip) => ({ width: 1280, height: 720 }) as unknown as VideoFrame;

function scene(): Project {
  return run(videos([['v1', 0, 10, 0]]), [
    { op: 'addClip', clip: { kind: 'video', id: 'v2', mediaId: 'm2', start: 0, duration: 10, in: 0, row: 1 } },
    { op: 'addClip', clip: { kind: 'video', id: 'v3', mediaId: 'm2', start: 0, duration: 10, in: 0, row: 2 } },
    { op: 'setProperty', clipId: 'v3', prop: 'scale', value: 0.3 },
    { op: 'addClip', clip: { kind: 'title', id: 't1', text: 'OI', start: 0, duration: 10 } },
  ]);
}

describe('arrastar a prévia com zoom', () => {
  it('fundo: o vídeo de baixo e o que cobre o quadro inteiro; vídeo pequeno por cima e texto não', () => {
    const p = scene();
    expect(isBackdrop(p, clip(p, 'v1'), 1, frames)).toBe(true);
    expect(isBackdrop(p, clip(p, 'v2'), 1, frames)).toBe(true);
    expect(isBackdrop(p, clip(p, 'v3'), 1, frames)).toBe(false);
    expect(isBackdrop(p, clip(p, 't1'), 1, frames)).toBe(false);
    // Girado, mesmo cobrindo, é uma camada que a pessoa quer pegar.
    const turned = run(p, [{ op: 'setProperty', clipId: 'v2', prop: 'rotZ', value: 10 }]);
    expect(isBackdrop(turned, clip(turned, 'v2'), 1, frames)).toBe(false);
  });

  it('todos os clipes embaixo do ponto, do topo para o fundo; hitTest continua sendo o primeiro', () => {
    const p = scene();
    // Num canto do quadro: só os dois vídeos que cobrem tudo.
    expect(hitTestAll(ctx, p, 1, 20, 20, frames).map((c) => c.id)).toEqual(['v2', 'v1']);
    expect(hitTest(ctx, p, 1, 20, 20, frames)?.id).toBe('v2');
    // No meio: o título e o vídeo pequeno vêm antes dos fundos.
    const mid = hitTestAll(ctx, p, 1, 640, 360, frames).map((c) => c.id);
    expect(mid[mid.length - 2]).toBe('v2');
    expect(mid[mid.length - 1]).toBe('v1');
    expect(mid).toContain('v3');
    expect(mid.find((id) => !isBackdrop(p, clip(p, id), 1, frames))).toBe(mid[0]);
  });
});
