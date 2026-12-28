import { describe, expect, it } from 'vitest';
import { checkFps, checkFrames, compareFrames, type FrameSample, frameSignature, sameScene, sampleTimes } from '../src/core/frameCheck';
import { createProject, type Project } from '../src/core/model';
import { applyOps, type Op } from '../src/core/operations';

const W = 64;
const H = 36;
type Paint = (x: number, y: number) => [number, number, number];

/** Um quadro sintético W×H em RGBA. */
function frame(paint: Paint) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const [r, g, b] = paint(x, y);
      const i = (y * W + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  return frameSignature(data, W, H);
}

/** Sala: degradê de parede e chão. */
const room: Paint = (x, y) => (y < 24 ? [60 + x, 50 + y * 2, 40] : [90, 70, 50]);
/** A TV no meio da sala: `model` muda a moldura (como duas imagens geradas separadas). */
const tv = (model: 1 | 2, screen: [number, number, number] = [20, 20, 20]): Paint => (x, y) => {
  if (model === 1 ? x >= 24 && x < 40 && y >= 10 && y < 26 : x >= 22 && x < 42 && y >= 8 && y < 28) {
    const inner = model === 1 ? x >= 26 && x < 38 && y >= 12 && y < 24 : x >= 25 && x < 39 && y >= 11 && y < 25;
    return inner ? screen : model === 1 ? [120, 80, 40] : [200, 200, 210];
  }
  return room(x, y);
};
const beach: Paint = (x, y) => (y < 18 ? [120, 180, 250] : [230, 210, 150 + (x % 8)]);

const media: Op[] = [
  { op: 'addMedia', media: { id: 'tv1', path: '/i/tv1.png', name: 'tv-desligada.png', duration: 0, width: 1920, height: 1080, hasAudio: false, still: true } },
  { op: 'addMedia', media: { id: 'tv2', path: '/i/tv2.png', name: 'tv-ligada.png', duration: 0, width: 1920, height: 1080, hasAudio: false, still: true } },
  { op: 'addMedia', media: { id: 'm1', path: '/v/a.mp4', name: 'a.mp4', duration: 30, width: 1920, height: 1080, hasAudio: false } },
];
const build = (ops: Op[]): Project => applyOps(createProject(), [...media, ...ops]).project;
const FPS = 10;
const dt = 1 / FPS;

/** Amostras de 0 a `end` s, cada uma pintada pelo `at(t)`. */
function samples(end: number, at: (t: number) => Paint): FrameSample[] {
  return sampleTimes(0, end, FPS).map((t) => ({ t, sig: frame(at(t)) }));
}

describe('conferência quadro a quadro: medida', () => {
  it('quadros iguais não mudam; uma parte trocada aparece na caixa certa', () => {
    const a = frame(tv(1));
    expect(compareFrames(a, frame(tv(1)))).toMatchObject({ diff: 0, changed: 0, box: null });
    const d = compareFrames(a, frame(tv(2)));
    expect(d.diff).toBeGreaterThan(0.012);
    expect(sameScene(d)).toBe(true);
    expect(d.changed).toBeLessThan(0.5);
    // A TV fica no meio: a caixa da mudança também.
    expect(d.box!.x).toBeGreaterThan(25);
    expect(d.box!.x + d.box!.w).toBeLessThan(75);
    // Outra cena: muda quase tudo e a composição não se parece.
    const other = compareFrames(a, frame(beach));
    expect(other.changed).toBeGreaterThan(0.75);
    expect(sameScene(other)).toBe(false);
    // Duas cenas escuras diferentes: quase nenhuma célula passa do limite, mas o resto não é igual.
    const dark = (k: number): Paint => (x, y) => [((x * k + y * 3) % 7) * 10, ((x + y * k) % 5) * 12, 10];
    expect(sameScene(compareFrames(frame(dark(5)), frame(dark(7))))).toBe(false);
  });

  it('fps da conferência: o do projeto em vídeo curto, menos quadros em vídeo longo', () => {
    expect(checkFps(30, 15)).toBe(30);
    expect(checkFps(30, 60)).toBe(15);
    expect(checkFps(30, 600)).toBe(4);
    expect(checkFps(30, 15, 12)).toBe(12);
    expect(sampleTimes(1, 1.5, 10).map((t) => Math.round(t * 100) / 100)).toEqual([1, 1.1, 1.2, 1.3, 1.4]);
  });
});

describe('conferência quadro a quadro: continuidade', () => {
  it('acha a TV que muda de modelo quando uma imagem dá lugar a outra (corte seco)', () => {
    const p = build([
      { op: 'addClip', clip: { kind: 'image', id: 'i1', mediaId: 'tv1', start: 0, duration: 5 } },
      { op: 'addClip', clip: { kind: 'image', id: 'i2', mediaId: 'tv2', start: 5, duration: 5 } },
    ]);
    const r = checkFrames(p, samples(10, (t) => (t < 5 - 1e-9 ? tv(1) : tv(2, [230, 230, 230]))), dt);
    expect(r.ok).toBe(false);
    expect(r.issues).toHaveLength(1);
    const [issue] = r.issues;
    expect(issue).toMatchObject({ kind: 'troca', t: 5, clipIds: ['i1', 'i2'] });
    expect(issue.frames).toEqual([4.9, 5]);
    expect(issue.message).toMatch(/tv-desligada\.png.*tv-ligada\.png/);
    expect(issue.fix).toMatch(/UMA imagem/);
  });

  it('acha a troca também numa fusão lenta (as duas imagens se misturando por 1 s)', () => {
    const p = build([
      { op: 'addClip', clip: { kind: 'image', id: 'i1', mediaId: 'tv1', start: 0, duration: 6 } },
      { op: 'addClip', clip: { kind: 'image', id: 'i2', mediaId: 'tv2', start: 5, duration: 5 } },
      { op: 'setKeyframe', clipId: 'i2', prop: 'opacity', t: 0, v: 0 },
      { op: 'setKeyframe', clipId: 'i2', prop: 'opacity', t: 1, v: 1 },
    ]);
    const mix = (t: number): Paint => (x, y) => {
      const k = Math.min(1, Math.max(0, t - 5));
      const a = tv(1)(x, y);
      const b = tv(2)(x, y);
      return [a[0] * (1 - k) + b[0] * k, a[1] * (1 - k) + b[1] * k, a[2] * (1 - k) + b[2] * k];
    };
    const r = checkFrames(p, samples(10, mix), dt);
    expect(r.issues.map((i) => i.kind)).toEqual(['troca']);
    // Compara o antes da fusão com o depois dela.
    expect(r.issues[0].frames).toEqual([4.9, 6]);
  });

  it('troca de cena de verdade (outra foto) não é aviso: vai para as mudanças de cena', () => {
    const p = build([
      { op: 'addClip', clip: { kind: 'image', id: 'i1', mediaId: 'tv1', start: 0, duration: 5 } },
      { op: 'addClip', clip: { kind: 'image', id: 'i2', mediaId: 'tv2', start: 5, duration: 5 } },
    ]);
    const r = checkFrames(p, samples(10, (t) => (t < 5 - 1e-9 ? tv(1) : beach)), dt);
    expect(r.issues).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.sceneChanges).toEqual([5]);
  });

  it('a mesma imagem nos dois lados (clipe dividido) não é troca', () => {
    const p = build([
      { op: 'addClip', clip: { kind: 'image', id: 'i1', mediaId: 'tv1', start: 0, duration: 5 } },
      { op: 'addClip', clip: { kind: 'image', id: 'i2', mediaId: 'tv1', start: 5, duration: 5 } },
    ]);
    expect(checkFrames(p, samples(10, () => tv(1)), dt).issues).toEqual([]);
  });

  it('salto no meio de um vídeo sem nada na edição que explique', () => {
    const p = build([{ op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', start: 0, duration: 10 } }]);
    // A câmera anda devagar (muda um pouco a cada quadro) e em 4 s a TV vira outra.
    const r = checkFrames(p, samples(10, (t) => (x, y) => tv(t < 4 - 1e-9 ? 1 : 2)((x + Math.round(t * 2)) % W, y)), dt);
    expect(r.issues.map((i) => [i.kind, i.t])).toEqual([['salto', 4]]);
    expect(r.issues[0].clipIds).toEqual(['v1']);
    expect(r.issues[0].fix).toMatch(/splitClip/);
  });

  it('salto explicado por animação rápida (punch) não é aviso', () => {
    const p = build([
      { op: 'addClip', clip: { kind: 'image', id: 'i1', mediaId: 'tv1', start: 0, duration: 10 } },
      { op: 'setKeyframe', clipId: 'i1', prop: 'scale', t: 4, v: 1, ease: 'hold' },
      { op: 'setKeyframe', clipId: 'i1', prop: 'scale', t: 4.1, v: 1.4 },
    ]);
    const zoomed: Paint = (x, y) => tv(1)(Math.round(32 + (x - 32) / 1.4), Math.round(18 + (y - 18) / 1.4));
    const r = checkFrames(p, samples(10, (t) => (t < 4.1 - 1e-9 ? tv(1) : zoomed)), dt);
    expect(r.issues).toEqual([]);
  });

  it('piscada: um buraco de um quadro entre dois títulos seguidos', () => {
    const p = build([
      { op: 'addClip', clip: { kind: 'image', id: 'bg', mediaId: 'tv1', start: 0, duration: 10 } },
      { op: 'addClip', clip: { kind: 'title', id: 't1', text: 'TV', start: 0, duration: 3 } },
      { op: 'addClip', clip: { kind: 'title', id: 't2', text: 'TV', start: 3.1, duration: 6.9 } },
    ]);
    const withText: Paint = (x, y) => (x >= 20 && x < 44 && y >= 2 && y < 8 ? [255, 255, 255] : tv(1)(x, y));
    const r = checkFrames(p, samples(10, (t) => (Math.abs(t - 3) < 1e-6 ? tv(1) : withText)), dt);
    expect(r.issues.map((i) => [i.kind, i.t])).toEqual([['piscada', 3]]);
    expect(r.issues[0].frames).toEqual([2.9, 3, 3.1]);
    expect(r.issues[0].clipIds).toEqual(expect.arrayContaining(['t1', 't2']));
  });

  it('um piscar de propósito (opacidade animada) não é aviso', () => {
    const p = build([
      { op: 'addClip', clip: { kind: 'image', id: 'bg', mediaId: 'tv1', start: 0, duration: 10 } },
      { op: 'addClip', clip: { kind: 'title', id: 't1', text: 'TV', start: 0, duration: 10 } },
      { op: 'setKeyframe', clipId: 't1', prop: 'opacity', t: 2.95, v: 1, ease: 'hold' },
      { op: 'setKeyframe', clipId: 't1', prop: 'opacity', t: 3, v: 0, ease: 'hold' },
      { op: 'setKeyframe', clipId: 't1', prop: 'opacity', t: 3.05, v: 1, ease: 'hold' },
    ]);
    const withText: Paint = (x, y) => (x >= 20 && x < 44 && y >= 2 && y < 8 ? [255, 255, 255] : tv(1)(x, y));
    const r = checkFrames(p, samples(10, (t) => (Math.abs(t - 3) < 1e-6 ? tv(1) : withText)), dt);
    expect(r.issues).toEqual([]);
  });

  it('buraco: meio segundo sem nenhuma camada entre dois vídeos', () => {
    const p = build([
      { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', start: 0, duration: 4 } },
      { op: 'addClip', clip: { kind: 'video', id: 'v2', mediaId: 'm1', start: 4.5, duration: 4, in: 10 } },
    ]);
    const black: Paint = () => [0, 0, 0];
    const r = checkFrames(p, samples(8.5, (t) => (t >= 4 - 1e-9 && t < 4.5 - 1e-9 ? black : tv(1))), dt);
    expect(r.issues.map((i) => i.kind)).toEqual(['buraco']);
    expect(r.issues[0]).toMatchObject({ t: 4, frames: [3.9, 4, 4.5] });
    expect(r.issues[0].message).toMatch(/De 4 a 4,5 s \(5 quadros\)/);
  });

  it('buraco: um quadro sem vídeo na emenda, mesmo com um título por cima e olhando poucos quadros por segundo', () => {
    const p = build([
      { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', start: 0, duration: 4 } },
      { op: 'addClip', clip: { kind: 'video', id: 'v2', mediaId: 'm1', start: 4 + 1 / 30, duration: 4, in: 10 } },
      { op: 'addClip', clip: { kind: 'title', id: 't1', text: 'TV', start: 0, duration: 8 } },
    ]);
    // A 4 quadros por segundo nenhuma amostra cai no vão... e a 10, uma cai.
    const r = checkFrames(p, sampleTimes(0, 7.9, 4).map((t) => ({ t: t + 0.05, sig: frame(tv(1)) })), 0.25);
    expect(r.issues.map((i) => [i.kind, i.t, i.clipIds])).toEqual([['buraco', 4, ['v1', 'v2']]]);
    expect(r.issues[0].message).toMatch(/1 quadro /);
    // Com uma imagem cobrindo o quadro inteiro o vão não aparece: sem aviso.
    const covered = build([
      { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', start: 0, duration: 4 } },
      { op: 'addClip', clip: { kind: 'video', id: 'v2', mediaId: 'm1', start: 4 + 1 / 30, duration: 4, in: 10 } },
      { op: 'addClip', clip: { kind: 'image', id: 'bg', mediaId: 'tv1', start: 0, duration: 8 } },
    ]);
    expect(checkFrames(covered, samples(8, () => tv(1)), dt).issues).toEqual([]);
  });

  it('preto no começo ou no fim do vídeo é escolha, não buraco', () => {
    const p = build([{ op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', start: 1, duration: 4 } }]);
    const r = checkFrames(p, samples(5, (t) => (t < 1 - 1e-9 ? () => [0, 0, 0] : tv(1))), dt);
    expect(r.issues).toEqual([]);
  });
});

describe('conferência quadro a quadro: efeitos de texto', () => {
  const withText: Paint = (x, y) => (x >= 20 && x < 44 && y >= 2 && y < 8 ? [255, 255, 255] : tv(1)(x, y));
  const blinkAt3 = (t: number) => (Math.abs(t - 3) < 1e-6 ? tv(1) : withText);

  it('o texto piscando de um efeito (neon piscando, glitch) não vira aviso de piscada', () => {
    const p = build([
      { op: 'addClip', clip: { kind: 'image', id: 'bg', mediaId: 'tv1', start: 0, duration: 10 } },
      { op: 'addClip', clip: { kind: 'title', id: 't1', text: 'TV', start: 0, duration: 10 } },
      { op: 'textEffect', clipId: 't1', effect: 'flicker' },
    ]);
    expect(checkFrames(p, samples(10, blinkAt3), dt).issues).toEqual([]);
  });

  it('fora da entrada e da saída, o mesmo piscar continua sendo aviso', () => {
    const p = build([
      { op: 'addClip', clip: { kind: 'image', id: 'bg', mediaId: 'tv1', start: 0, duration: 10 } },
      { op: 'addClip', clip: { kind: 'title', id: 't1', text: 'TV', start: 0, duration: 10 } },
      { op: 'textEffect', clipId: 't1', effect: 'decode' },
    ]);
    expect(checkFrames(p, samples(10, blinkAt3), dt).issues.map((i) => i.kind)).toEqual(['piscada']);
  });
});
