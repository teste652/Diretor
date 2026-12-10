import { describe, expect, it } from 'vitest';
import { zoomKeyAction } from '../src/shared/zoomKeys';

/** Uma tecla como o before-input-event do Electron entrega (Ctrl apertado, salvo indicação). */
const press = (key: string, extra: Partial<{ type: string; alt: boolean; control: boolean; meta: boolean }> = {}) => ({
  type: 'keyDown',
  key,
  control: true,
  ...extra,
});

describe('zoomKeyAction', () => {
  it('Ctrl com −, + e = é zoom da linha do tempo', () => {
    expect(zoomKeyAction(press('-'))).toBe('out');
    expect(zoomKeyAction(press('+'))).toBe('in');
    // Em muitos teclados o + fica no Shift+=; sem o Shift, chega como '='.
    expect(zoomKeyAction(press('='))).toBe('in');
  });

  it('Ctrl+0 volta a página ao tamanho normal', () => {
    expect(zoomKeyAction(press('0'))).toBe('reset');
  });

  it('no macOS vale o Cmd', () => {
    expect(zoomKeyAction(press('-', { control: false, meta: true }))).toBe('out');
  });

  it('teclas de verdade chegam como rawKeyDown: contam como apertar', () => {
    expect(zoomKeyAction(press('-', { type: 'rawKeyDown' }))).toBe('out');
  });

  it('soltar a tecla não repete a ação', () => {
    expect(zoomKeyAction(press('-', { type: 'keyUp' }))).toBe(null);
  });

  it('sem Ctrl nem Cmd a tecla é do editor (− e + sozinhos já dão zoom lá)', () => {
    expect(zoomKeyAction(press('-', { control: false }))).toBe(null);
    expect(zoomKeyAction(press('0', { control: false }))).toBe(null);
  });

  it('com Alt não intercepta: no Windows, o AltGr chega como Ctrl+Alt e digita caracteres', () => {
    expect(zoomKeyAction(press('-', { alt: true }))).toBe(null);
    expect(zoomKeyAction(press('0', { alt: true }))).toBe(null);
  });

  it('outras teclas com Ctrl não são de zoom', () => {
    expect(zoomKeyAction(press('z'))).toBe(null);
    expect(zoomKeyAction(press('1'))).toBe(null);
  });
});
