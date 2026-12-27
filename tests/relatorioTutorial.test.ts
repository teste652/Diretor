import { describe, expect, it } from 'vitest';
import { settle } from '../src/core/attach';
import { canvasLoss, forgetOnCanvasLoss, onCanvasLoss, simulateCanvasLoss } from '../src/core/lostCanvases';
import { createProject, type MediaItem, type Project, type VideoClip } from '../src/core/model';
import { applyOps, type Op } from '../src/core/operations';
import { layerQuad } from '../src/core/render';
import { drawnLine } from '../src/core/shapePath';
import { type GlyphInfo, normalizePick, type TextFx, type TextFxPick, textFxFrame } from '../src/core/textFx';
import { ExportProbe } from '../src/core/exportProbe';
import { notePace, type PaceSample, remainingByPace } from '../src/core/exportWork';
import { ExportTimer } from '../src/renderer/exportTimer';

const run = (p: Project, ops: Op[]) => applyOps(p, ops).project;
const box = (id: string, extra: object = {}): Op => ({ op: 'addClip', clip: { kind: 'shape', id, start: 0, duration: 4, shape: { type: 'rect', width: 400, height: 400, color: '#ff0000' }, ...extra } }) as Op;
const set = (clipId: string, prop: string, value: number): Op => ({ op: 'setProperty', clipId, prop, value });
/** A largura e o meio (x) da camada na tela, já com o que ela recebe dos grupos. */
const span = (p: Project, id: string) => {
  const q = settle(p, 1);
  const xs = layerQuad(q, q.clips.find((c) => c.id === id)!, 1)!.map((v) => v[0]);
  return { width: Math.max(...xs) - Math.min(...xs), mid: (Math.max(...xs) + Math.min(...xs)) / 2 };
};

describe('grupo comum com grupo 3D dentro', () => {
  // Duas camadas 3D num grupo 3D, e esse grupo junto de uma camada plana num grupo comum.
  const nested = () =>
    run(createProject(), [
      box('a', { threeD: true }),
      box('b', { threeD: true }),
      box('plana'),
      { op: 'group', clipIds: ['a', 'b'], id: 'dentro' },
      { op: 'group', clipIds: ['dentro', 'plana'], id: 'fora' },
    ]);
  it('o tamanho e o lugar do grupo de fora valem uma vez só', () => {
    const p = run(nested(), [set('fora', 'scale', 0.5), set('fora', 'x', 300)]);
    // A camada plana sempre saiu certa: a 3D tem de sair igual a ela.
    expect(span(p, 'plana').width).toBeCloseTo(200, 0);
    expect(span(p, 'plana').mid).toBeCloseTo(300, 0);
    expect(span(p, 'a').width).toBeCloseTo(200, 0);
    expect(span(p, 'a').mid).toBeCloseTo(300, 0);
  });
  it('o grupo 3D de dentro continua levando as camadas dele', () => {
    const p = run(nested(), [set('dentro', 'x', 100), set('fora', 'scale', 0.5)]);
    expect(span(p, 'a').width).toBeCloseTo(200, 0);
    expect(span(p, 'a').mid).toBeCloseTo(50, 0);
  });
});

describe('a placa de vídeo reiniciou', () => {
  it('quem guarda canvas esquece e quem mostra imagem é avisado', () => {
    let forgot = 0;
    let told = 0;
    forgetOnCanvasLoss(() => forgot++);
    const stop = onCanvasLoss(() => told++);
    const before = canvasLoss.count;
    simulateCanvasLoss();
    expect([forgot, told, canvasLoss.count - before]).toEqual([1, 1, 1]);
    stop();
    simulateCanvasLoss();
    expect([forgot, told]).toEqual([2, 1]);
  });
});

describe('registro de uma exportação longa', () => {
  it('a linha de um vídeo de 9 minutos cabe inteira, com o total das etapas antes das listas', () => {
    let now = 0;
    const timer = new ExportTimer(60, () => now);
    const probe = new ExportProbe(() => now);
    const kinds = ['grupo como peça só', 'shape', 'shape à parte', 'title com máscara', 'cena 3D', 'video'];
    for (let s = 0; s < 533; s++) {
      for (let f = 0; f < 2; f++) {
        timer.frame(s + f / 60);
        timer.time('render', () => (now += 9.3));
        timer.time('read', () => (now += 58.1));
        const mark = probe.frame(() => undefined, s + f / 60);
        for (const k of kinds) {
          now += 7.7;
          mark(k);
        }
      }
    }
    const every = Math.ceil(533 / 90);
    const line = timer.report({ kind: 'video', ok: true, frames: 31961, amostra: probe.report(every) }, every);
    expect(line.length).toBeLessThan(40_000);
    const o = JSON.parse(line);
    expect(o.msTotal.read).toBe(Math.round(533 * 2 * 58.1));
    expect(o.cadaSegundos).toBe(6);
    expect(o.porSegundo).toHaveLength(89);
    expect(o.porSegundo[0]).toMatchObject({ s: 0, render: 9.3, read: 58.1 });
    expect(o.amostra.porSegundo).toHaveLength(89);
    expect(o.amostra.porSegundo[1].s).toBe(6);
    expect(line.indexOf('"msTotal"')).toBeLessThan(line.indexOf('"amostra"'));
    // Vídeo curto: um por segundo, como sempre.
    expect(JSON.parse(timer.report({ kind: 'video' })).porSegundo).toHaveLength(533);
  });
});

describe('previsão do tempo que falta', () => {
  /**
   * Uma exportação de mentira: `cost(f)` segundos em cada quadro e `work(f)` de trabalho; o começo custa `warm`
   * segundos a mais. Devolve, em cada parte pedida do vídeo, o que a previsão disse e o que faltava de verdade.
   */
  const forecast = (total: number, cost: (f: number) => number, work: (f: number) => number, prior: number | undefined, at: number[], warm = 0) => {
    const allWork = Array.from({ length: total }, (_, f) => work(f)).reduce((a, b) => a + b, 0);
    const allTime = Array.from({ length: total }, (_, f) => cost(f)).reduce((a, b) => a + b, 0) + warm;
    const pace: PaceSample[] = [];
    const out: { said: number; real: number }[] = [];
    let elapsed = warm;
    let done = 0;
    let next = 0;
    for (let f = 0; f < total; f++) {
      elapsed += cost(f);
      done += work(f);
      if (f + 1 >= 3) notePace(pace, { elapsed, frames: (f + 1) / total, work: done / allWork });
      if (next < at.length && (f + 1) / total >= at[next]) {
        next++;
        const noted = pace[pace.length - 1].elapsed;
        out.push({ said: remainingByPace(pace, prior)! - (elapsed - noted), real: allTime - elapsed });
      }
    }
    if (process.env.VER) console.log(out.map((x) => `${Math.round(x.said)} / ${Math.round(x.real)}`).join('  '));
    return out;
  };
  const off = (x: { said: number; real: number }) => Math.abs(x.said - x.real) / x.real;

  it('vídeo comprido em que todo quadro custa quase o mesmo: não exagera, nem no começo', () => {
    // Como o tutorial: 32 mil quadros de ~0,1 s, o trabalho (camadas na tela) dobrando do começo para o fim, 20 s de
    // preparo no começo e uma estimativa de 1 h 07 antes de começar (levou 53 min).
    const total = 32_000;
    const r = forecast(total, (f) => 0.09 + 0.01 * (f / total), (f) => 60 + 120 * (f / total), 4020, [0.002, 0.01, 0.05, 0.2, 0.5, 0.8], 20);
    // Nos primeiros segundos vale a estimativa de antes (nada de 6 horas).
    expect(r[0].said).toBeGreaterThan(40 * 60);
    expect(r[0].said).toBeLessThan(70 * 60);
    expect(off(r[1])).toBeLessThan(0.3);
    for (const x of r.slice(2)) expect(off(x)).toBeLessThan(0.08);
  });
  it('projeto que enche a tela depois: um começo leve não promete um fim rápido', () => {
    // O tempo de cada quadro acompanha o trabalho (rastro, 3D): a segunda metade custa 10 vezes mais.
    const total = 6000;
    const work = (f: number) => (f < total / 2 ? 50 : 500);
    const r = forecast(total, (f) => 0.02 + work(f) * 0.001, work, undefined, [0.1, 0.3, 0.6, 0.9]);
    // Com só um jeito de quadro visto, não há como separar as duas partes: vale o trabalho ou os quadros, o que a
    // medida mostrar. Depois que o peso muda, a conta acerta.
    for (const x of r.slice(2)) expect(off(x)).toBeLessThan(0.1);
    expect(r[0].said).toBeGreaterThan(0);
  });
  it('anota um ponto a cada poucos segundos e não cresce sem fim', () => {
    const pace: PaceSample[] = [];
    for (let i = 1; i <= 5000; i++) notePace(pace, { elapsed: i * 0.5, frames: i / 5000, work: i / 5000 });
    expect(pace.length).toBeLessThanOrEqual(240);
    expect(pace[0].elapsed).toBe(0.5);
    expect(pace[pace.length - 1].elapsed).toBeGreaterThan(2490);
    // Andando igual nos quadros e no trabalho: a conta simples.
    expect(remainingByPace(pace.slice(0, 100))).toBeCloseTo(2500 - pace[99].elapsed, 0);
  });
});

describe('espelhar', () => {
  it('vale em vídeo, imagem e forma, some ao desligar e não vale em texto nem em grupo comum', () => {
    let p = run(createProject(), [box('a', { flipX: true }), box('b'), { op: 'addClip', clip: { kind: 'title', id: 't', text: 'oi', start: 0, duration: 2 } } as Op]);
    const a = () => p.clips.find((c) => c.id === 'a') as { flipX?: boolean; flipY?: boolean };
    expect(a().flipX).toBe(true);
    p = run(p, [{ op: 'updateClip', clipId: 'a', set: { flipX: false, flipY: true } }]);
    expect([a().flipX, a().flipY]).toEqual([undefined, true]);
    expect(() => applyOps(p, [{ op: 'updateClip', clipId: 't', set: { flipX: true } }])).toThrow();
    p = run(p, [{ op: 'group', clipIds: ['a', 'b'], id: 'g' }]);
    expect(() => applyOps(p, [{ op: 'updateClip', clipId: 'g', set: { flipX: true } }])).toThrow();
    // Espelhada, a camada continua no mesmo lugar e do mesmo tamanho.
    expect(span(p, 'a')).toEqual(span(run(p, [{ op: 'updateClip', clipId: 'a', set: { flipY: false } }]), 'a'));
  });
});

describe('congelar sem empurrar', () => {
  const filme: MediaItem = { id: 'med_v', path: '/v/tela.mp4', name: 'tela.mp4', duration: 20, width: 1080, height: 1920, hasAudio: true };
  const base = () =>
    run(createProject(), [
      { op: 'addMedia', media: filme },
      { op: 'addClip', clip: { kind: 'video', id: 'v', mediaId: 'med_v', start: 0, duration: 10 } } as Op,
      { op: 'addClip', clip: { kind: 'title', id: 't', text: 'depois', start: 6, duration: 2 } } as Op,
    ]);
  const vids = (p: Project) => p.clips.filter((c): c is VideoClip => c.kind === 'video').sort((a, b) => a.start - b.start);
  it('o quadro parado toma o lugar do vídeo e nada anda', () => {
    const p = run(base(), [{ op: 'freezeFrame', at: 4, duration: 2, push: false }]);
    const [a, f, b] = vids(p);
    expect([a.start, a.duration, f.start, f.duration, b.start, b.duration]).toEqual([0, 4, 4, 2, 6, 4]);
    expect([f.freeze, f.in, f.muted]).toEqual([true, 4, true]);
    // O vídeo continua de onde estaria (6 s do arquivo) e o título de depois não saiu do lugar.
    expect(b.in).toBe(6);
    expect(p.clips.find((c) => c.id === 't')!.start).toBe(6);
    // O jeito de sempre empurra o título.
    expect(run(base(), [{ op: 'freezeFrame', at: 4, duration: 2 }]).clips.find((c) => c.id === 't')!.start).toBe(8);
  });
  it('até o fim do vídeo, e recusa o que não cabe', () => {
    const p = run(base(), [{ op: 'freezeFrame', at: 8, duration: 2, push: false }]);
    expect(vids(p).map((c) => [c.start, c.duration, !!c.freeze])).toEqual([
      [0, 8, false],
      [8, 2, true],
    ]);
    expect(() => applyOps(base(), [{ op: 'freezeFrame', at: 8, duration: 3, push: false }])).toThrow();
  });
  it('um quadro parado entra direto pelo addClip', () => {
    const p = run(base(), [{ op: 'addClip', clip: { kind: 'video', id: 'q', mediaId: 'med_v', in: 12.5, start: 10, duration: 40, freeze: true } } as Op]);
    const q = p.clips.find((c) => c.id === 'q') as VideoClip;
    expect([q.freeze, q.in, q.duration, q.muted]).toEqual([true, 12.5, 40, true]);
    expect(() => applyOps(base(), [{ op: 'addClip', clip: { kind: 'title', text: 'x', start: 0, duration: 1, freeze: true } } as Op])).toThrow();
  });
});

describe('começo e sentido do contorno que se desenha', () => {
  const rect = (extra: object) =>
    (run(createProject(), [{ op: 'addClip', clip: { kind: 'shape', id: 'r', start: 0, duration: 4, shape: { type: 'rect', width: 400, height: 200, radius: 0, color: '#000000', stroke: '#00aaff', strokeWidth: 8, to: 10, ...extra } } } as Op]).clips[0] as { shape: Parameters<typeof drawnLine>[0] }).shape;
  const ends = (extra: object) => {
    const l = drawnLine(rect(extra));
    return [l.start!.at.map(Math.round), l.end!.at.map(Math.round)];
  };
  it('de fábrica, sai do meio do lado de cima no sentido do relógio', () => {
    // 10% de uma volta de 1200 px: 120 px para a direita.
    expect(ends({})).toEqual([[0, -100], [120, -100]]);
  });
  it('com drawStart, sai do canto; com drawBack, anda ao contrário', () => {
    // O canto de cima à direita fica a 200 px do começo: 200 / 1200.
    const corner = (200 / 1200) * 100;
    expect(ends({ drawStart: corner })).toEqual([[200, -100], [200, 20]]);
    expect(ends({ drawStart: corner, drawBack: true })).toEqual([[200, -100], [80, -100]]);
    expect(ends({ drawBack: true })).toEqual([[0, -100], [-120, -100]]);
  });
  it('a volta inteira continua inteira', () => {
    const whole = drawnLine(rect({ to: 100, drawStart: 37 }));
    const len = whole.polys.reduce((a, l) => a + l.pts.slice(1).reduce((b, q, i) => b + Math.hypot(q[0] - l.pts[i][0], q[1] - l.pts[i][1]), 0), 0);
    expect(len).toBeCloseTo(1200, 0);
  });
});

describe('surgimento de cada palavra, separado do movimento', () => {
  const g: GlyphInfo = { i: 0, n: 5, word: 0, words: 1, ch: 'A', x: 0, y: 0 };
  const alpha = (pick: TextFxPick, t: number) => textFxFrame({ id: 'ttl_a', duration: 4, textFx: { in: pick } as TextFx }, t, 5, 200)!.glyph(g)!.alpha;
  const base: TextFxPick = { effect: 'letterCurve', rise: 90, gap: 0, each: 1 };
  it('de fábrica, surge reto nos primeiros 40% do tempo da letra', () => {
    expect(alpha(base, 0.2)).toBeCloseTo(0.5, 5);
    expect(alpha(base, 0.4)).toBeCloseTo(1, 5);
  });
  it('fadeTime muda quanto do tempo ele leva e fadeEase a curva, sem mexer no movimento', () => {
    const slow: TextFxPick = { ...base, fadeTime: 100 };
    expect(alpha(slow, 0.2)).toBeCloseTo(0.2, 5);
    expect(alpha(slow, 0.8)).toBeCloseTo(0.8, 5);
    const soft: TextFxPick = { ...base, fadeTime: 100, fadeEase: 'easeInOut' };
    expect(alpha(soft, 0.2)).toBeLessThan(0.15);
    expect(alpha(soft, 0.5)).toBeCloseTo(0.5, 2);
    const at = (pick: TextFxPick) => textFxFrame({ id: 'ttl_a', duration: 4, textFx: { in: pick } as TextFx }, 0.3, 5, 200)!.glyph(g)!.dy;
    expect(at(soft)).toBe(at(base));
  });
  it('o valor de fábrica não fica guardado', () => {
    expect(normalizePick({ effect: 'letterCurve', fadeTime: 40, fadeEase: 'linear' }, 'in')).toEqual({ effect: 'letterCurve' });
    expect(normalizePick({ effect: 'letterCurve', fadeTime: 70, fadeEase: 'easeOut' }, 'in')).toEqual({ effect: 'letterCurve', fadeTime: 70, fadeEase: 'easeOut' });
    const p = run(createProject(), [{ op: 'addClip', clip: { kind: 'title', id: 't', text: 'um dois', start: 0, duration: 4 } } as Op]);
    expect(() => applyOps(p, [{ op: 'textEffect', clipId: 't', effect: 'letterCurve', fadeTime: 2 } as Op])).toThrow();
    expect(() => applyOps(p, [{ op: 'textEffect', clipId: 't', effect: 'letterCurve', fadeTime: 80, fadeEase: 'easeInOut' } as Op])).not.toThrow();
  });
});

describe('perspectiva própria', () => {
  const turned = (x: number, own: boolean) => run(createProject(), [box('q', { threeD: true, ...(own ? { ownPerspective: true } : {}) }), set('q', 'rotY', 50), set('q', 'x', x)]);
  it('sem ela, a mesma camada virada muda de largura longe do meio; com ela, fica igual e no mesmo lugar', () => {
    const [mid, far] = [span(turned(0, false), 'q'), span(turned(400, false), 'q')];
    expect(Math.abs(mid.width - far.width)).toBeGreaterThan(30);
    const [mid2, far2] = [span(turned(0, true), 'q'), span(turned(400, true), 'q')];
    expect(mid2.width).toBeCloseTo(mid.width, 3);
    expect(far2.width).toBeCloseTo(mid.width, 3);
    // O desenho inteiro andou 400 px, como andaria uma camada plana.
    expect(far2.mid - mid2.mid).toBeCloseTo(400, 3);
  });
  it('quem segue uma camada com ela vai junto, como uma peça só', () => {
    const p = run(createProject(), [box('pai', { threeD: true, ownPerspective: true }), box('f', { threeD: true, parentId: 'pai' }), set('pai', 'rotY', 50), set('f', 'y', 300)]);
    const at = (x: number) => span(run(p, [set('pai', 'x', x)]), 'f');
    expect(at(400).width).toBeCloseTo(at(0).width, 3);
    expect(at(400).mid - at(0).mid).toBeCloseTo(400, 3);
  });
  it('a exportação que recomeça (codificador trocado) esquece o andamento de antes', () => {
    const pace: PaceSample[] = [];
    for (let i = 1; i <= 6; i++) notePace(pace, { elapsed: i * 5, frames: i / 100, work: i / 100 });
    expect(pace.length).toBe(6);
    notePace(pace, { elapsed: 36, frames: 0.001, work: 0.001 });
    expect(pace).toEqual([{ elapsed: 36, frames: 0.001, work: 0.001 }]);
  });
});
