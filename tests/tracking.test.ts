import { describe, expect, it } from 'vitest';
import { createProject } from '../src/core/model';
import { applyOps } from '../src/core/operations';
import { evalProp } from '../src/core/properties';
import { downsample, followCandidates, followOps, type Gray, LOST_SCORE, objectOnScreen, reducePath, regionOnVideo, smoothPath, RegionTracker, type TrackData, trackAt, trackStore } from '../src/core/tracking';
import { OpValidationError, describeOp } from '../src/core/operations';
import { clip } from './fixtures';

/** Ruído fixo (sempre o mesmo) para o fundo e o desenho do objeto. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Quadro 320×180: fundo com ruído suave e um quadrado de 36 px com desenho próprio centrado em (cx, cy). */
function frame(cx: number, cy: number, bg: Uint8Array, obj: Uint8Array, W = 320, H = 180, S = 36): Gray {
  const data = new Uint8Array(bg);
  for (let j = 0; j < S; j++)
    for (let i = 0; i < S; i++) {
      // O objeto em posição com fração de pixel (mistura bilinear dos vizinhos).
      const x = cx - S / 2 + i;
      const y = cy - S / 2 + j;
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const fx = x - x0;
      const fy = y - y0;
      const v = obj[j * S + i];
      for (const [dx, dy, wgt] of [
        [0, 0, (1 - fx) * (1 - fy)],
        [1, 0, fx * (1 - fy)],
        [0, 1, (1 - fx) * fy],
        [1, 1, fx * fy],
      ] as const) {
        const px = x0 + dx;
        const py = y0 + dy;
        if (px < 0 || py < 0 || px >= W || py >= H) continue;
        const o = py * W + px;
        data[o] = Math.round(data[o] * (1 - wgt) + v * wgt);
      }
    }
  return { w: W, h: H, data };
}

function scene(W = 320, H = 180, S = 36) {
  const r = rng(7);
  const bg = new Uint8Array(W * H);
  // Fundo: manchas largas (blocos de 8 px) com um pouco de grão.
  const blocks = Array.from({ length: Math.ceil(W / 8) * Math.ceil(H / 8) }, () => 60 + r() * 80);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) bg[y * W + x] = Math.round(blocks[Math.floor(y / 8) * Math.ceil(W / 8) + Math.floor(x / 8)] + r() * 10);
  const obj = new Uint8Array(S * S);
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) obj[j * S + i] = ((i >> 2) + (j >> 2)) % 2 ? 230 : 20 + Math.round(r() * 30);
  return { bg, obj };
}

describe('rastreio: achar a região quadro a quadro', () => {
  it('segue um objeto andando (com fração de pixel) a menos de um terço de pixel', () => {
    const { bg, obj } = scene();
    const path = (i: number) => ({ x: 60 + i * 2.3, y: 90 + 30 * Math.sin(i / 9) });
    const p0 = path(0);
    const tr = new RegionTracker(frame(p0.x, p0.y, bg, obj), { cx: p0.x - 0.5, cy: p0.y - 0.5, w: 36, h: 36 });
    expect(tr.flat).toBe(false);
    let worst = 0;
    for (let i = 1; i <= 80; i++) {
      const q = path(i);
      const r = tr.next(frame(q.x, q.y, bg, obj));
      expect(r.score).toBeGreaterThan(0.7);
      worst = Math.max(worst, Math.hypot(r.cx - (q.x - 0.5), r.cy - (q.y - 0.5)));
    }
    expect(worst).toBeLessThan(0.34);
  });

  it('segue um movimento rápido (12 px por quadro) e uma região grande (dois níveis)', () => {
    const { bg, obj } = scene(640, 360, 120);
    const big = new Uint8Array(120 * 120);
    for (let j = 0; j < 120; j++) for (let i = 0; i < 120; i++) big[j * 120 + i] = obj[(j % 36) * 36 + (i % 36)] ?? 0;
    const tr = new RegionTracker(frame(100, 180, bg, big, 640, 360, 120), { cx: 99.5, cy: 179.5, w: 120, h: 120 });
    let worst = 0;
    for (let i = 1; i <= 30; i++) {
      const x = 100 + i * 12;
      const r = tr.next(frame(x, 180, bg, big, 640, 360, 120));
      worst = Math.max(worst, Math.hypot(r.cx - (x - 0.5), r.cy - 179.5));
    }
    expect(worst).toBeLessThan(0.5);
  });

  it('perde o objeto quando ele sai do quadro, e uma parede lisa não tem o que seguir', () => {
    const { bg, obj } = scene();
    const tr = new RegionTracker(frame(160, 90, bg, obj), { cx: 159.5, cy: 89.5, w: 36, h: 36 });
    // Sumiu: o mesmo fundo sem o objeto.
    const r = tr.next({ w: 320, h: 180, data: new Uint8Array(bg) });
    expect(r.score).toBeLessThan(LOST_SCORE);
    expect(tr.lost).toBe(1);
    const flat = new RegionTracker({ w: 320, h: 180, data: new Uint8Array(320 * 180).fill(128) }, { cx: 160, cy: 90, w: 40, h: 40 });
    expect(flat.flat).toBe(true);
  });

  it('reduzir o quadro apaga o desenho fino (cada pixel é a média de um bloco maior que a casa dele)', () => {
    const data = new Uint8Array(16 * 16);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) data[y * 16 + x] = (x + y) % 2 ? 200 : 0;
    const d = downsample({ w: 16, h: 16, data }, 4);
    expect([d.w, d.h]).toEqual([4, 4]);
    expect([...d.data].every((v) => Math.abs(v - 100) <= 13)).toBe(true);
    const flat = downsample({ w: 8, h: 8, data: new Uint8Array(64).fill(77) }, 2);
    expect([...flat.data].every((v) => v === 77)).toBe(true);
  });
});

describe('rastreio: do caminho para pontos editáveis', () => {
  it('Douglas–Peucker guarda as pontas e as curvas, e tira o que a reta já acompanha', () => {
    const line = Array.from({ length: 50 }, (_, i) => ({ t: i / 30, x: i * 2, y: 10 }));
    expect(reducePath(line, 0.5)).toHaveLength(2);
    const curve = Array.from({ length: 91 }, (_, i) => ({ t: i / 30, x: 100 * Math.cos(i / 15), y: 100 * Math.sin(i / 15) }));
    const kept = reducePath(curve, 0.5);
    expect(kept.length).toBeGreaterThan(4);
    expect(kept.length).toBeLessThan(40);
    // Entre os pontos guardados, a reta fica a menos de meio pixel do caminho.
    for (const p of curve) {
      const j = kept.findIndex((k) => k.t >= p.t - 1e-9);
      if (j <= 0) continue;
      const a = kept[j - 1];
      const b = kept[j];
      const u = (p.t - a.t) / (b.t - a.t);
      expect(Math.hypot(p.x - (a.x + (b.x - a.x) * u), p.y - (a.y + (b.y - a.y) * u))).toBeLessThan(0.5 + 1e-6);
    }
  });

  /** Vídeo 1280×720 de 6 s num projeto 1280×720 (v1 em 1 s, do segundo 2 do arquivo), um título e o rastreio de um objeto andando. */
  function setup() {
    const p = applyOps(createProject(), [
      { op: 'addMedia', media: { id: 'm1', path: '/v/a.mp4', name: 'a.mp4', duration: 10, width: 1280, height: 720, hasAudio: false } },
      { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', start: 1, in: 2, duration: 4 } },
      { op: 'addClip', clip: { kind: 'title', id: 't1', text: 'Olha', start: 2, duration: 2 } },
      { op: 'setMask', clipId: 'v1', shape: 'ellipse', set: { maskX: -20, maskY: 5, maskW: 20, maskH: 30 } },
    ]).project;
    // Objeto: de x = 0,3 (t = 2 s do arquivo) a 0,7 (t = 6 s), em linha reta; y parado em 0,55.
    const samples = Array.from({ length: 121 }, (_, i) => ({ t: 2 + i / 30, x: 0.3 + (0.4 * i) / 120, y: 0.55, score: 0.95 }));
    const tr: TrackData = { id: 'trk1', mediaId: 'm1', t0: 2, region: { x: 0.3, y: 0.55, w: 0.2, h: 0.3 }, samples };
    return { p, tr };
  }

  it('a máscara segue o objeto a partir de onde ela estava, com poucos pontos lineares', () => {
    const { p, tr } = setup();
    const ops = followOps(p, clip(p, 'v1') as never, tr, 'mask');
    const r = applyOps(p, ops).project;
    const v = clip(r, 'v1');
    // Reta: só as pontas ficam.
    expect(v.props.maskX.keyframes).toHaveLength(2);
    expect(v.props.maskX.keyframes.every((k) => k.group === 'rastreio' && k.ease === 'linear')).toBe(true);
    expect(evalProp(v.props.maskX, 0, 0)).toBeCloseTo(-20, 5);
    expect(evalProp(v.props.maskX, 4, 0)).toBeCloseTo(20, 5);
    expect(evalProp(v.props.maskX, 2, 0)).toBeCloseTo(0, 5);
    expect(evalProp(v.props.maskY, 3, 0)).toBeCloseTo(5, 5);
  });

  it('uma camada segue o objeto na tela (só no tempo dela), mesmo com o vídeo maior e deslocado', () => {
    const { p: p0, tr } = setup();
    const p = applyOps(p0, [
      { op: 'setProperty', clipId: 'v1', prop: 'scale', value: 2 },
      { op: 'setProperty', clipId: 'v1', prop: 'x', value: 100 },
      { op: 'setProperty', clipId: 't1', prop: 'x', value: 50 },
    ]).project;
    expect(followCandidates(p, clip(p, 'v1') as never).map((c) => c.id)).toEqual(['t1']);
    // O título começa no segundo 2 da linha do tempo = 3 s do arquivo; o objeto está ali em x = 0,4.
    const tr2 = { ...tr, t0: 3 };
    const r = applyOps(p, followOps(p, clip(p, 'v1') as never, tr2, 't1')).project;
    const t = clip(r, 't1');
    // Do começo ao fim do título (2 s), o objeto anda 0,2 do quadro = 256 px do vídeo, vezes a escala 2 = 512 px.
    expect(evalProp(t.props.x, 0, 0)).toBeCloseTo(50, 3);
    expect(evalProp(t.props.x, 2, 0)).toBeCloseTo(50 + 512, 3);
    expect(evalProp(t.props.y, 1, 0)).toBeCloseTo(0, 3);
    expect(t.props.x.keyframes.every((k) => k.t >= 0 && k.t <= 2)).toBe(true);
  });

  it('Grudar na cena: com o vídeo dando zoom, a camada anda e cresce junto (size), com poucos pontos', () => {
    const { p: p0, tr } = setup();
    // O vídeo vai de 1× a 1,5× no tempo dele (1 s a 5 s da linha do tempo); o título começa em 2 s com tamanho 0,8.
    const p = applyOps(p0, [
      { op: 'setKeyframe', clipId: 'v1', prop: 'scale', t: 0, v: 1, ease: 'linear' },
      { op: 'setKeyframe', clipId: 'v1', prop: 'scale', t: 4, v: 1.5, ease: 'linear' },
      { op: 'setProperty', clipId: 't1', prop: 'scale', value: 0.8 },
    ]).project;
    const tr2 = { ...tr, t0: 3 };
    const r = applyOps(p, followOps(p, clip(p, 'v1') as never, tr2, 't1', { size: true })).project;
    const t = clip(r, 't1');
    // No quadro marcado (o começo do título, zoom 1,125) o tamanho fica o de agora; no fim (zoom 1,375), 0,8 × 1,375/1,125.
    expect(evalProp(t.props.scale, 0, 1)).toBeCloseTo(0.8, 3);
    expect(evalProp(t.props.scale, 2, 1)).toBeCloseTo((0.8 * 1.375) / 1.125, 3);
    expect(t.props.scale.keyframes.every((k) => k.group === 'rastreio' && k.ease === 'linear')).toBe(true);
    expect(t.props.scale.keyframes.length).toBeLessThan(8);
    // A posição soma o zoom: o objeto (0,4 → 0,6 do quadro) visto pelo zoom de cada instante.
    const screenX = (fx: number, z: number) => (fx - 0.5) * 1280 * z;
    expect(evalProp(t.props.x, 2, 0) - evalProp(t.props.x, 0, 0)).toBeCloseTo(screenX(0.6, 1.375) - screenX(0.4, 1.125), 0);
    // Sem size, o tamanho não ganha pontos; sem zoom no vídeo, size também não muda nada.
    const noSize = clip(applyOps(p, followOps(p, clip(p, 'v1') as never, tr2, 't1')).project, 't1');
    expect(noSize.props.scale.keyframes).toHaveLength(0);
    const flat = clip(applyOps(p0, followOps(p0, clip(p0, 'v1') as never, tr2, 't1', { size: true })).project, 't1');
    expect(flat.props.scale.keyframes).toHaveLength(0);
    // Tolerância alta: menos pontos (ou iguais) no caminho.
    const loose = clip(applyOps(p, followOps(p, clip(p, 'v1') as never, tr2, 't1', { size: true, tolerance: 12 })).project, 't1');
    expect(loose.props.x.keyframes.length).toBeLessThanOrEqual(t.props.x.keyframes.length);
  });

  it('a região do vídeo embaixo de uma caixa da tela (com o zoom e a posição do vídeo)', () => {
    const { p: p0 } = setup();
    const p = applyOps(p0, [
      { op: 'setProperty', clipId: 'v1', prop: 'scale', value: 2 },
      { op: 'setProperty', clipId: 'v1', prop: 'x', value: 100 },
    ]).project;
    // O vídeo 2× cobre de x = −540 a 2020 (centro 740) e y = −360 a 1080. A caixa 640..840 × 260..460 px:
    const r = regionOnVideo(p, clip(p, 'v1') as never, { x0: 640, y0: 260, x1: 840, y1: 460 }, 2)!;
    expect(r.x).toBeCloseTo((740 - -540) / 2560, 3);
    expect(r.y).toBeCloseTo((360 + 360) / 1440, 3);
    expect(r.w).toBeCloseTo(200 / 2560, 3);
    expect(r.h).toBeCloseTo(200 / 1440, 3);
    // Pequena demais: cresce em volta do meio; fora do vídeo: nada.
    const tiny = regionOnVideo(p, clip(p, 'v1') as never, { x0: 700, y0: 300, x1: 702, y1: 302 }, 2)!;
    expect(tiny.w).toBeCloseTo(0.06, 4);
    expect(regionOnVideo(p0, clip(p0, 'v1') as never, { x0: 1300, y0: 0, x1: 1400, y1: 100 }, 2)).toBeNull();
  });

  it('followTrack (a operação do painel e do Claude) dá os mesmos pontos, com as recusas claras', () => {
    const { p, tr } = setup();
    trackStore.set(tr.id, tr);
    try {
      const viaOp = applyOps(p, [{ op: 'followTrack', trackId: 'trk1', clipId: 'v1', target: 'mask' }]);
      const direct = applyOps(p, followOps(p, clip(p, 'v1') as never, tr, 'mask')).project;
      const noIds = (c: ReturnType<typeof clip>) => c.props.maskX.keyframes.map(({ id: _id, ...k }) => k);
      expect(noIds(clip(viaOp.project, 'v1'))).toEqual(noIds(clip(direct, 'v1')));
      expect(viaOp.applied.every((o) => o.op === 'clearKeyframes' || o.op === 'setKeyframe')).toBe(true);
      expect(describeOp({ op: 'followTrack', trackId: 'trk1', clipId: 'v1', target: 't1' })).toBe('Camada seguindo o objeto');
      // Texto novo que segue: criado e posto para seguir na mesma etapa.
      const withText = applyOps(p, [
        { op: 'addClip', clip: { kind: 'title', id: 't2', text: 'Aqui', start: 1, duration: 4 } },
        { op: 'setProperty', clipId: 't2', prop: 'y', value: -120 },
        { op: 'followTrack', trackId: 'trk1', clipId: 'v1', target: 't2' },
      ]).project;
      const t2 = clip(withText, 't2');
      expect(evalProp(t2.props.y, 2, 0)).toBeCloseTo(-120, 3);
      // O objeto anda 0,4 do quadro (512 px) em 4 s; o título anda junto a partir de x = 0.
      expect(evalProp(t2.props.x, 4, 0) - evalProp(t2.props.x, 0, 0)).toBeCloseTo(512, 2);
      const refuse = (ops: unknown[]) => {
        try {
          applyOps(p, ops as never);
        } catch (e) {
          return (e as OpValidationError).errors[0].message;
        }
        return 'aceitou';
      };
      expect(refuse([{ op: 'followTrack', trackId: 'nada', clipId: 'v1', target: 'mask' }])).toMatch(/não encontrado/);
      expect(refuse([{ op: 'followTrack', trackId: 'trk1', clipId: 't1', target: 'mask' }])).toMatch(/vídeo/);
      expect(refuse([{ op: 'setMask', clipId: 'v1', remove: true }, { op: 'followTrack', trackId: 'trk1', clipId: 'v1', target: 'mask' }])).toMatch(/não tem máscara/);
      expect(refuse([{ op: 'updateClip', clipId: 't1', set: { threeD: true } }, { op: 'followTrack', trackId: 'trk1', clipId: 'v1', target: 't1' }])).toMatch(/3D/);
      expect(refuse([{ op: 'updateClip', clipId: 't1', set: { start: 8 } }, { op: 'followTrack', trackId: 'trk1', clipId: 'v1', target: 't1' }])).toMatch(/não aparece junto/);
      expect(refuse([{ op: 'followTrack', trackId: 'trk1', clipId: 'v1', target: 'mask', extra: 1 }])).not.toBe('aceitou');
      trackStore.set('trk2', { ...tr, id: 'trk2', mediaId: 'outro' });
      expect(refuse([{ op: 'followTrack', trackId: 'trk2', clipId: 'v1', target: 'mask' }])).toMatch(/outro vídeo/);
    } finally {
      trackStore.clear();
    }
  });

  it('onde o objeto aparece no quadro do projeto (para pôr um texto em cima dele)', () => {
    const { p, tr } = setup();
    // t = 1 s da linha do tempo = 2 s do arquivo: x = 0,3 do vídeo de 1280 px no projeto de 1280 px.
    const o = objectOnScreen(p, clip(p, 'v1') as never, tr, 1)!;
    expect(o.x).toBeCloseTo(384, 6);
    expect(o.y).toBeCloseTo(396, 6);
    expect(o.w).toBeCloseTo(256, 6);
    expect(o.h).toBeCloseTo(216, 6);
    expect(objectOnScreen(p, clip(p, 'v1') as never, tr, 0.5)).toBeNull();
  });

  it('o tremido de fração de pixel do achado sai antes da redução: uma reta tremida vira poucos pontos', () => {
    const { p, tr } = setup();
    const r = rng(7);
    // Tremido de até ±0,6 px (o quadro do vídeo tem 1280 px) em volta da mesma reta.
    const shaky: TrackData = { ...tr, samples: tr.samples.map((s) => ({ ...s, x: s.x + ((r() - 0.5) * 1.2) / 1280, y: s.y + ((r() - 0.5) * 1.2) / 720 })) };
    const v = clip(applyOps(p, followOps(p, clip(p, 'v1') as never, shaky, 'mask')).project, 'v1');
    expect(v.props.maskX.keyframes.length).toBeLessThanOrEqual(6);
    // Continua na reta: a menos de meio pixel (0,04% de 1280) no meio do caminho.
    expect(Math.abs(evalProp(v.props.maskX, 2, 0) - 0)).toBeLessThan(0.04);
    // Uma reta sem tremido fica igual.
    const line = Array.from({ length: 20 }, (_, i) => ({ t: i, x: 3 * i + 1, y: -2 * i }));
    smoothPath(line).forEach((q, i) => {
      expect(q.x).toBeCloseTo(line[i].x, 9);
      expect(q.y).toBeCloseTo(line[i].y, 9);
    });
  });

  it('entre as amostras, a posição é a da reta entre elas; fora do caminho, nada', () => {
    const { tr } = setup();
    expect(trackAt(tr, 2 + 1 / 60)!.x).toBeCloseTo(0.3 + 0.4 / 240, 6);
    expect(trackAt(tr, 1.5)).toBeNull();
  });
});
