import { describe, expect, it } from 'vitest';
import type { Op } from '../src/core/operations';
import { parseProject } from '../src/core/model';
import { neonReach, normalizeNeon } from '../src/core/neon';
import { textOutlineReach } from '../src/core/render';
import { base, fails, run } from './fixtures';

const title = () => base();
const op = (neon: unknown) => [{ op: 'updateClip', clipId: 't1', set: { style: { neon } } }] as Op[];
const set = (p: ReturnType<typeof title>, neon: unknown) => run(p, op(neon));
const styleOf = (p: ReturnType<typeof title>) => (p.clips.find((c) => c.id === 't1') as { style: { neon?: unknown; fontSize: number } }).style;

describe('neon do texto (style.neon)', () => {
  it('aceita só a cor ou os campos; mudar um campo mantém os outros; vazio tira', () => {
    let p = set(title(), '#ff2bd6');
    expect(styleOf(p).neon).toEqual({ color: '#ff2bd6' });
    p = set(p, { power: 150, tube: true });
    expect(styleOf(p).neon).toEqual({ color: '#ff2bd6', power: 150, tube: true });
    p = set(p, '#12e6ff');
    expect(styleOf(p).neon).toEqual({ color: '#12e6ff', power: 150, tube: true });
    p = set(p, { tube: false, power: 100 });
    expect(styleOf(p).neon).toEqual({ color: '#12e6ff' });
    p = set(p, { fill: 'text', unlit: true });
    expect(styleOf(p).neon).toEqual({ color: '#12e6ff', fill: 'text', unlit: true });
    p = set(p, { fill: 'white', unlit: false });
    expect(styleOf(p).neon).toEqual({ color: '#12e6ff' });
    p = set(p, '');
    expect('neon' in styleOf(p)).toBe(false);
  });

  it('recusa cor, campo e número errados', () => {
    for (const bad of [{ color: 'x y z' }, { power: 500 }, { size: 1 }, { tube: 'sim' }, { fill: 'azul' }, { unlit: 1 }, { brilho: 1 }, 12, 'nada de cor!']) expect(fails(title(), op(bad))).toMatch(/neon/);
  });

  it('fica no arquivo e projeto sem neon não ganha o campo', () => {
    const p = set(title(), { color: '#ff7a1a', size: 140 });
    expect(styleOf(parseProject(JSON.parse(JSON.stringify(p))) as never).neon).toEqual({ color: '#ff7a1a', size: 140 });
    expect('neon' in styleOf(parseProject(JSON.parse(JSON.stringify(title()))) as never)).toBe(false);
    expect(normalizeNeon(null)).toBeUndefined();
    expect(normalizeNeon({ power: 9999 })).toMatchObject({ power: 200 });
  });

  it('a folga em volta do texto cresce com o alcance da luz', () => {
    const near = { ...styleOf(title()), neon: { color: '#fff', size: 50 } } as never;
    const far = { ...styleOf(title()), neon: { color: '#fff', size: 200 } } as never;
    expect(neonReach(styleOf(title()) as never)).toBe(0);
    expect(neonReach(far)).toBeGreaterThan(neonReach(near) * 3);
    expect(textOutlineReach(far)).toBeCloseTo(neonReach(far) * styleOf(title()).fontSize, 6);
  });
});
