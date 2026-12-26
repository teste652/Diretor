import { describe, expect, it } from 'vitest';
import { BACKGROUNDS, backgroundDuration, shapeMoves } from '../src/core/backgrounds';
import { type Clip, createProject, findClip, parseProject, type Project } from '../src/core/model';
import { applyOps, describeOp, type Op } from '../src/core/operations';
import { isActiveAt } from '../src/core/render';
import { costOf, rangeKey } from '../src/core/renderCache';
import { coverageReport } from '../src/core/coverage';
import { layerGroups } from '../src/core/layers';
import { layersAt } from '../src/core/transitions';
import {
  effectsFor,
  fxDuration,
  fxSpans,
  type GlyphInfo,
  mergeTextFx,
  needsBackdrop,
  normalizeTextFx,
  splitTextFx,
  TEXT_EFFECTS,
  type TextFx,
  textFxFrame,
} from '../src/core/textFx';
import { setWords } from '../src/core/words';
import { base, clip, fails, run } from './fixtures';

const TEXT = 'OLA MUNDO';
const N = 8; // letras sem os espaços

/** As letras de TEXT como a conta recebe (posições inventadas, uma ao lado da outra). */
function glyphs(): GlyphInfo[] {
  const out: GlyphInfo[] = [];
  let i = 0;
  let word = 0;
  for (const ch of TEXT) {
    if (ch === ' ') {
      word++;
      continue;
    }
    out.push({ i, n: N, word, words: 2, ch, x: (i - N / 2) * 40, y: 0 });
    i++;
  }
  return out;
}

const fxClip = (textFx: TextFx, duration = 4) => ({ id: 'ttl_a', duration, textFx });
const visible = (fx: TextFx, local: number, duration = 4) => {
  const fr = textFxFrame(fxClip(fx, duration), local, N, 100);
  if (!fr) return N;
  return glyphs().filter((g) => (fr.glyph(g)?.alpha ?? 0) > 0.01).length;
};

describe('escrever em luz, revelar na diagonal e o tempo apagado', () => {
  const at = (fx: TextFx, local: number, i = 0) => textFxFrame(fxClip(fx, 20), local, N, 100)!.glyph(glyphs()[i]);
  it('a linha dá a volta em cada letra na vez dela e, no fim, a letra acende', () => {
    const fx: TextFx = { in: { effect: 'neonWrite', gap: 0.5, each: 1 } };
    expect(fxDuration(fx.in!, N)).toBeCloseTo(1 + 0.5 * 7);
    expect(at(fx, 0.4)).toMatchObject({ light: 0, trace: { a: 1 } });
    expect(at(fx, 0.4)!.trace!.p).toBeCloseTo(0.5);
    expect(at(fx, 0.95)!.light).toBeGreaterThan(0.9);
    expect(at(fx, 1.2)!.trace).toBeUndefined();
    // A segunda letra espera a vez dela.
    expect(at(fx, 0.4, 1)).toMatchObject({ light: 0 });
    expect(at(fx, 0.4, 1)!.trace).toBeUndefined();
    expect(textFxFrame(fxClip(fx), 0.4, N, 100)).toMatchObject({ dims: true, trace: { thick: 4.5, dot: true } });
  });
  it('esperar: apagado antes, e o tempo do efeito não muda', () => {
    const fx: TextFx = { in: { effect: 'neonOn', wait: 2 } };
    expect(fxDuration(fx.in!, N)).toBeCloseTo(3.1);
    expect(textFxFrame(fxClip(fx, 8), 1.9, N, 100)!.light).toBe(0);
    expect(textFxFrame(fxClip(fx, 8), 2.14, N, 100)!.light).toBe(1);
    expect(textFxFrame(fxClip(fx, 8), 3.2, N, 100)).toBeNull();
    // Num clipe curto, a espera encolhe junto com a entrada.
    expect(textFxFrame(fxClip(fx, 1.55), 0.95, N, 100)!.light).toBe(0);
    expect(textFxFrame(fxClip(fx, 1.55), 1.07, N, 100)!.light).toBe(1);
  });
  it('surgir letra a letra: sem opção, a conta de sempre; com o tempo de cada letra, um por um', () => {
    expect(fxDuration({ effect: 'letterFade' }, N)).toBe(1);
    const fx: TextFx = { in: { effect: 'letterFade', gap: 0.5, each: 0.2 } };
    expect(fxDuration(fx.in!, N)).toBeCloseTo(0.2 + 3.5);
    expect(visible(fx, 1.1)).toBe(3);
    expect(at(fx, 0.1)).toMatchObject({ dx: 0, dy: 0 });
  });
  it('revelar na diagonal: letras subindo e a borda atravessando; cada opção só no efeito dela', () => {
    const fr = textFxFrame(fxClip({ in: { effect: 'diagonalReveal', angle: 45, edge: 80 } }), 0.4, N, 100)!;
    expect(fr.sweep).toMatchObject({ angle: 45, edge: 80, back: false });
    expect(fr.sweep!.p).toBeGreaterThan(0.2);
    expect(normalizeTextFx({ in: { effect: 'diagonalReveal', angle: 200, wait: 3, dot: false } })).toEqual({ in: { effect: 'diagonalReveal', angle: 90 } });
    expect(normalizeTextFx({ in: { effect: 'neonWrite', dot: false, thick: 6, angle: 3 } })).toEqual({ in: { effect: 'neonWrite', dot: false, thick: 6 } });
    const p = base();
    expect(fails(p, [{ op: 'textEffect', clipId: 't1', effect: 'neonOn', angle: 3 }])).toMatch(/angle vale só em diagonalReveal/);
    expect(fails(p, [{ op: 'textEffect', clipId: 't1', effect: 'neonWrite', wait: 99 }])).toMatch(/wait vai de 0 a 20/);
    expect(clip(run(p, [{ op: 'textEffect', clipId: 't1', effect: 'neonWrite', wait: 1, colors: ['#ff0000'] }]), 't1')).toMatchObject({ textFx: { in: { effect: 'neonWrite', wait: 1, colors: ['#ff0000'] } } });
  });
});

describe('efeitos de texto: as contas de cada quadro', () => {
  it('digitando mostra uma letra de cada vez, com o cursor logo depois da última', () => {
    const fx: TextFx = { in: { effect: 'typewriter' } };
    const d = fxDuration(fx.in!, N);
    expect(d).toBeCloseTo(0.48, 5); // 0,06 s por letra
    expect(visible(fx, 0)).toBe(0);
    expect(visible(fx, d * 0.5)).toBe(4);
    expect(visible(fx, d - 0.001)).toBe(N - 1);
    const fr = textFxFrame(fxClip(fx), d * 0.5, N, 100)!;
    expect(fr.cursor).toEqual({ after: 3, on: true });
    // Depois de digitar, o cursor ainda pisca um pouco e depois o texto volta ao caminho comum.
    expect(textFxFrame(fxClip(fx), d + 0.2, N, 100)?.cursor).toBeTruthy();
    expect(textFxFrame(fxClip(fx), d + 1.5, N, 100)).toBeNull();
  });

  it('hacker troca as letras por outras e termina formando a palavra', () => {
    const fx: TextFx = { in: { effect: 'decode' } };
    const early = textFxFrame(fxClip(fx), 0.35, N, 100)!;
    const swapped = glyphs().filter((g) => {
      const r = early.glyph(g);
      return r && r.ch !== undefined && r.ch !== g.ch;
    });
    expect(swapped.length).toBeGreaterThan(N / 2);
    const late = textFxFrame(fxClip(fx), 1.19, N, 100)!;
    const settled = glyphs().filter((g) => {
      const r = late.glyph(g);
      return r && (r.ch === undefined || r.ch === g.ch);
    });
    expect(settled.length).toBeGreaterThanOrEqual(N - 1);
  });

  it('as letras aparecem uma depois da outra (surgir letra a letra) e somem na saída', () => {
    const fadeIn: TextFx = { in: { effect: 'letterFade' } };
    const fr = textFxFrame(fxClip(fadeIn), 0.3, N, 100)!;
    const [first, , , , , , , last] = glyphs().map((g) => fr.glyph(g)?.alpha ?? 0);
    expect(first).toBeGreaterThan(last);
    // Apagando: no fim do clipe não sobra letra.
    const back: TextFx = { out: { effect: 'backspace' } };
    expect(visible(back, 3.999)).toBeLessThanOrEqual(1);
    expect(visible(back, 3.9)).toBeLessThan(N / 2);
    expect(visible(back, 1)).toBe(N);
  });

  it('é sempre igual para o mesmo instante (prévia e exportação batem)', () => {
    for (const d of TEXT_EFFECTS) {
      const fx: TextFx = { [d.slot]: { effect: d.id } };
      for (const t of [0.05, 0.4, 1.3, 2.2, 3.7]) {
        const a = textFxFrame(fxClip(fx), t, N, 80);
        const b = textFxFrame(fxClip(fx), t, N, 80);
        expect(a?.key).toBe(b?.key);
        expect(glyphs().map((g) => a?.glyph(g))).toEqual(glyphs().map((g) => b?.glyph(g)));
      }
    }
  });

  it('o glitch pisca: separa as cores e corta faixas em alguns quadros, não em todos', () => {
    const fx: TextFx = { loop: { effect: 'glitch' } };
    const frames = Array.from({ length: 60 }, (_, i) => textFxFrame(fxClip(fx), i / 30, N, 100)!);
    const hits = frames.filter((f) => f.glitch && (f.glitch.split > 0.002 || f.glitch.slices.some((s) => s[2] !== 0)));
    expect(hits.length).toBeGreaterThan(3);
    expect(hits.length).toBeLessThan(60);
  });

  it('entrada e saída encolhem juntas num texto curto demais', () => {
    const fx: TextFx = { in: { effect: 'decode' }, out: { effect: 'encode' } };
    const { inDur, outDur } = fxSpans(fx, 1, N);
    expect(inDur + outDur).toBeCloseTo(1, 5);
    expect(inDur / outDur).toBeCloseTo(1.2 / 1, 5);
  });

  it('juntar mudanças: o mesmo efeito guarda as opções, outro efeito começa do zero, null tira', () => {
    const cur: TextFx = { in: { effect: 'typewriter', duration: 2 }, look: { effect: 'holo', colors: ['#ff0000', '#00ff00'] } };
    expect(mergeTextFx(cur, { in: { effect: 'typewriter', amount: 2 } })!.in).toEqual({ effect: 'typewriter', duration: 2, amount: 2 });
    expect(mergeTextFx(cur, { in: { effect: 'decode' } })!.in).toEqual({ effect: 'decode' });
    expect(mergeTextFx(cur, { look: null })).toEqual({ in: { effect: 'typewriter', duration: 2 } });
    expect(mergeTextFx({ in: { effect: 'decode' } }, { in: null })).toBeNull();
  });

  it('lendo do disco: efeito no lugar errado, desconhecido ou fora dos limites é corrigido', () => {
    expect(normalizeTextFx({ in: { effect: 'glitch' }, loop: { effect: 'glitch', amount: 99 }, out: { effect: 'xyz' } })).toEqual({ loop: { effect: 'glitch', amount: 3 } });
    expect(normalizeTextFx({})).toBeNull();
    expect(normalizeTextFx({ in: { effect: 'blurIn', duration: -1, colors: [1, '#fff'] } })).toEqual({ in: { effect: 'blurIn', duration: 0.1, colors: ['#fff'] } });
  });

  it('dividir: a entrada fica no pedaço da esquerda, a saída no da direita, o resto nos dois', () => {
    const fx: TextFx = { in: { effect: 'typewriter' }, loop: { effect: 'wave' }, out: { effect: 'backspace' }, look: { effect: 'chrome' } };
    const { left, right } = splitTextFx(fx);
    expect(Object.keys(left!).sort()).toEqual(['in', 'look', 'loop']);
    expect(Object.keys(right!).sort()).toEqual(['look', 'loop', 'out']);
  });

  it('vidro, vazado e negativo avisam que precisam ver o que está atrás', () => {
    expect(needsBackdrop({ look: { effect: 'glass' } })).toBe(true);
    expect(needsBackdrop({ look: { effect: 'cutout' } })).toBe(true);
    expect(needsBackdrop({ look: { effect: 'invert' } })).toBe(true);
    expect(needsBackdrop({ look: { effect: 'holo' } })).toBe(false);
    expect(needsBackdrop({ in: { effect: 'typewriter' } })).toBe(false);
  });

  it('vídeo na letra e cor transparente: ajustes com o padrão, guardados só quando mudam e animáveis', () => {
    const p = run(base(), [{ op: 'textEffect', clipId: 't1', effect: 'videoFill' }]);
    const at = (q: Project, local: number) => textFxFrame(clip(q, 't1') as Extract<Clip, { kind: 'title' }>, local, 4, 100)!.look!;
    expect(needsBackdrop((clip(p, 't1') as Extract<Clip, { kind: 'title' }>).textFx)).toBe(true);
    expect(at(p, 0).fill).toMatchObject({ zoom: 0.7, x: 0.2, y: 0.2, spread: 0.4, shadow: 0.75 });
    expect(Object.keys(clip(p, 't1').props)).not.toContain('fillZoom');
    const moved = run(p, [
      { op: 'setKeyframe', clipId: 't1', prop: 'fillX', t: 0, v: 0, ease: 'linear' },
      { op: 'setKeyframe', clipId: 't1', prop: 'fillX', t: 2, v: 100, ease: 'linear' },
    ]);
    expect(at(moved, 1).fill!.x).toBeCloseTo(0.5);
    expect(rangeKey(moved, 0, 3)).not.toBe(rangeKey(p, 0, 3));
    const tint = run(p, [{ op: 'textEffect', clipId: 't1', effect: 'tint' }, { op: 'setProperty', clipId: 't1', prop: 'tintSee', value: 40 }]);
    expect(at(tint, 0)).toMatchObject({ id: 'tint', see: 0.4 });
    expect(at(tint, 0).fill).toBeUndefined();
  });

  it('cada efeito tem a simulação (a situação de edição) que deu origem a ele', () => {
    expect(TEXT_EFFECTS.length).toBeGreaterThanOrEqual(30);
    for (const d of TEXT_EFFECTS) {
      expect(d.label.length).toBeGreaterThan(2);
      expect(d.scenario.length).toBeGreaterThan(20);
    }
    for (const slot of ['in', 'loop', 'out', 'look'] as const) expect(effectsFor(slot).length).toBeGreaterThanOrEqual(6);
  });
});

describe('efeitos de texto: a operação textEffect', () => {
  it('põe, troca as opções e tira, no título e na legenda', () => {
    let p = base();
    p = run(p, [{ op: 'textEffect', clipId: 't1', effect: 'typewriter' }]);
    expect(clip(p, 't1')).toMatchObject({ textFx: { in: { effect: 'typewriter' } } });
    p = run(p, [
      { op: 'textEffect', clipId: 't1', effect: 'glitch', amount: 1.5 },
      { op: 'textEffect', clipId: 't1', effect: 'holo', colors: ['#ff00aa', '#00ffee'] },
      { op: 'textEffect', clipId: 'c1', effect: 'letterBounce', duration: 0.5 },
    ]);
    expect(clip(p, 't1')).toMatchObject({ textFx: { in: { effect: 'typewriter' }, loop: { effect: 'glitch', amount: 1.5 }, look: { effect: 'holo', colors: ['#ff00aa', '#00ffee'] } } });
    expect(clip(p, 'c1')).toMatchObject({ textFx: { in: { effect: 'letterBounce', duration: 0.5 } } });
    p = run(p, [{ op: 'textEffect', clipId: 't1', effect: null, slot: 'loop' }]);
    expect((clip(p, 't1') as { textFx?: TextFx }).textFx?.loop).toBeUndefined();
    p = run(p, [{ op: 'textEffect', clipId: 't1', effect: null }]);
    expect((clip(p, 't1') as { textFx?: TextFx }).textFx).toBeUndefined();
  });

  it('recusa o que não faz sentido, explicando', () => {
    const p = base();
    expect(fails(p, [{ op: 'textEffect', clipId: 'v1', effect: 'glitch' }])).toMatch(/título e legenda/);
    expect(fails(p, [{ op: 'textEffect', clipId: 't1', effect: 'nada' }])).toMatch(/typewriter/);
    expect(fails(p, [{ op: 'textEffect', clipId: 't1', effect: 'glitch', slot: 'in' }])).toMatch(/loop/);
    expect(fails(p, [{ op: 'textEffect', clipId: 't1', effect: 'typewriter', duration: 99 }])).toBeTruthy();
    expect(fails(p, [{ op: 'textEffect', clipId: 't1', effect: null, duration: 1 }])).toMatch(/só o slot/);
    expect(fails(p, [{ op: 'addClip', clip: { kind: 'title', text: 'x', start: 0, duration: 1, behind: true } }])).toBeTruthy();
  });

  it('o nome do passo de desfazer diz o efeito', () => {
    expect(describeOp({ op: 'textEffect', clipId: 't1', effect: 'decode' })).toBe('Efeito de texto: Hacker');
    expect(describeOp({ op: 'textEffect', clipId: 't1', effect: null })).toBe('Tirar efeito de texto');
  });

  it('dividir o título leva a entrada para a esquerda e a saída para a direita', () => {
    let p = run(base(), [
      { op: 'textEffect', clipId: 't1', effect: 'typewriter' },
      { op: 'textEffect', clipId: 't1', effect: 'backspace' },
    ]);
    p = run(p, [{ op: 'splitClip', clipId: 't1', at: 1.5, newId: 't1b' }]);
    expect((clip(p, 't1') as { textFx?: TextFx }).textFx).toEqual({ in: { effect: 'typewriter' } });
    expect((clip(p, 't1b') as { textFx?: TextFx }).textFx).toEqual({ out: { effect: 'backspace' } });
  });

  it('salvar e abrir de novo mantém os efeitos, o fundo e o quadriculado', () => {
    let p = run(base(), [
      { op: 'textEffect', clipId: 't1', effect: 'glass', amount: 2 },
      { op: 'addBackground', background: 'grid-andando', id: 'bg' },
    ]);
    const again = parseProject(JSON.parse(JSON.stringify(p)));
    expect(clip(again, 't1')).toMatchObject({ textFx: { look: { effect: 'glass', amount: 2 } } });
    expect(clip(again, 'bg')).toMatchObject({ behind: true, shape: { pattern: { type: 'grid' } } });
    expect(clip(again, 'bg')).toEqual(clip(p, 'bg'));
  });
});

describe('fundos prontos (addBackground)', () => {
  const empty = (): Project => createProject('x', { width: 1920, height: 1080 });

  it('todos os fundos entram sem erro, do tamanho do quadro e atrás do vídeo', () => {
    expect(BACKGROUNDS.length).toBeGreaterThanOrEqual(45);
    for (const b of BACKGROUNDS) {
      const p = run(empty(), [{ op: 'addBackground', background: b.id, id: 'bg' }]);
      const c = findClip(p, 'bg')!;
      expect(c).toMatchObject({ kind: 'shape', behind: true, start: 0, duration: 10, shape: { width: 1920, height: 1080, radius: 0 } });
      expect(c.name).toBe(`Fundo: ${b.label}`);
    }
    expect(BACKGROUNDS.filter((b) => b.group === 'cores').length).toBeGreaterThanOrEqual(12);
    expect(BACKGROUNDS.filter((b) => b.group === 'grids').length).toBeGreaterThanOrEqual(8);
  });

  it('vai até o fim do vídeo, troca as cores e recusa fundo que não existe', () => {
    const p = base();
    expect(backgroundDuration(p, 0)).toBe(9);
    const q = run(p, [{ op: 'addBackground', background: 'grid-rosa', id: 'bg', colors: ['#112233'] }]);
    expect(clip(q, 'bg')).toMatchObject({ start: 0, duration: 9, shape: { color: '#112233' } });
    expect(fails(p, [{ op: 'addBackground', background: 'nada' }])).toMatch(/grid-azul/);
    expect(describeOp({ op: 'addBackground', background: 'aurora' })).toBe('Fundo: Aurora');
  });

  it('o fundo fica embaixo do vídeo, mesmo estando na faixa de gráficos (acima dele)', () => {
    const p = run(base(), [{ op: 'addBackground', background: 'cor-preto', id: 'bg' }]);
    const order = layersAt(p, 1, isActiveAt).map((l) => (l.kind === 'clip' ? l.clip.id : 'tr'));
    expect(order[0]).toBe('bg');
    expect(order.indexOf('v1')).toBeGreaterThan(0);
    // Uma forma comum continua na frente do vídeo.
    const q = run(p, [{ op: 'updateClip', clipId: 'bg', set: { behind: false } }]);
    const order2 = layersAt(q, 1, isActiveAt).map((l) => (l.kind === 'clip' ? l.clip.id : 'tr'));
    expect(order2.indexOf('bg')).toBeGreaterThan(order2.indexOf('v1'));
  });

  it('o fundo atrás não conta como "vídeo coberto" e preenche as bordas do quadro', () => {
    const p = run(createProject('x', { width: 1920, height: 1080 }), [
      { op: 'addMedia', media: { id: 'm1', path: '/v/a.mp4', name: 'a.mp4', duration: 20, width: 1280, height: 720, hasAudio: true } },
      { op: 'addClip', clip: { kind: 'video', id: 'v', mediaId: 'm1', start: 0, duration: 4 } },
      { op: 'setProperty', clipId: 'v', prop: 'scale', value: 0.5 },
      { op: 'addBackground', background: 'grid-azul', id: 'bg' },
    ]);
    const r = coverageReport(p, { alpha: () => 'opaque' });
    expect(r.covered).toEqual([]);
    expect(r.borders).toEqual([]);
    // A mesma forma na frente do vídeo tampa ele.
    const q = run(p, [{ op: 'updateClip', clipId: 'bg', set: { behind: false } }]);
    expect(coverageReport(q, { alpha: () => 'opaque' }).covered.map((c) => c.clipId)).toEqual(['v']);
  });

  it('na aba Camadas, o fundo aparece embaixo do vídeo (como é desenhado), não na faixa de gráficos', () => {
    const p = run(base(), [{ op: 'addBackground', background: 'cor-preto', id: 'bg' }]);
    const ids = layerGroups(p).flatMap((g) => g.clipIds);
    expect(ids.indexOf('bg')).toBeGreaterThan(ids.indexOf('v2'));
    expect(ids.indexOf('t1')).toBeLessThan(ids.indexOf('v1'));
  });

  it('o quadriculado: liga com tipo e cor, muda só o que vier e null tira', () => {
    let p = run(empty(), [{ op: 'addClip', clip: { kind: 'shape', id: 's', start: 0, duration: 5 } }]);
    expect(fails(p, [{ op: 'updateClip', clipId: 's', set: { shape: { pattern: { size: 40 } } } }])).toMatch(/pattern.type/);
    p = run(p, [{ op: 'updateClip', clipId: 's', set: { shape: { pattern: { type: 'dots', color: '#ffffff80', size: 60 } } } }]);
    p = run(p, [{ op: 'updateClip', clipId: 's', set: { shape: { pattern: { moveY: -40 } } } }]);
    expect(clip(p, 's')).toMatchObject({ shape: { pattern: { type: 'dots', color: '#ffffff80', size: 60, moveY: -40 } } });
    expect(shapeMoves((clip(p, 's') as Extract<Clip, { kind: 'shape' }>).shape)).toBe(true);
    p = run(p, [{ op: 'updateClip', clipId: 's', set: { shape: { pattern: null } } }]);
    expect((clip(p, 's') as { shape: { pattern?: unknown } }).shape.pattern).toBeUndefined();
    expect(fails(p, [{ op: 'updateClip', clipId: 's', set: { shape: { pattern: { type: 'hex', color: '#fff' } } } } as unknown as Op])).toMatch(/grid/);
  });

  it('o cache da prévia percebe o efeito e avisa que vidro, vazado e negativo pesam', () => {
    const p = base();
    const q = run(p, [{ op: 'textEffect', clipId: 't1', effect: 'glass' }]);
    expect(rangeKey(q, 0, 3)).not.toBe(rangeKey(p, 0, 3));
    const size = () => ({ width: 1280, height: 720 });
    const before = costOf(p, p.clips, size);
    const after = costOf(q, q.clips, size);
    expect(after.cost).toBeGreaterThan(before.cost);
    expect(after.reasons).toContain('texto que mostra o vídeo de trás');
    const neg = run(p, [{ op: 'textEffect', clipId: 't1', effect: 'invert' }]);
    expect(costOf(neg, neg.clips, size).reasons).toContain('texto que mostra o vídeo de trás');
  });

  it('a IA consegue montar uma edição só com fundo e texto numa etapa', () => {
    const ops: Op[] = [
      { op: 'addBackground', background: 'grid-neon', id: 'bg', duration: 5 },
      { op: 'addClip', clip: { kind: 'title', id: 't', text: 'ACESSO LIBERADO', start: 0.5, duration: 4 } },
      { op: 'textEffect', clipId: 't', effect: 'decode' },
      { op: 'textEffect', clipId: 't', effect: 'flicker' },
      { op: 'textEffect', clipId: 't', effect: 'glitchOut' },
    ];
    const r = applyOps(createProject(), ops);
    expect(clip(r.project, 't')).toMatchObject({ textFx: { in: { effect: 'decode' }, loop: { effect: 'flicker' }, out: { effect: 'glitchOut' } } });
  });
});

describe('cor e peso de cada palavra do título', () => {
  it('guarda em ordem, sem repetir, e tira com null', () => {
    let p = run(base(), [{ op: 'updateClip', clipId: 't1', set: { text: 'um dois três', words: [{ i: 2, weight: 900 }, { i: 0, color: '#ff0000' }, { i: 1 }] } }]);
    expect(clip(p, 't1')).toMatchObject({ words: [{ i: 0, color: '#ff0000' }, { i: 2, weight: 900 }] });
    expect(clip(parseProject(JSON.parse(JSON.stringify(p))), 't1')).toMatchObject({ words: [{ i: 0, color: '#ff0000' }, { i: 2, weight: 900 }] });
    expect(rangeKey(p, 0, 1)).not.toBe(rangeKey(run(p, [{ op: 'updateClip', clipId: 't1', set: { words: [{ i: 0, color: '#00ff00' }] } }]), 0, 1));
    p = run(p, [{ op: 'updateClip', clipId: 't1', set: { words: null } }]);
    expect('words' in clip(p, 't1')).toBe(false);
    expect(fails(p, [{ op: 'updateClip', clipId: 't1', set: { words: [{ i: 0, weight: 5 }] } }])).toMatch(/weight vai de 100/);
    expect(fails(p, [{ op: 'updateClip', clipId: 't1', set: { words: [{ i: -1, color: 'x y' }] } }])).toMatch(/posição da palavra/);
  });
  it('mudar algumas palavras mantém as outras; voltar ao igual tira da lista', () => {
    const w = setWords([{ i: 0, color: '#fff' }], [0, 2], { weight: 900 });
    expect(w).toEqual([{ i: 0, color: '#fff', weight: 900 }, { i: 2, weight: 900 }]);
    expect(setWords(w, [0, 2], null)).toEqual([]);
  });
});
