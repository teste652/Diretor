import { describe, expect, it } from 'vitest';
import { editorOwnsKey } from '../src/shared/menuKeys';

/** Uma tecla como o before-input-event do Electron entrega (Ctrl apertado, salvo indicação). */
const press = (key: string, extra: Partial<{ type: string; code: string; alt: boolean; shift: boolean; control: boolean }> = {}) => ({
  type: 'keyDown',
  key,
  control: true,
  ...extra,
});

describe('editorOwnsKey (Ctrl+Q e Ctrl+W não fecham a janela)', () => {
  it('Ctrl+Q e Ctrl+W são do editor: o menu não fecha a janela nem sai do app', () => {
    expect(editorOwnsKey(press('q'))).toBe(true);
    expect(editorOwnsKey(press('w'))).toBe(true);
    expect(editorOwnsKey(press('W'))).toBe(true);
    expect(editorOwnsKey(press('w', { type: 'rawKeyDown' }))).toBe(true);
    // Pela posição da tecla, mesmo que o teclado mande outra letra.
    expect(editorOwnsKey(press('a', { code: 'KeyQ' }))).toBe(true);
  });
  it('o resto continua com o menu (Ctrl+R, Ctrl+Shift+I, sem Ctrl, com Alt ou Shift, soltar a tecla)', () => {
    expect(editorOwnsKey(press('r'))).toBe(false);
    expect(editorOwnsKey(press('i', { shift: true }))).toBe(false);
    expect(editorOwnsKey(press('w', { control: false }))).toBe(false);
    expect(editorOwnsKey(press('w', { alt: true }))).toBe(false);
    expect(editorOwnsKey(press('w', { shift: true }))).toBe(false);
    expect(editorOwnsKey(press('w', { type: 'keyUp' }))).toBe(false);
  });
});
