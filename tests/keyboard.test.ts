import { describe, expect, it } from 'vitest';
import { settle } from '../src/core/attach';
import { snapshotClips } from '../src/core/clipboard';
import { isKeyboard, keyboardHeight, keyboardKeys, type KeyboardNow, keyFor } from '../src/core/keyboard';
import { createProject, parseProject, type Project, type ShapeClip } from '../src/core/model';
import { applyOps, type Op } from '../src/core/operations';
import { evalClipProp } from '../src/core/properties';

const make = (text = 'Oi, Zé 7', more: Op[] = []): Project => {
  const p = createProject();
  p.settings = { width: 1080, height: 1920, fps: 30 };
  return applyOps(p, [
    { op: 'addClip', clip: { kind: 'title', id: 'frase', text, start: 1, duration: 6, textFx: { in: { effect: 'typewriter', rate: 5 } } } },
    { op: 'addPiece', piece: 'teclado', id: 'tec', from: 'frase' },
    ...more,
  ]).project;
};
const kb = (p: Project, id = 'tec') => p.clips.find((c) => c.id === id) as ShapeClip;
const now = (p: Project, t: number, id = 'tec'): KeyboardNow => (settle(p, t).clips.find((c) => c.id === id) as ShapeClip).shape.keyboard!.now!;
/** As teclas apertadas, na ordem. */
const pressed = (p: Project, id = 'tec') => {
  const c = kb(p, id);
  const out: string[] = [];
  let was = '';
  for (let f = 0; f < c.duration * 120; f++) {
    const n = now(p, c.start + f / 120, id);
    const k = n.press ? n.key! : '';
    if (k && k !== was) out.push(k);
    was = k;
  }
  return out;
};

describe('Teclado de celular', () => {
  it('a peça entra embaixo do quadro, ligada ao texto digitado e pelo tempo dele', () => {
    const p = make();
    const c = kb(p);
    expect(c.shape.keyboard!.from).toBe('frase');
    expect([c.start, c.shape.width]).toEqual([1, 1080]);
    expect(c.props.y.value).toBe((1920 - c.shape.height) / 2);
    expect(c.duration).toBeLessThan(6);
    expect(p.clips).toHaveLength(2);
  });
  it('aperta a tecla certa de cada letra, e trocar a frase troca as teclas', () => {
    const p = make();
    expect(pressed(p)).toEqual(['o', 'i', ',', 'espaco', 'z', 'e', 'espaco', '7']);
    const q = applyOps(p, [{ op: 'updateClip', clipId: 'frase', set: { text: 'Aço 😀' } }]).project;
    expect(pressed(q)).toEqual(['a', 'ç', 'o', 'espaco', 'carinha']);
  });
  it('erra, apaga e escreve de novo com as mesmas teclas', () => {
    const p = make('viajar', [{ op: 'textEffect', clipId: 'frase', effect: 'typewriter', rate: 5, typo: { word: 1, text: 'viagar' } } as Op, { op: 'updateClip', clipId: 'tec', set: { duration: 6 } }]);
    expect(pressed(p).join(' ')).toMatch(/^v i a g a r( apagar)+ j a r$/);
  });
  it('a tecla da letra existe em alguma parte, com maiúscula, acento, número e sinal', () => {
    expect(keyFor('Ç')).toEqual({ key: 'ç', layer: 'abc', shift: true });
    expect(keyFor('Ã')).toEqual({ key: 'a', layer: 'abc', shift: true });
    expect(keyFor('€').layer).toBe('mais');
    for (const look of ['iphone', 'android'] as const)
      for (const ch of 'abcçáÉ09?!@€ ') {
        const k = keyFor(ch);
        expect(keyboardKeys(look, k.layer ?? 'abc', false).some((x) => x.id === k.key)).toBe(true);
      }
  });
  it('nenhuma tecla sai do teclado nem passa por cima de outra', () => {
    for (const look of ['iphone', 'android'] as const)
      for (const layer of ['abc', '123', 'mais'] as const) {
        const keys = keyboardKeys(look, layer, false);
        for (const a of keys) {
          expect(a.x >= 0 && a.x + a.w <= 390.01).toBe(true);
          for (const b of keys) if (a !== b) expect(a.x + a.w <= b.x + 0.01 || b.x + b.w <= a.x + 0.01 || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
        }
      }
  });
  it('sobe no começo e desce no fim; dividido, cada pedaço faz a sua parte', () => {
    const p = make();
    const y = (q: Project, id: string, t: number) => evalClipProp(settle(q, t).clips.find((c) => c.id === id)!, 'y', t);
    const c = kb(p);
    const rest = c.props.y.value;
    expect(y(p, 'tec', c.start)).toBeGreaterThan(rest + c.shape.height);
    expect(y(p, 'tec', c.start + 1)).toBe(rest);
    expect(y(p, 'tec', c.start + c.duration - 0.05)).toBeGreaterThan(rest);
    const q = applyOps(p, [{ op: 'splitClip', clipId: 'tec', at: c.start + 1 }]).project;
    const [a, b] = q.clips.filter(isKeyboard);
    expect(y(q, a.id, a.start + a.duration - 0.01)).toBe(rest);
    expect(y(q, b.id, b.start)).toBe(rest);
    expect(y(q, b.id, b.start + b.duration - 0.05)).toBeGreaterThan(rest);
  });
  it('o tema leva o fundo junto; a barra e as cores ficam no arquivo', () => {
    const p = applyOps(make(), [{ op: 'updateClip', clipId: 'tec', set: { shape: { keyboard: { theme: 'dark', bar: ['a', 'b', 'c'], colors: { key: '#112233' } } } } }]).project;
    expect(kb(p).shape.color).toBe('#26272b');
    const back = parseProject(JSON.parse(JSON.stringify(p)));
    expect(kb(back).shape.keyboard).toEqual(kb(p).shape.keyboard);
    expect(kb(back).shape.keyboard!.now).toBeUndefined();
    expect(() => applyOps(p, [{ op: 'updateClip', clipId: 'tec', set: { shape: { keyboard: { look: 'nokia' } } } } as unknown as Op])).toThrow(/look/);
    expect(() => applyOps(p, [{ op: 'updateClip', clipId: 'tec', set: { shape: { keyboard: { from: 'nada' } } } }])).toThrow(/from/);
  });
  it('colado junto com o texto, segue a cópia; sem o texto, fica sem ligação', () => {
    const p = make();
    const q = applyOps(p, [{ op: 'pasteClips', clips: snapshotClips(p, ['frase', 'tec']), at: 20 }]).project;
    const c = q.clips.filter(isKeyboard).find((x) => x.id !== 'tec')!;
    expect(c.shape.keyboard!.from).not.toBe('frase');
    expect(q.clips.some((x) => x.id === c.shape.keyboard!.from)).toBe(true);
    const gone = applyOps(p, [{ op: 'removeClip', clipId: 'frase' }]).project;
    expect(kb(gone).shape.keyboard!.from).toBeUndefined();
  });
  it('trocar para deitado mantém as teclas sem esticar', () => {
    const c = kb(applyOps(make(), [{ op: 'setFormat', width: 1920, height: 1080 }]).project);
    expect(c.shape.height / c.shape.width).toBeCloseTo(keyboardHeight(1080, 'iphone', false) / 1080, 2);
  });
});
