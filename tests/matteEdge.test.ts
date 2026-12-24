// A borda do recorte automático: mover sem engrossar o degradê, firmar, fechar vãos e decidir pela cor.
import { describe, expect, it } from 'vitest';
import { applyOps } from '../src/core/operations';
import { normalizeTune, tuneError } from '../src/core/cutoutTune';
import { cutoutTag, parseVariant, variantFrame } from '../src/core/cutoutVariant';
import { type MatteEdge, matteEdgeCpu, matteEdgeIdle } from '../src/core/matteEdge';
import type { VideoClip } from '../src/core/model';
import { base as fixture } from './fixtures';

const none: MatteEdge = { offset: 0, left: 0, top: 0, right: 0, firm: 0, trim: 0, fill: 0 };
const W = 80;
const H = 40;
/** Uma faixa de pessoa entre x0 e x1, com degradê de 8 px em cada borda. */
const band = (x0: number, x1: number) => Uint8Array.from({ length: W * H }, (_, i) => Math.round(255 * Math.max(0, Math.min(1, Math.min(((i % W) - x0) / 8, (x1 - (i % W)) / 8) + 0.5))));
const row = (a: ArrayLike<number>, y = 20) => Array.from({ length: W }, (_, x) => a[y * W + x]);
/** Onde a borda da esquerda e a da direita passam de 50%, e quantos px o degradê da esquerda tem. */
const edges = (a: ArrayLike<number>) => {
  const r = row(a);
  const l = r.findIndex((v) => v >= 128);
  return { l, r: W - [...r].reverse().findIndex((v) => v >= 128), soft: r.slice(0, 40).filter((v) => v > 4 && v < 251).length };
};

describe('borda do recorte', () => {
  const a = band(24, 56);
  const now = edges(a);
  it('para fora e para dentro: a borda anda o número certo e o degradê fica do mesmo tamanho', () => {
    for (const v of [4, -4, 1.5, -1.5]) {
      const e = edges(matteEdgeCpu(a, W, H, { ...none, offset: v }));
      expect(Math.abs(now.l - e.l - v), `${v}`).toBeLessThanOrEqual(1);
      expect(Math.abs(e.r - now.r - v), `${v}`).toBeLessThanOrEqual(1);
      expect(Math.abs(e.soft - now.soft), `${v}`).toBeLessThanOrEqual(2);
    }
  });
  it('um lado só mexe naquele lado', () => {
    expect(edges(matteEdgeCpu(a, W, H, { ...none, left: 3 }))).toMatchObject({ l: now.l - 3, r: now.r });
    expect(edges(matteEdgeCpu(a, W, H, { ...none, left: -3 }))).toMatchObject({ l: now.l + 3, r: now.r });
    expect(edges(matteEdgeCpu(a, W, H, { ...none, right: 3 }))).toMatchObject({ l: now.l, r: now.r + 3 });
  });
  it('firme: menos degradê, no mesmo lugar', () => {
    const e = edges(matteEdgeCpu(a, W, H, { ...none, firm: 0.8 }));
    expect(e.l).toBe(now.l);
    expect(e.soft).toBeLessThan(now.soft / 2);
  });
  it('tirar franja: some o véu do lado do fundo e a pessoa inteira não muda', () => {
    const e = edges(matteEdgeCpu(a, W, H, { ...none, trim: 0.9 }));
    expect(e.l).toBeGreaterThan(now.l);
    expect(e.soft).toBeLessThan(now.soft / 2);
    const flat = (v: number) => matteEdgeCpu(new Uint8Array(W * H).fill(v), W, H, { ...none, trim: 1 })[100];
    expect([flat(255), flat(200), flat(60)]).toEqual([255, 0, 0]);
  });
  it('fecha um vão pequeno sem mexer na borda de fora', () => {
    const hole = a.map((v, i) => (Math.abs((i % W) - 40) <= 1 ? 0 : v));
    const out = matteEdgeCpu(hole, W, H, { ...none, fill: 3 });
    expect(row(out)[40]).toBeGreaterThan(250);
    expect(edges(out).l).toBe(now.l);
  });
  it('a cor do cabelo segura o fio fraco e a cor do fundo tira a franja', () => {
    const weak = new Uint8Array(W * H).fill(60);
    const paint = (rgb: number[]) => Uint8Array.from({ length: W * H * 4 }, (_, i) => rgb[i % 4]);
    const hair = { rgb: [0.1, 0.08, 0.07] as [number, number, number], tol: 0.25 };
    expect(matteEdgeCpu(weak, W, H, { ...none, hair }, paint([26, 20, 18, 255]))[100]).toBeGreaterThan(240);
    expect(matteEdgeCpu(weak, W, H, { ...none, hair }, paint([220, 200, 60, 255]))[100]).toBe(60);
    // Só uma cor: o que não é dela sai, mesmo no meio do traço.
    const full = weak.map(() => 255);
    expect(matteEdgeCpu(full, W, H, { ...none, only: hair }, paint([26, 20, 18, 255]))[100]).toBeGreaterThan(240);
    expect(matteEdgeCpu(full, W, H, { ...none, only: hair }, paint([220, 200, 60, 255]))[100]).toBe(0);
    expect(matteEdgeCpu(weak, W, H, { ...none, skip: { rgb: [0.2, 0.6, 0.2], tol: 0.25 } }, paint([51, 153, 51, 255]))[100]).toBe(0);
    expect(matteEdgeIdle(none)).toBe(true);
  });
});

describe('ajustes do recorte', () => {
  const base = () => {
    const p = { ...fixture(), clips: [], media: [] as never[] };
    p.settings = { ...p.settings, width: 1080, height: 1920, fps: 60 };
    p.media.push({ id: 'm', name: 'v', path: '/v.mp4', duration: 10, width: 1920, height: 1080, hasAudio: false } as never);
    return applyOps(p, [
      { op: 'addClip', clip: { kind: 'video', id: 'v', mediaId: 'm', start: 0, duration: 4, cutout: true, cutoutTune: { fine: true } } },
      { op: 'addClip', clip: { kind: 'title', id: 't', text: 'ONLY', start: 0, duration: 4 } },
      { op: 'setMatte', clipId: 't', source: 'v', mode: 'person' },
      { op: 'setProperty', clipId: 'v', prop: 'scale', value: 4 },
    ] as never).project;
  };
  const vid = (p: ReturnType<typeof base>) => p.clips.find((c) => c.id === 'v') as VideoClip;

  it('Capricho recorta só o que aparece, perto do tamanho final, e não muda por um ajuste pequeno', () => {
    const p = base();
    const tag = cutoutTag(p, vid(p));
    const v = parseVariant(tag)!;
    // Vídeo deitado com zoom 4 no quadro em pé: aparece 1/4 da largura e a altura toda.
    expect(v.rect.w).toBeGreaterThan(0.25);
    expect(v.rect.w).toBeLessThan(0.4);
    expect(v.rect.h).toBe(0.8 > v.rect.h ? v.rect.h : 1);
    const f = variantFrame(v, 1920, 1080);
    expect(Math.max(f.w, f.h)).toBe(1920);
    expect(f.src!.x % 2).toBe(0);
    const moved = applyOps(p, [{ op: 'setProperty', clipId: 'v', prop: 'x', value: 6 }] as never).project;
    expect(cutoutTag(moved, vid(moved))).toBe(tag);
    const off = applyOps(p, [{ op: 'updateClip', clipId: 'v', set: { cutoutTune: { fine: null } } }] as never).project;
    expect(vid(off).cutoutTune).toBeUndefined();
    expect(cutoutTag(off, vid(off))).toBe('');
  });
  it('arruma e recusa valores', () => {
    expect(normalizeTune({ light: 300, firm: 0, hair: { color: '#ABCDEF' } })).toEqual({ light: 100, hair: { color: '#abcdef', tol: 25 } });
    expect(tuneError({ light: 200 })).toContain('0 a 100');
    expect(tuneError({ cabelo: 1 })).toContain('não existe');
    expect(tuneError({ hair: { color: 'azul' } })).toContain('#rrggbb');
    expect(tuneError(null)).toBeNull();
  });
});
