import { describe, expect, it } from 'vitest';
import { clampZoom, MAX_ZOOM, NO_ZOOM, panBy, zoomAt, zoomKeyOf, zoomTransform } from '../src/renderer/frameZoom';

const key = (k: string, extra: Partial<KeyboardEvent> = {}) => ({ key: k, code: '', ctrlKey: false, metaKey: false, altKey: false, ...extra });

describe('zoom dentro do quadro', () => {
  it('o ponto debaixo do cursor fica parado ao aproximar', () => {
    // Cursor a 25% da largura e 75% da altura: o que estava ali continua ali.
    const z = zoomAt(NO_ZOOM, 2, 0.25, 0.75);
    expect(z.s).toBe(2);
    expect((0.25 - z.x) / z.s).toBeCloseTo(0.25);
    expect((0.75 - z.y) / z.s).toBeCloseTo(0.75);
  });

  it('nunca menor que o quadro inteiro nem maior que o máximo', () => {
    expect(zoomAt(NO_ZOOM, 0.5)).toEqual(NO_ZOOM);
    expect(zoomAt({ s: 2, x: -0.5, y: -0.5 }, 0.1)).toEqual(NO_ZOOM);
    expect(zoomAt(NO_ZOOM, 100).s).toBe(MAX_ZOOM);
  });

  it('a imagem sempre cobre o quadro: arrastar para fora para na borda', () => {
    const z = zoomAt(NO_ZOOM, 3);
    expect(panBy(z, 5, 5)).toMatchObject({ x: 0, y: 0 });
    expect(panBy(z, -5, -5)).toMatchObject({ x: -2, y: -2 });
    expect(clampZoom({ s: 2, x: 0.3, y: -1.4 })).toEqual({ s: 2, x: 0, y: -1 });
  });

  it('sem zoom, arrastar não mexe e não há transform', () => {
    expect(panBy(NO_ZOOM, 0.3, 0.3)).toEqual(NO_ZOOM);
    expect(zoomTransform(NO_ZOOM)).toBeUndefined();
    expect(zoomTransform({ s: 2, x: -0.5, y: -0.25 })).toBe('translate(-50.000%, -25.000%) scale(2.0000)');
  });

  it('afastar volta pelo mesmo caminho (o quadro inteiro de novo)', () => {
    const z = zoomAt(zoomAt(NO_ZOOM, 1.5, 0.2, 0.8), 1 / 1.5, 0.2, 0.8);
    expect(z).toEqual(NO_ZOOM);
  });

  it('teclas: + (ou =) aproxima, − afasta, 0 volta ao inteiro', () => {
    expect(zoomKeyOf(key('+'))).toBe('in');
    expect(zoomKeyOf(key('='))).toBe('in');
    expect(zoomKeyOf(key('', { code: 'NumpadAdd' }))).toBe('in');
    expect(zoomKeyOf(key('-'))).toBe('out');
    expect(zoomKeyOf(key('0'))).toBe('reset');
    expect(zoomKeyOf(key('a'))).toBeNull();
    // Ctrl+0 é do Diretor (volta a página ao tamanho normal); AltGr digita caracteres.
    expect(zoomKeyOf(key('0', { ctrlKey: true }))).toBeNull();
    expect(zoomKeyOf(key('+', { altKey: true }))).toBeNull();
  });
});
