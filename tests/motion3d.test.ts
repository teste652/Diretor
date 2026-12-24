import { describe, expect, it } from 'vitest';
import { compactClip } from '../src/core/api';
import { type ImageClip, type Project, type ShapeClip, type TitleClip, createProject, parseProject } from '../src/core/model';
import { ANIMATION_PRESETS, applyOps, describeOp } from '../src/core/operations';
import { bounce, ease, evalProp, spring } from '../src/core/properties';
import { drawItemsAt, renderFrame } from '../src/core/render';
import { rangeSignature } from '../src/core/renderCache';
import { activeCamera, apply, cameraAt, cameraDistance, compose, followers, invert, multiply, paintOrder, project, projectedQuad, worldMatrix } from '../src/core/scene3d';
import { clip, fails, run } from './fixtures';

const W = 1280;
const H = 720;

/** Projeto 1280×720 com o vídeo v1 [0, 10), o título t1 [0, 10) e a forma s1 [0, 10). */
function scene(): Project {
  return applyOps(createProject(), [
    { op: 'addMedia', media: { id: 'm1', path: '/v/a.mp4', name: 'a.mp4', duration: 20, width: 1280, height: 720, hasAudio: true } },
    { op: 'addMedia', media: { id: 'im', path: '/v/logo.png', name: 'logo.png', duration: 0, width: 256, height: 128, hasAudio: false, still: true } },
    { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', start: 0, duration: 10 } },
    { op: 'addClip', clip: { kind: 'title', id: 't1', text: 'EM 3D', start: 0, duration: 10 } },
    { op: 'addClip', clip: { kind: 'shape', id: 's1', start: 0, duration: 10 } },
  ]).project;
}

const near = (a: number, b: number, tol = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(tol);

describe('espaço 3D: contas', () => {
  it('as matrizes batem: inversa e composição', () => {
    const m = compose([10, -20, 30], [0.3, -0.7, 1.1], [2, 2, 2]);
    const back = apply(invert(m), apply(m, [5, 6, 7]));
    near(back[0], 5, 1e-9);
    near(back[1], 6, 1e-9);
    near(back[2], 7, 1e-9);
    const two = multiply(compose([1, 0, 0], [0, 0, 0], [1, 1, 1]), compose([0, 2, 0], [0, 0, 0], [1, 1, 1]));
    expect(apply(two, [0, 0, 0])).toEqual([1, 2, 0]);
  });

  it('a câmera padrão mostra o plano z = 0 pixel por pixel, como a tela Editar', () => {
    const p = run(scene(), [
      { op: 'updateClip', clipId: 't1', set: { threeD: true } },
      { op: 'setProperty', clipId: 't1', prop: 'x', value: 100 },
      { op: 'setProperty', clipId: 't1', prop: 'y', value: -50 },
    ]);
    const cam = cameraAt(p, 1);
    expect(cam.clip).toBeNull();
    near(cam.focal, cameraDistance(W, H));
    const s = project(cam, W, H, apply(worldMatrix(p, clip(p, 't1') as TitleClip, 1), [0, 0, 0]))!;
    near(s.x, W / 2 + 100);
    near(s.y, H / 2 - 50);
    // Um canto de um plano 200×100 sem giro fica 100 e 50 px do meio dele.
    const q = projectedQuad(cam, W, H, worldMatrix(p, clip(p, 't1') as TitleClip, 1), 200, 100)!;
    near(q[0].x, W / 2);
    near(q[0].y, H / 2 - 100);
  });

  it('Z positivo vem para perto (fica maior) e giro Y de 90° deixa o plano de lado', () => {
    const p = run(scene(), [
      { op: 'updateClip', clipId: 's1', set: { threeD: true } },
      { op: 'setProperty', clipId: 's1', prop: 'z', value: 500 },
    ]);
    const cam = cameraAt(p, 0);
    const q = projectedQuad(cam, W, H, worldMatrix(p, clip(p, 's1') as ShapeClip, 0), 200, 100)!;
    expect(q[1].x - q[0].x).toBeGreaterThan(200);
    const p2 = run(p, [
      { op: 'setProperty', clipId: 's1', prop: 'z', value: 0 },
      { op: 'setProperty', clipId: 's1', prop: 'rotY', value: 90 },
    ]);
    const q2 = projectedQuad(cam, W, H, worldMatrix(p2, clip(p2, 's1') as ShapeClip, 0), 200, 100)!;
    expect(Math.abs(q2[1].x - q2[0].x)).toBeLessThan(1);
  });

  it('a camada seguida leva a outra junto (posição e giro)', () => {
    const p = run(scene(), [
      { op: 'updateClip', clipId: 't1', set: { threeD: true } },
      { op: 'updateClip', clipId: 's1', set: { threeD: true, parentId: 't1' } },
      { op: 'setProperty', clipId: 's1', prop: 'x', value: 100 },
      { op: 'setProperty', clipId: 't1', prop: 'x', value: 50 },
      { op: 'setProperty', clipId: 't1', prop: 'rotZ', value: 90 },
    ]);
    // O título está em x = 50 e gira 90° (horário na tela): o +100 da forma passa a apontar para baixo.
    const o = apply(worldMatrix(p, clip(p, 's1') as ShapeClip, 0), [0, 0, 0]);
    near(o[0], 50, 1e-6);
    near(o[1], -100, 1e-6);
    expect(followers(p, 't1').map((c) => c.id)).toEqual(['s1']);
    // Desligar o 3D da seguida: a ligação fica guardada, mas não vale até o 3D voltar.
    const off = run(p, [{ op: 'updateClip', clipId: 't1', set: { threeD: false } }]);
    expect((clip(off, 's1') as ShapeClip).parentId).toBe('t1');
    near(apply(worldMatrix(off, clip(off, 's1') as ShapeClip, 0), [0, 0, 0])[0], 100);
  });

  it('a câmera: zoom aproxima, posição anda e o giro orbita em volta do ponto que ela olha', () => {
    const p = run(scene(), [
      { op: 'updateClip', clipId: 't1', set: { threeD: true } },
      { op: 'setProperty', clipId: 't1', prop: 'x', value: 100 },
      { op: 'addClip', clip: { kind: 'camera', id: 'cam', start: 0, duration: 10 } },
    ]);
    expect(clip(p, 'cam').name).toBe('Câmera 1');
    expect(activeCamera(p, 1)?.id).toBe('cam');
    const at = (q: Project) => project(cameraAt(q, 1), W, H, apply(worldMatrix(q, clip(q, 't1') as TitleClip, 1), [0, 0, 0]))!;
    near(at(p).x, W / 2 + 100);
    const z2 = run(p, [{ op: 'setProperty', clipId: 'cam', prop: 'zoom', value: 200 }]);
    near(at(z2).x, W / 2 + 200);
    const moved = run(p, [{ op: 'setProperty', clipId: 'cam', prop: 'x', value: 100 }]);
    near(at(moved).x, W / 2);
    // Órbita: o meio do quadro (o ponto que a câmera olha) continua no meio.
    const orbit = run(p, [{ op: 'setProperty', clipId: 'cam', prop: 'rotY', value: 30 }]);
    const mid = project(cameraAt(orbit, 1), W, H, [0, 0, 0])!;
    near(mid.x, W / 2, 1e-6);
    near(mid.y, H / 2, 1e-6);
    expect(at(orbit).x).toBeLessThan(W / 2 + 100);
    // Faixa Câmera escondida: vale a câmera padrão.
    const hidden = run(p, [{ op: 'updateTrack', trackId: 'trk_camera', set: { hidden: true } }]);
    expect(activeCamera(hidden, 1)).toBeNull();
  });

  it('camadas 3D seguidas viram uma cena; uma camada plana no meio separa as cenas', () => {
    const p = run(scene(), [
      { op: 'updateClip', clipId: 'v1', set: { threeD: true } },
      { op: 'updateClip', clipId: 's1', set: { threeD: true } },
    ]);
    expect(drawItemsAt(p, 1).map((l) => (l.kind === 'scene' ? `cena:${l.clips.map((c) => c.id).join('+')}` : l.kind === 'clip' ? l.clip.id : 'tr'))).toEqual([
      'cena:v1+s1',
      't1',
    ]);
    const all = run(p, [{ op: 'updateClip', clipId: 't1', set: { threeD: true } }]);
    expect(drawItemsAt(all, 1).map((l) => l.kind)).toEqual(['scene']);
    // Gráficos (imagem e forma) ficam entre o vídeo e o texto.
    const flat = scene();
    expect(drawItemsAt(flat, 1).map((l) => (l.kind === 'clip' ? l.clip.id : l.kind))).toEqual(['v1', 's1', 't1']);
  });
});

describe('suavização: mola e pulo', () => {
  it('começam em 0, terminam em 1 e a mola passa do ponto', () => {
    for (const f of [spring, bounce]) {
      expect(f(0)).toBe(0);
      near(f(1), 1, 1e-9);
    }
    let max = 0;
    for (let i = 0; i <= 100; i++) max = Math.max(max, spring(i / 100));
    expect(max).toBeGreaterThan(1.15);
    expect(max).toBeLessThan(1.35);
    // O pulo nunca passa de 1 e quica (desce depois de subir).
    let prev = 0;
    let down = 0;
    for (let i = 1; i <= 100; i++) {
      const v = bounce(i / 100);
      expect(v).toBeLessThanOrEqual(1 + 1e-9);
      if (v < prev - 1e-9) down++;
      prev = v;
    }
    expect(down).toBeGreaterThan(0);
    expect(ease('spring', 2)).toBe(1);
  });

  it('um ponto com mola anima pela curva e termina no valor do ponto seguinte', () => {
    const ap = {
      value: 0,
      keyframes: [
        { id: 'a', t: 0, v: -90, ease: 'spring' as const },
        { id: 'b', t: 0.8, v: 0, ease: 'linear' as const },
      ],
    };
    expect(evalProp(ap, 0, 0)).toBe(-90);
    expect(evalProp(ap, 0.2, 0)).toBeGreaterThan(0);
    near(evalProp(ap, 0.8, 0), 0);
  });
});

describe('operações da tela Motion 3D', () => {
  it('forma, imagem, câmera e texto 3D entram com o que precisam', () => {
    const p = run(scene(), [
      { op: 'addClip', clip: { kind: 'shape', id: 's2', shape: { type: 'ellipse', width: 300, height: 300, color: '#ff0000' }, threeD: true, solid: { depth: 30 } } },
      { op: 'addClip', clip: { kind: 'image', id: 'i1', mediaId: 'im', start: 2 } },
      { op: 'addClip', clip: { kind: 'title', id: 't2', text: 'Olá', threeD: true, solid: { depth: 60, material: 'metal' } } },
    ]);
    const s2 = clip(p, 's2') as ShapeClip;
    expect(s2.shape).toEqual({ type: 'ellipse', width: 300, height: 300, radius: 36, color: '#ff0000' });
    expect(s2.solid).toEqual({ depth: 30, bevel: 6, material: 'brilho' });
    expect(s2.trackId).toBe('trk_graphics');
    expect([clip(p, 'i1').start, clip(p, 'i1').duration, clip(p, 'i1').trackId]).toEqual([2, 5, 'trk_graphics']);
    expect((clip(p, 't2') as TitleClip).solid).toEqual({ depth: 60, bevel: 6, material: 'metal' });
    expect(describeOp({ op: 'addClip', clip: { kind: 'title', text: 'Olá', threeD: true } })).toBe('Adicionar texto 3D "Olá"');
  });

  it('recusa o que não serve, com a orientação certa', () => {
    expect(fails(scene(), [{ op: 'setKeyframe', clipId: 't1', prop: 'rotY', t: 0, v: 30 }])).toMatch(/3D da camada ligado.*threeD/);
    expect(fails(scene(), [{ op: 'addClip', clip: { kind: 'image', mediaId: 'm1' } }])).toMatch(/não é uma imagem/);
    expect(fails(scene(), [{ op: 'addClip', clip: { kind: 'caption', text: 'x', threeD: true } }])).toMatch(/não vai para o espaço 3D/);
    expect(fails(scene(), [{ op: 'updateClip', clipId: 't1', set: { solid: { depth: 5000 } } }])).toMatch(/solid.depth/);
    expect(fails(scene(), [{ op: 'updateClip', clipId: 'v1', set: { solid: { depth: 5 } } }])).toMatch(/só para título, forma e imagem/);
    expect(fails(scene(), [{ op: 'updateClip', clipId: 't1', set: { solid: { side: 'não é cor!' } } }])).toMatch(/solid.side/);
    expect(fails(scene(), [{ op: 'updateClip', clipId: 's1', set: { shape: { type: 'star' as never } } }])).toMatch(/shape.type/);
    // Volta: t1 segue s1 e s1 seguiria t1.
    const linked = run(scene(), [{ op: 'updateClip', clipId: 't1', set: { parentId: 's1' } }]);
    expect(fails(linked, [{ op: 'updateClip', clipId: 's1', set: { parentId: 't1' } }])).toMatch(/volta/);
    expect(fails(scene(), [{ op: 'animate', clipId: 't1', preset: 'spinIn' }])).toMatch(/animação 3D/);
    expect(fails(scene(), [{ op: 'animate', clipId: 't1', preset: 'orbit' }])).toMatch(/é da câmera/);
    const cam = run(scene(), [{ op: 'addClip', clip: { kind: 'camera', id: 'cam' } }]);
    expect(fails(cam, [{ op: 'animate', clipId: 'cam', preset: 'fadeIn' }])).toMatch(/A câmera aceita/);
    expect(fails(cam, [{ op: 'updateClip', clipId: 'cam', set: { threeD: true } }])).toMatch(/sempre no 3D/);
  });

  it('imagem com volume (logo girando em 3D): entra, muda a lateral, volta a plana e é vista pela IA', () => {
    const p = run(scene(), [
      { op: 'addClip', clip: { kind: 'image', id: 'i1', mediaId: 'im', threeD: true, solid: { depth: 30, material: 'fosco' } } },
      { op: 'animate', clipId: 'i1', preset: 'turntable' },
    ]);
    const img = clip(p, 'i1') as ImageClip;
    expect(img.solid).toEqual({ depth: 30, bevel: 6, material: 'fosco' });
    expect(img.props.rotY.keyframes.length).toBeGreaterThanOrEqual(2);
    expect(compactClip(img, true)).toMatchObject({ threeD: true, solid: { depth: 30, material: 'fosco' } });
    // Lateral numa cor escolhida e de volta para a automática ("" tira).
    const gold = run(p, [{ op: 'updateClip', clipId: 'i1', set: { solid: { side: '#d4a017' } } }]);
    expect((clip(gold, 'i1') as ImageClip).solid).toEqual({ depth: 30, bevel: 6, material: 'fosco', side: '#d4a017' });
    expect(rangeSignature(gold, 0, 4)).not.toBe(rangeSignature(p, 0, 4));
    const auto = run(gold, [{ op: 'updateClip', clipId: 'i1', set: { solid: { side: '' } } }]);
    expect((clip(auto, 'i1') as ImageClip).solid).toEqual({ depth: 30, bevel: 6, material: 'fosco' });
    // Salvar e abrir guarda o volume e a cor da lateral; null deixa a imagem plana.
    expect(parseProject(JSON.parse(JSON.stringify(gold))).clips).toEqual(gold.clips);
    expect((clip(run(p, [{ op: 'updateClip', clipId: 'i1', set: { solid: null } }]), 'i1') as ImageClip).solid).toBeUndefined();
  });

  it('girar e aparecer com mola, câmera aproximando e girando', () => {
    const p = run(scene(), [
      { op: 'updateClip', clipId: 't1', set: { threeD: true } },
      { op: 'animate', clipId: 't1', preset: 'spinIn' },
      { op: 'addClip', clip: { kind: 'camera', id: 'cam', start: 0, duration: 4 } },
      { op: 'animate', clipId: 'cam', preset: 'pushIn' },
    ]);
    const rot = clip(p, 't1').props.rotY.keyframes;
    expect(rot.map((k) => [k.t, k.v, k.ease])).toEqual([
      [0, -90, 'spring'],
      [0.8, 0, 'linear'],
    ]);
    expect(clip(p, 'cam').props.zoom.keyframes.map((k) => [k.t, k.v])).toEqual([
      [0, 100],
      [4, 125],
    ]);
    expect(ANIMATION_PRESETS.filter((x) => x.needs).length).toBeGreaterThanOrEqual(8);
  });

  it('apagar a camada seguida solta a outra; dividir e cortar trechos valem para as camadas novas', () => {
    const p = run(scene(), [
      { op: 'updateClip', clipId: 't1', set: { threeD: true } },
      { op: 'updateClip', clipId: 's1', set: { threeD: true, parentId: 't1' } },
      { op: 'removeClip', clipId: 't1' },
    ]);
    expect((clip(p, 's1') as ShapeClip).parentId).toBeUndefined();
    const cut = run(scene(), [
      { op: 'addClip', clip: { kind: 'camera', id: 'cam', start: 0, duration: 10 } },
      { op: 'removeRanges', ranges: [[2, 4]] },
    ]);
    expect([clip(cut, 'cam').duration, clip(cut, 's1').duration]).toEqual([8, 8]);
    const split = run(scene(), [{ op: 'splitClip', clipId: 's1', at: 5, newId: 's1b' }]);
    expect((clip(split, 's1b') as ShapeClip).shape.type).toBe('rect');
  });

  it('salvar e abrir guarda tudo; projeto antigo ganha as faixas Gráficos e Câmera no lugar certo', () => {
    const p = run(scene(), [
      { op: 'updateClip', clipId: 't1', set: { threeD: true, solid: { depth: 50, bevel: 4, material: 'fosco' } } },
      { op: 'updateClip', clipId: 's1', set: { threeD: true, parentId: 't1' } },
      { op: 'setKeyframe', clipId: 't1', prop: 'rotY', t: 0, v: -90, ease: 'spring' },
      { op: 'addClip', clip: { kind: 'image', id: 'i1', mediaId: 'im' } },
      { op: 'addClip', clip: { kind: 'camera', id: 'cam' } },
      { op: 'setProperty', clipId: 'cam', prop: 'zoom', value: 150 },
    ]);
    const back = parseProject(JSON.parse(JSON.stringify(p)));
    expect(back.clips).toEqual(p.clips);
    expect(back.media.find((m) => m.id === 'im')).toMatchObject({ still: true, duration: 0, hasAudio: false });
    const old = JSON.parse(JSON.stringify(createProject()));
    old.tracks = old.tracks.filter((t: { kind: string }) => t.kind !== 'graphics' && t.kind !== 'camera');
    expect(parseProject(old).tracks.map((t) => t.kind)).toEqual(['video', 'graphics', 'text', 'captions', 'effects', 'camera', 'sfx', 'voice', 'sounds', 'audio']);
    // Ligação que fecha uma volta ou aponta para quem não existe sai ao abrir.
    const bad = JSON.parse(JSON.stringify(p));
    bad.clips.find((c: { id: string }) => c.id === 't1').parentId = 's1';
    const fixed = parseProject(bad);
    expect([(clip(fixed, 't1') as TitleClip).parentId, (clip(fixed, 's1') as ShapeClip).parentId].filter(Boolean)).toHaveLength(1);
  });

  it('o que o Claude vê e a chave do cache de render', () => {
    const p = run(scene(), [{ op: 'updateClip', clipId: 't1', set: { threeD: true, solid: { depth: 40 } } }]);
    expect(compactClip(clip(p, 't1'), true)).toMatchObject({ threeD: true, solid: { depth: 40, bevel: 6, material: 'brilho' } });
    expect(compactClip(clip(p, 's1'), true)).toMatchObject({ shape: { type: 'rect' } });
    const a = rangeSignature(scene(), 0, 4);
    expect(rangeSignature(p, 0, 4)).not.toBe(a);
    // Mexer na camada seguida muda a chave da que segue, mesmo se ela estivesse fora do trecho.
    const linked = run(p, [
      { op: 'updateClip', clipId: 's1', set: { threeD: true, parentId: 't1' } },
      { op: 'updateClip', clipId: 't1', set: { start: 6, duration: 4 } },
    ]);
    const moved = run(linked, [{ op: 'setProperty', clipId: 't1', prop: 'x', value: 300 }]);
    expect(rangeSignature(moved, 0, 4)).not.toBe(rangeSignature(linked, 0, 4));
  });
});

describe('desenho no canvas comum', () => {
  it('forma e imagem planas no lugar certo; sem o gancho 3D, a cena sai plana', () => {
    const calls: string[] = [];
    const ctx = {
      canvas: { width: W, height: H },
      save() {},
      restore() {},
      setTransform() {},
      translate() {},
      scale() {},
      fillRect() {},
      beginPath() {},
      rect(x: number, y: number, w: number, h: number) {
        calls.push(`rect ${x},${y},${w},${h}`);
      },
      ellipse() {
        calls.push('ellipse');
      },
      moveTo() {},
      arcTo() {},
      closePath() {},
      fill() {
        calls.push('fill');
      },
      drawImage(_img: unknown, x: number, y: number, w: number, h: number) {
        calls.push(`img ${x},${y},${w},${h}`);
      },
      measureText: (s: string) => ({ width: s.length * 10 }),
      fillText() {},
      clip() {},
      set fillStyle(_v: string) {},
      set globalAlpha(_v: number) {},
      set font(_v: string) {},
      set textBaseline(_v: string) {},
      set textAlign(_v: string) {},
      set shadowColor(_v: string) {},
      set shadowBlur(_v: number) {},
      set shadowOffsetY(_v: number) {},
    } as unknown as CanvasRenderingContext2D;
    const p = run(scene(), [
      { op: 'updateClip', clipId: 's1', set: { shape: { radius: 0, width: 100, height: 50 } } },
      { op: 'addClip', clip: { kind: 'image', id: 'i1', mediaId: 'im', start: 0 } },
      { op: 'removeClip', clipId: 'v1' },
    ]);
    renderFrame(ctx, p, 1, {
      getVideoFrame: () => null,
      getImage: (c: ImageClip) => (c.mediaId === 'im' ? { image: {} as CanvasImageSource, width: 256, height: 128 } : null),
    });
    expect(calls).toContain(`rect ${W / 2 - 50},${H / 2 - 25},100,50`);
    expect(calls).toContain(`img ${W / 2 - 128},${H / 2 - 64},256,128`);
    // 3D sem o gancho: as mesmas camadas, planas.
    calls.length = 0;
    const p3 = run(p, [{ op: 'updateClip', clipId: 's1', set: { threeD: true } }]);
    renderFrame(ctx, p3, 1, { getVideoFrame: () => null, getImage: () => null });
    expect(calls).toContain(`rect ${W / 2 - 50},${H / 2 - 25},100,50`);
    let seen = 0;
    renderFrame(ctx, p3, 1, {
      getVideoFrame: () => null,
      scene3d: (sc) => {
        seen = sc.nodes.length;
        return {} as CanvasImageSource;
      },
    });
    expect(seen).toBe(1);
  });
});

describe('ordem de pintura das camadas 3D', () => {
  type V = [number, number, number];
  /** Um cartão w × h no espaço (px), girado em Y. */
  const card = (x: number, y: number, z: number, w: number, h: number, rotY = 0) => {
    const m = compose([x, y, z], [0, (rotY * Math.PI) / 180, 0], [1, 1, 1]);
    return ([[-w / 2, h / 2, 0], [w / 2, h / 2, 0], [w / 2, -h / 2, 0], [-w / 2, -h / 2, 0]] as V[]).map((c) => apply(m, c)) as unknown as readonly [V, V, V, V];
  };
  const order = (...quads: ReturnType<typeof card>[]) => paintOrder(quads, cameraAt(scene(), 1), W, H);

  it('no mesmo plano vale a ordem das camadas; em planos paralelos, a mais perto fica na frente', () => {
    expect(order(card(0, 0, 0, 400, 400), card(100, 0, 0, 100, 50))).toEqual([0, 1]);
    expect(order(card(0, 0, 50, 100, 50), card(0, 0, 0, 400, 400))).toEqual([1, 0]);
  });

  it('o texto colado num cartão girado fica na frente dele, mesmo no lado que vai para longe', () => {
    // O meio do texto está mais longe da câmera que o meio do cartão: pelo meio, ele sumiria atrás.
    const m = compose([0, 0, 0], [0, Math.PI / 4, 0], [1, 1, 1]);
    const at = (x: number) => apply(m, [x, 0, 2]);
    for (const x of [-180, 180]) {
      const [px, py, pz] = at(x);
      expect(order(card(0, 0, 0, 500, 300, 45), card(px, py, pz, 100, 40, 45))).toEqual([0, 1]);
      expect(order(card(px, py, pz, 100, 40, 45), card(0, 0, 0, 500, 300, 45))).toEqual([1, 0]);
    }
  });

  it('toda camada tem um lugar, mesmo quando se atravessam', () => {
    const r = order(card(0, 0, 0, 300, 300, 60), card(0, 0, 0, 300, 300, -60), card(0, 0, 10, 300, 300, 0));
    expect([...r].sort()).toEqual([0, 1, 2]);
  });
});

describe('mistura numa camada 3D', () => {
  it('vira cena própria, para se misturar com o que está atrás', () => {
    const p = run(scene(), [
      { op: 'updateClip', clipId: 't1', set: { threeD: true } },
      { op: 'updateClip', clipId: 's1', set: { threeD: true } },
    ]);
    expect(drawItemsAt(p, 1).filter((l) => l.kind === 'scene')).toHaveLength(1);
    const q = run(p, [{ op: 'updateClip', clipId: 't1', set: { blend: 'multiply' } }]);
    const scenes = drawItemsAt(q, 1).filter((l) => l.kind === 'scene');
    expect(scenes).toHaveLength(2);
    expect(scenes.find((l) => l.clips[0].id === 't1')?.soft).toBe(true);
  });
});
