import { describe, expect, it } from 'vitest';
import { settle } from '../src/core/attach';
import { createProject, parseProject, type Project, type ShapeClip, type TitleClip } from '../src/core/model';
import { applyOps, OpValidationError, type Op } from '../src/core/operations';
import { colorToNum, evalClipProp } from '../src/core/properties';
import { frameWork, remainingByWork, workAt, WORK_BASE } from '../src/core/exportWork';
import { layerQuad, motionSamples, trailShots } from '../src/core/render';
import { reframeProject } from '../src/core/reframe';
import { rangeSignature } from '../src/core/renderCache';
import { lookClip, lookNow } from '../src/core/look';
import { drawnLine, pointsNow, shapePolys } from '../src/core/shapePath';
import { polyBox, polyLength } from '../src/core/svgPath';
import { projectedQuad, cameraAt, worldMatrix } from '../src/core/scene3d';

const run = (p: Project, ops: Op[]) => applyOps(p, ops).project;
const fails = (p: Project, op: Op) => {
  try {
    applyOps(p, [op]);
  } catch (e) {
    return (e as OpValidationError).errors.map((x) => x.message).join(' | ');
  }
  return '';
};
const clip = (p: Project, id: string) => p.clips.find((c) => c.id === id)!;
const shape = (p: Project, id: string) => clip(p, id) as ShapeClip;
const base = () => run(createProject(), [{ op: 'addClip', clip: { kind: 'shape', id: 's', start: 1, duration: 4, shape: { type: 'rect', width: 200, height: 100, color: '#ff0000' } } }]);

describe('visual com keyframe', () => {
  it('largura, cor e sombra animam e quem desenha lê os campos de sempre', () => {
    let p = run(base(), [
      { op: 'setKeyframes', clipId: 's', prop: 'shapeWidth', keys: [[0, 200], [1, 600]] },
      { op: 'setKeyframe', clipId: 's', prop: 'shapeColor', t: 0, v: '#ff0000' as unknown as number, ease: 'linear' },
      { op: 'setKeyframe', clipId: 's', prop: 'shapeColor', t: 1, v: '#0000ff' as unknown as number },
      { op: 'updateClip', clipId: 's', set: { shadow: { power: 0 } } },
      { op: 'setKeyframes', clipId: 's', prop: 'shadowPower', keys: [[0, 0], [2, 100]] },
    ]);
    const s = shape(settle(p, 1.5), 's');
    expect(s.shape.width).toBeCloseTo(400);
    expect(s.shape.color).toBe('#800080');
    expect(s.shadow!.power).toBeCloseTo(25);
    // O projeto guardado não muda.
    expect(shape(p, 's').shape.width).toBe(200);
    // Vai e volta do arquivo.
    p = parseProject(JSON.parse(JSON.stringify(p)));
    expect(shape(settle(p, 1.5), 's').shape.width).toBeCloseTo(400);
  });

  it('fixar o valor escreve no clipe, e o último ponto tirado deixa o valor dele', () => {
    let p = run(base(), [{ op: 'setProperty', clipId: 's', prop: 'shapeWidth', value: 320 }]);
    expect(shape(p, 's').shape.width).toBe(320);
    p = run(p, [{ op: 'setProperty', clipId: 's', prop: 'shapeColor', value: '#00ff00' as unknown as number }]);
    expect(shape(p, 's').shape.color).toBe('#00ff00');
    p = run(p, [{ op: 'setKeyframe', clipId: 's', prop: 'shapeColor', t: 1, v: colorToNum('#123456')! }]);
    const k = clip(p, 's').props.shapeColor.keyframes[0];
    p = run(p, [{ op: 'removeKeyframe', clipId: 's', prop: 'shapeColor', keyframeId: k.id }]);
    expect(shape(p, 's').shape.color).toBe('#123456');
    expect(clip(p, 's').props.shapeColor).toBeUndefined();
  });

  it('avisa como ligar a parte antes de animar', () => {
    expect(fails(base(), { op: 'setKeyframe', clipId: 's', prop: 'shapeStroke', t: 0, v: 5 })).toContain('"stroke"');
    expect(fails(base(), { op: 'setKeyframe', clipId: 's', prop: 'shadowX', t: 0, v: 5 })).toContain('"shadow":{}');
    expect(fails(base(), { op: 'setKeyframe', clipId: 's', prop: 'shapeColor', t: 0, v: 5 })).toContain('#rrggbb');
  });

  it('neon e espaço entre letras do título', () => {
    const p = run(createProject(), [
      { op: 'addClip', clip: { kind: 'title', id: 't', start: 0, duration: 3, text: 'Oi', style: { neon: { color: '#ff00ff' } as never } } },
      { op: 'setKeyframes', clipId: 't', prop: 'neonPower', keys: [[0, 0], [1, 100]] },
      { op: 'setKeyframes', clipId: 't', prop: 'letterSpacing', keys: [[0, 40], [1, 0]] },
    ]);
    const s = lookClip(clip(p, 't') as TitleClip, 0.5).style;
    expect(s.neon!.power).toBeCloseTo(50);
    expect(s.letterSpacing).toBeCloseTo(20);
    expect(lookNow(clip(p, 't'), 'neonSize', 0)).toBe(100);
  });
});

describe('linha', () => {
  it('os pontos dizem onde a linha fica, qualquer que seja o meio deles', () => {
    const p = run(createProject(), [{ op: 'addClip', clip: { kind: 'shape', id: 'l', start: 0, duration: 3, shape: { points: [[0, 0], [300, 100]], stroke: '#ffffff' } as never } }]);
    const c = shape(p, 'l');
    expect(c.shape.type).toBe('path');
    expect(c.shape.hollow).toBe(true);
    expect([evalClipProp(c, 'x', 0), evalClipProp(c, 'y', 0)]).toEqual([150, 50]);
    expect(pointsNow(c.shape).map((q) => q.map(Math.round))).toEqual([[-150, -50], [150, 50]]);
  });

  it('se desenha de 0 a 100% e a ponta acompanha', () => {
    const p = run(createProject(), [
      { op: 'addClip', clip: { kind: 'shape', id: 'l', start: 0, duration: 3, shape: { points: [[-200, 0], [200, 0]], tip: 'arrow', strokeWidth: 10 } as never } },
      { op: 'animate', clipId: 'l', preset: 'drawOn', duration: 1, ease: 'linear' },
    ]);
    const half = drawnLine(shape(settle(p, 0.5), 'l').shape);
    expect(half.end!.at[0]).toBeCloseTo(0, 0);
    expect(half.end!.angle).toBeCloseTo(0);
    // A linha para antes do bico da seta.
    expect(polyBox(half.polys)[0] + polyBox(half.polys)[2]).toBeLessThan(-10);
    expect(shape(settle(p, 2), 'l').shape.to).toBe(100);
  });

  it('contorno de retângulo e círculo com o tamanho certo', () => {
    const r = { type: 'rect' as const, width: 200, height: 100, radius: 0, color: '#fff' };
    expect(polyLength(shapePolys(r))).toBeCloseTo(600);
    expect(polyLength(shapePolys({ ...r, type: 'ellipse', height: 200 }))).toBeCloseTo(Math.PI * 200, 0);
    expect(polyLength(shapePolys({ ...r, radius: 50 }))).toBeCloseTo(200 + Math.PI * 100, 0);
  });

  it('desenho do SVG estica até o tamanho da forma, na proporção dele', () => {
    const p = run(createProject(), [{ op: 'addClip', clip: { kind: 'shape', id: 'd', start: 0, duration: 3, shape: { d: 'M0 0L24 0L24 12L0 12Z', color: '#00ff00' } as never } }]);
    const c = shape(p, 'd');
    expect([c.shape.width, c.shape.height]).toEqual([400, 200]);
    expect(polyBox(shapePolys(c.shape)).map(Math.round)).toEqual([-200, -100, 400, 200]);
    expect(c.shape.hollow).toBeUndefined();
  });

  it('presa em duas camadas, anda com elas', () => {
    const p = run(createProject(), [
      { op: 'addClip', clip: { kind: 'shape', id: 'a', start: 0, duration: 5, shape: { type: 'rect', width: 100, height: 100 } } },
      { op: 'addClip', clip: { kind: 'shape', id: 'b', start: 0, duration: 5, shape: { type: 'rect', width: 100, height: 100 } } },
      { op: 'setProperty', clipId: 'a', prop: 'x', value: -300 },
      { op: 'setKeyframes', clipId: 'b', prop: 'x', keys: [[0, 300], [1, 500]] },
      { op: 'addClip', clip: { kind: 'shape', id: 'l', start: 0, duration: 5, shape: { linkA: { clipId: 'a' }, linkB: { clipId: 'b' } } as never } },
    ]);
    const ends = (t: number) => {
      const c = shape(settle(p, t), 'l');
      return pointsNow(c.shape).map(([x, y]) => [Math.round(x + evalClipProp(c, 'x', t)), Math.round(y + evalClipProp(c, 'y', t))]);
    };
    expect(ends(0)).toEqual([[-250, 0], [250, 0]]);
    expect(ends(1)).toEqual([[-250, 0], [450, 0]]);
    // Em arco: a de baixo à direita recebe a linha pelo lado de onde a curva vem, não pelo de cima.
    const bent = run(p, [
      { op: 'updateClip', clipId: 'b', set: { shape: { width: 300, height: 80 } } },
      { op: 'setProperty', clipId: 'a', prop: 'y', value: -200 },
      { op: 'updateClip', clipId: 'l', set: { shape: { bend: 25 } } },
    ]);
    const tip = (() => {
      const c = shape(settle(bent, 0), 'l');
      const [x, y] = pointsNow(c.shape)[1];
      return [Math.round(x + evalClipProp(c, 'x', 0)), Math.round(y + evalClipProp(c, 'y', 0))];
    })();
    expect(tip).toEqual([150, 0]);
    // Mudar a camada em que ela se prende refaz o trecho pronto.
    const q = run(p, [{ op: 'setProperty', clipId: 'a', prop: 'x', value: -200 }]);
    expect(rangeSignature(q, 0, 1)).not.toBe(rangeSignature(p, 0, 1));
    expect(fails(p, { op: 'updateClip', clipId: 'l', set: { shape: { linkA: { clipId: 'l' } } } })).toContain('nela mesma');
  });
});

describe('cópias', () => {
  it('em fila e em grade, com atraso', () => {
    const p = run(base(), [
      { op: 'updateClip', clipId: 's', set: { repeat: { count: 6, cols: 3, x: 250, y: 150, delay: 0.1, fade: 50 } } },
      { op: 'setKeyframes', clipId: 's', prop: 'opacity', keys: [[0, 0], [0.2, 1]] },
    ]);
    const q = settle(p, 3).clips.filter((c) => c.id.startsWith('s'));
    expect(q.length).toBe(6);
    expect(q.map((c) => [evalClipProp(c, 'x', 3), evalClipProp(c, 'y', 3)])).toEqual([[0, 0], [250, 0], [500, 0], [0, 150], [250, 150], [500, 150]]);
    expect(evalClipProp(q[1], 'opacity', 3)).toBeCloseTo(0.5);
    // Em 0,25 s, a terceira (0,2 s depois) está começando a aparecer e a quarta ainda não existe.
    const early = settle(p, 1.25).clips.filter((c) => c.id.startsWith('s'));
    expect(early.length).toBe(3);
    expect(evalClipProp(early[2], 'opacity', 1.25)).toBeCloseTo(0.25 * 0.25);
  });

  it('o espalhado é sempre o mesmo com o mesmo sorteio', () => {
    const at = (seed: number) =>
      settle(run(base(), [{ op: 'updateClip', clipId: 's', set: { repeat: { count: 8, x: 0, scatter: 300, spin: 90, seed } } }]), 2).clips.map((c) => evalClipProp(c, 'x', 2));
    expect(at(1)).toEqual(at(1));
    expect(at(1)).not.toEqual(at(2));
  });

  it('um grupo repetido leva todas as camadas dele', () => {
    const p = run(base(), [
      { op: 'addClip', clip: { kind: 'title', id: 't', start: 1, duration: 4, text: 'A' } },
      { op: 'group', clipIds: ['s', 't'], id: 'g' },
      { op: 'updateClip', clipId: 'g', set: { repeat: { count: 3, x: 0, y: 200 } } },
    ]);
    const q = settle(p, 2);
    expect(q.clips.filter((c) => c.kind === 'title').map((c) => Math.round(evalClipProp(c, 'y', 2)))).toEqual([0, 200, 400]);
    expect(q.clips.filter((c) => c.id.startsWith('s')).length).toBe(3);
  });

  it('não vale para vídeo e respeita os limites', () => {
    expect(fails(base(), { op: 'updateClip', clipId: 's', set: { repeat: { count: 1000 } } })).toContain('count');
    expect(fails(base(), { op: 'updateClip', clipId: 's', set: { shadow: { color: 'azul' } } })).toContain('#rrggbb');
  });
});

describe('desfoque de movimento', () => {
  const moving = () =>
    run(base(), [
      { op: 'setKeyframes', clipId: 's', prop: 'x', keys: [[0, -600], [0.5, 600], [2, 600]] },
      { op: 'updateClip', clipId: 's', set: { motionBlur: 50 } },
    ]);
  it('só entra quando a camada anda, com mais passos quanto mais rápido', () => {
    const p = moving();
    const at = (t: number) => {
      const q = settle(p, t);
      return motionSamples(q, [clip(q, 's')], t);
    };
    const s = at(1.25)!;
    // 2400 px por segundo, 1/60 s aberta: 40 px de rastro.
    expect(s.length).toBeGreaterThan(20);
    const xs = s.map((q) => evalClipProp(q.clips[0], 'x', q.t));
    expect(xs.at(-1)! - xs[0]).toBeGreaterThan(30);
    expect(xs.at(-1)! - xs[0]).toBeLessThan(40);
    expect(xs.reduce((a, b) => a + b) / xs.length).toBeCloseTo(0, 0);
    expect(at(2)).toBeNull();
  });
  it('rascunho (trail: false) sai sem rastro, e a conta do trabalho de cada quadro segue o rastro', () => {
    const p = moving();
    const q = settle(p, 1.25);
    const n = motionSamples(q, [clip(q, 's')], 1.25)!.length;
    expect(motionSamples(q, [clip(q, 's')], 1.25, 1, { trail: false })).toBeNull();
    expect(trailShots(q, [clip(q, 's')], 1.25)).toBe(n);
    expect(trailShots(q, [clip(q, 's')], 1.25, 1, { trail: false })).toBe(1);
    expect(trailShots(q, [clip(q, 's')], 2)).toBe(1);
    // O quadro com rastro pesa as vezes que a camada é desenhada; parado ou em rascunho, uma vez só.
    expect(workAt(p, 1.25) - workAt(p, 1.25, 1, false)).toBe(n - 1);
    expect(workAt(p, 2)).toBe(workAt(p, 2, 1, false));
    expect(workAt(p, 2)).toBeGreaterThan(WORK_BASE);
    // Acumulado: cresce sempre, e o trecho em que a camada anda leva a maior parte do trabalho.
    const fps = p.settings.fps;
    const total = Math.round(2.5 * fps);
    const w = frameWork(p, fps, total);
    expect(w).toHaveLength(total + 1);
    expect(w[0]).toBe(0);
    for (let f = 0; f < total; f++) expect(w[f + 1]).toBeGreaterThan(w[f]);
    const one = (t: number) => w[Math.round(t * fps) + 1] - w[Math.round(t * fps)];
    expect(Math.abs(one(1.25) - workAt(p, 1.25))).toBeLessThan(2);
    expect(one(1.25)).toBeGreaterThan(one(2.2) + 10);
    const flat = frameWork(p, fps, total, 0, 1, false);
    expect(flat[total]).toBeLessThan(w[total] - 100);
    // A previsão: com 1/4 do trabalho feito em 10 s, faltam 30 s (e não o que a conta de quadros iguais diria).
    expect(remainingByWork(10, 0.25)).toBeCloseTo(30);
    expect(remainingByWork(10, 0)).toBeNull();
    expect(remainingByWork(0, 0.5)).toBeNull();
  });
  it('o canto que gira conta', () => {
    const p = run(base(), [
      { op: 'setKeyframes', clipId: 's', prop: 'rotZ', keys: [[0, 0], [1, 720]] },
      { op: 'updateClip', clipId: 's', set: { motionBlur: 50 } },
    ]);
    expect(motionSamples(p, [clip(p, 's')], 1.5)!.length).toBeGreaterThan(10);
  });
});

describe('câmera pronta', () => {
  const scene = (preset: string) =>
    run(createProject(), [
      { op: 'addClip', clip: { kind: 'shape', id: 'm', start: 0, duration: 4, threeD: true, shape: { type: 'rect', width: 400, height: 400 } } },
      { op: 'addClip', clip: { kind: 'camera', id: 'cam', start: 0, duration: 4 } },
      { op: 'animate', clipId: 'cam', preset: preset as never },
    ]);
  const quad = (p: Project, t: number) => projectedQuad(cameraAt(p, t), p.settings.width, p.settings.height, worldMatrix(p, clip(p, 'm') as ShapeClip, t), 400, 400)!;
  const width = (q: { x: number; y: number }[]) => Math.hypot(q[1].x - q[0].x, q[1].y - q[0].y);
  it('subir e descer continuam olhando para o meio', () => {
    for (const preset of ['craneUp', 'craneDown']) {
      const p = scene(preset);
      for (const t of [0, 1, 2, 3.99]) {
        const q = quad(p, t);
        const cy = q.reduce((n, v) => n + v.y, 0) / 4;
        expect(Math.abs(cy - p.settings.height / 2)).toBeLessThan(p.settings.height * 0.05);
      }
      // No mundo, y cresce para cima.
      const up = cameraAt(p, 3.99).world[13] - cameraAt(p, 0).world[13];
      expect(Math.sign(up)).toBe(preset === 'craneUp' ? 1 : -1);
    }
  });
  it('a vertigem não muda o tamanho do que está no meio', () => {
    const p = scene('vertigo');
    for (const t of [0.7, 1.9, 3.9]) expect(width(quad(p, t))).toBeCloseTo(width(quad(p, 0)), -0.5);
  });
});

it('trocar o formato leva sombra, cópias e linha na proporção', () => {
  const p = run(base(), [
    { op: 'updateClip', clipId: 's', set: { shadow: { x: 20, y: 40, blur: 60 }, repeat: { count: 3, x: 100 } } },
    { op: 'setKeyframes', clipId: 's', prop: 'shapeHeight', keys: [[0, 100], [1, 200]] },
  ]);
  const { width, height } = p.settings;
  reframeProject(p, width / 2, height / 2);
  const c = shape(p, 's');
  expect([c.shadow!.x, c.shadow!.y, c.shadow!.blur, c.repeat!.x]).toEqual([10, 20, 30, 50]);
  expect(c.props.shapeHeight.keyframes.map((k) => k.v)).toEqual([50, 100]);
  expect(layerQuad(p, c, 1)).toBeTruthy();
});
