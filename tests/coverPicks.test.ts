// As capas sugeridas de um vídeo curto: que instantes olhar, a nota de cada quadro, a escolha, o que é legenda e a resposta da IA.
import { describe, expect, it } from 'vitest';
import { choosePicks, cleanLines, countedAt, coverScript, coverTimes, fixPrompt, fixTimes, lookAt, parseDesigns, spokenIds, titlesAt, without } from '../src/core/coverPicks';
import { createProject, type Project } from '../src/core/model';
import { EditorSession } from '../src/core/session';

const W = 90;
const H = 160;
const frame = (color: (x: number, y: number) => [number, number, number]) => {
  const px = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) px.set([...color(x, y), 255], (y * W + x) * 4);
  return lookAt(px, W, H);
};
const disk = (x: number, y: number) => Math.hypot(x - W / 2, y - H / 2) < 30;
const title = (id: string, text: string, start: number, duration: number) => ({ op: 'addClip' as const, clip: { kind: 'title' as const, id, text, start, duration } });
function project(ops: Parameters<EditorSession['dispatch']>[0]): Project {
  const s = new EditorSession(createProject());
  const r = s.dispatch(ops);
  if (!r.ok) throw new Error(r.message);
  return s.project;
}

describe('momentos para a capa', () => {
  it('olha o vídeo inteiro, do geral para o detalhe, longe dos cortes e sem repetir', () => {
    const p = project([title('a', 'A', 0, 12)]);
    const t = coverTimes(p);
    expect(t.length).toBe(24);
    expect(new Set(t).size).toBe(t.length);
    expect(Math.max(...t)).toBeLessThan(12);
    // Parando nos seis primeiros, já há quadro do começo, do meio e do fim.
    const first = t.slice(0, 6);
    expect(first.some((x) => x < 4) && first.some((x) => x > 4 && x < 8) && first.some((x) => x > 8)).toBe(true);
    expect(coverTimes(createProject())).toEqual([]);
  });
  it('quadro liso ou preto não serve; o colorido e nítido ganha do apagado', () => {
    expect(frame(() => [0, 0, 0]).score).toBe(0);
    expect(frame(() => [250, 120, 40]).score).toBe(0);
    const vivid = frame((x, y) => (disk(x, y) ? [255, 200, 30] : [20, 40, 160]));
    const dull = frame((x, y) => (disk(x, y) ? [130, 130, 130] : [95, 95, 95]));
    expect(vivid.score).toBeGreaterThan(dull.score);
  });
  it('não sugere a mesma cena duas vezes quando há outra', () => {
    const a = frame((x, y) => (disk(x, y) ? [255, 200, 30] : [20, 40, 160]));
    const b = frame((x, y) => (x % 9 < 4 && y % 9 < 4 ? [250, 200, 90] : [40, 90, 60]));
    const got = choosePicks([{ t: 1, look: a }, { t: 2, look: a }, { t: 3, look: b }, { t: 4, look: frame(() => [0, 0, 0]) }], 4);
    expect(got.map((f) => f.t).sort()).toEqual([1, 3]);
  });
});

describe('legenda e textos do vídeo', () => {
  const p = project([
    ...['DÁ', 'PRA', 'CONHECER', 'A EUROPA'].map((w, i) => title(`leg${i}`, w, i * 0.5, 0.5)),
    title('preco', 'R$ 9.990', 1, 4),
    title('fim', 'Me siga', 5, 1),
  ]);
  it('títulos curtos em fila são legenda e saem; os da cena ficam', () => {
    expect(spokenIds(p).sort()).toEqual(['leg0', 'leg1', 'leg2', 'leg3']);
    expect(titlesAt(without(p, spokenIds(p)), 1.2)).toEqual([{ id: 'preco', text: 'R$ 9.990' }]);
    expect(p.clips).toHaveLength(6);
  });
  it('três títulos soltos não são legenda', () => {
    expect(spokenIds(project([title('a', 'Um', 0, 1), title('b', 'Dois', 1, 1), title('c', 'Três', 2, 1)]))).toEqual([]);
  });
  it('a IA recebe o que o vídeo diz, na ordem', () => {
    expect(coverScript(p)).toBe('DÁ PRA CONHECER R$ 9.990 A EUROPA Me siga');
  });
});

describe('a frase da IA', () => {
  const frames = [{ titles: [{ id: 'preco' }] }, { titles: [] }];
  const cover = (o: object) => ({ frame: 1, lines: [{ text: ' 1  MILHÃO ' }, { text: 'POR MÊS', color: '#FFD23F' }], place: 'cima', hide: ['preco', 'outro'], why: 'o número', ...o });
  it('lê as capas mesmo com conversa em volta e larga o que não vale', () => {
    const reply = `Claro:\n${JSON.stringify({ covers: [cover({}), cover({ frame: 3 }), cover({ frame: 2, place: 'canto' }), cover({ lines: [] })] })}\nGostou?`;
    expect(parseDesigns(reply, frames)).toEqual([
      { frame: 0, lines: [{ text: '1 MILHÃO', color: '#ffffff' }, { text: 'POR MÊS', color: '#ffd23f' }], place: 'cima', hide: ['preco'], why: 'o número' },
      { frame: 1, lines: [{ text: '1 MILHÃO', color: '#ffffff' }, { text: 'POR MÊS', color: '#ffd23f' }], place: 'baixo', hide: [], why: 'o número' },
    ]);
    expect(parseDesigns('não sei', frames)).toEqual([]);
    expect(parseDesigns('{"covers":"x"}', frames)).toEqual([]);
  });
  it('linhas: no máximo 3, curtas, com cor de verdade', () => {
    const l = cleanLines(['a'.repeat(60), { text: 'b', color: 'red' }, {}, { text: 'c' }, { text: 'd' }]);
    expect(l.map((x) => x.text.length)).toEqual([28, 1, 1]);
    expect(l[1].color).toBe('#ffd23f');
    expect(cleanLines('x')).toEqual([]);
  });
});

describe('contador e ajuste da capa', () => {
  const p = project([
    { op: 'addClip', clip: { kind: 'title', id: 'n', text: '{n}', start: 1, duration: 5, counter: { decimals: 0 } } } as never,
    { op: 'setKeyframe', clipId: 'n', prop: 'count', t: 0, v: 0 },
    { op: 'setKeyframe', clipId: 'n', prop: 'count', t: 3.3, v: 1_000_000 },
    title('resto', 'FIM', 6, 4),
  ]);
  it('com o número ainda correndo, espera ele chegar', () => {
    expect(countedAt(p, 4.1)).toBeCloseTo(4.35, 3);
    expect([0.5, 4.5, 7].map((t) => countedAt(p, t))).toEqual([0.5, 4.5, 7]);
    expect(coverTimes(p).filter((t) => t > 1.2 && t < 4.3)).toEqual([]);
  });
  it('o ajuste olha a capa de agora primeiro, depois os vizinhos', () => {
    const t = fixTimes(p, 4.1);
    expect(t.slice(0, 2)).toEqual([4.1, 4.35]);
    expect(new Set(t).size).toBe(t.length);
    expect(fixTimes(p, 9.9).every((x) => x >= 0 && x < 10)).toBe(true);
    const ask = fixPrompt([{ t: 4.1, titles: [{ id: 'n', text: '999.989' }] }, { t: 4.35, titles: [] }], { lines: [{ text: 'GANHEI', color: '#ffffff' }], place: 'cima' }, 'completa 1 milhão');
    expect(ask).toMatch(/completa 1 milhão[\s\S]*GANHEI[\s\S]*"cima"[\s\S]*999\.989/);
  });
});
