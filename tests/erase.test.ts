import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { type EraseItem, eraseFrames, erasesAt, flashItem, sameSpot, unpackErase } from '../src/core/erase';
import { fillFrame } from '../src/core/eraseFill';
import { createProject, parseProject, type Project, type VideoClip } from '../src/core/model';
import { applyOps, type Op, OpValidationError } from '../src/core/operations';
import { rangeSignature } from '../src/core/renderCache';
import { runErase, runFlashes } from '../src/main/eraseRun';
import { FFMPEG } from './audioHelpers';

/** 30 quadros por segundo, começando no zero. */
const G = { fps: 30, phase: 0 };
const base = (): Project =>
  applyOps(
    { ...createProject('t', { width: 1080, height: 1920, fps: 30 }), media: ['m', 'n'].map((id) => ({ id, path: `/${id}.mp4`, name: `${id}.mp4`, duration: 10, width: 1080, height: 1920, hasAudio: false })) } as Project,
    [
      { op: 'addClip', clip: { kind: 'video', id: 'v', mediaId: 'm', start: 1, in: 2, duration: 4 } },
      { op: 'setProperty', clipId: 'v', prop: 'scale', value: 2 },
    ] as Op[],
  ).project;
const run = (p: Project, ops: unknown[]) => applyOps(p, ops as Op[]).project;
const items = (p: Project): EraseItem[] => (p.clips.find((c) => c.id === 'v') as VideoClip).erase ?? [];
const fails = (p: Project, op: unknown): string => {
  try {
    applyOps(p, [op as Op]);
  } catch (e) {
    return e instanceof OpValidationError ? e.errors.map((x) => x.message).join(' ') : String(e);
  }
  return '';
};
const mark = (extra = {}) => ({ op: 'erase', clipId: 'v', at: 2, area: [[0, 960], [1080, 1056]], ...extra });

describe('apagar do vídeo: a área no projeto', () => {
  it('guarda em frações do vídeo e em tempo do arquivo: cortar, mover ou dar zoom depois não tira ela do lugar', () => {
    const p = run(base(), [mark({ to: 2 + 3 / 30 })]);
    const [e] = items(p);
    // Com zoom de 2×, a tela mostra o meio do vídeo.
    expect(e.area).toEqual([[0.25, 0.5], [0.75, 0.525]]);
    expect([e.from, e.to]).toEqual([3, 3.1]);
    expect(eraseFrames(e, { fps: 60, phase: 0 })).toEqual({ first: 180, count: 6 });
    const moved = run(p, [{ op: 'updateClip', clipId: 'v', set: { start: 5 } }, { op: 'setProperty', clipId: 'v', prop: 'scale', value: 1 }]);
    expect(items(moved)).toEqual([e]);
    // Salvo e aberto de novo, igual.
    expect(items(parseProject(JSON.parse(JSON.stringify(p))))).toEqual([e]);
  });

  it('sem "to" vale um quadro; muda, desliga, volta e tira pelo id', () => {
    let p = run(base(), [mark()]);
    const id = items(p)[0].id;
    expect(items(p)[0].to).toBeCloseTo(3 + 1 / 30, 4);
    p = run(p, [{ op: 'erase', clipId: 'v', id, to: 2.2, soft: 20, off: true }]);
    expect(items(p)[0]).toMatchObject({ from: 3, to: 3.2, soft: 20, off: true });
    expect(erasesAt(p.clips.find((c) => c.id === 'v') as VideoClip, 3.05, G)).toEqual([]);
    p = run(p, [{ op: 'erase', clipId: 'v', id, off: false }]);
    expect(erasesAt(p.clips.find((c) => c.id === 'v') as VideoClip, 3.05, G)).toMatchObject([{ index: 1 }]);
    expect(items(run(p, [{ op: 'erase', clipId: 'v', id, remove: true }]))).toEqual([]);
    expect(items(run(p, [{ op: 'swapMedia', clipId: 'v', mediaId: 'n' }]))).toEqual([]);
  });

  it('diz o que está errado', () => {
    const p = base();
    expect(fails(p, { op: 'erase', clipId: 'v', at: 2 })).toMatch(/Falta area/);
    expect(fails(p, mark({ at: 1, to: 5 }))).toMatch(/até 3 s/);
    expect(fails(p, mark({ at: 20 }))).toMatch(/fora do clipe/);
    expect(fails(p, mark({ area: [[0, 0]] }))).toMatch(/2 cantos/);
    expect(fails(p, { op: 'erase', clipId: 'v', id: 'x', remove: true })).toMatch(/Não há área/);
  });

  it('o trecho já renderizado só vale enquanto o que foi apagado não muda', () => {
    const p = base();
    const q = run(p, [mark()]);
    expect(rangeSignature(q, 1, 3)).not.toBe(rangeSignature(p, 1, 3));
    const off = run(q, [{ op: 'erase', clipId: 'v', id: items(q)[0].id, off: true }]);
    expect(rangeSignature(off, 1, 3)).toBe(rangeSignature(p, 1, 3));
  });

  it('dois achados no mesmo lugar e tempo são o mesmo risco', () => {
    const a = flashItem({ across: true, from: 0.3, to: 0.35, first: 10, count: 2 }, G, 'a');
    expect(a.area).toEqual([[0, 0.3], [1, 0.35]]);
    expect(sameSpot(a, flashItem({ across: true, from: 0.34, to: 0.4, first: 11, count: 1 }, G, 'b'))).toBe(true);
    expect(sameSpot(a, flashItem({ across: true, from: 0.34, to: 0.4, first: 12, count: 1 }, G, 'c'))).toBe(false);
    expect(sameSpot(a, flashItem({ across: true, from: 0.4, to: 0.5, first: 10, count: 1 }, G, 'd'))).toBe(false);
  });
});

/** Uma cena com desenho (manchas e ondas) que anda `dx`, `dy`. */
function scene(w: number, h: number, dx: number, dy: number): Uint8Array {
  const out = new Uint8Array(w * h * 3);
  for (let y = 0, o = 0; y < h; y++)
    for (let x = 0; x < w; x++, o += 3) {
      const [a, b] = [x + dx, y + dy];
      const v = Math.sin(a / 7) * 30 + Math.cos(b / 9) * 30 + Math.sin((a + b) / 17) * 40;
      out[o] = 128 + v;
      out[o + 1] = 120 + v * 0.6 + Math.sin(a / 23) * 30;
      out[o + 2] = 110 - v * 0.4;
    }
  return out;
}
const W = 240;
const H = 160;
const line = (f: Uint8Array, y0: number, y1: number) => {
  const g = f.slice();
  g.fill(255, y0 * W * 3, y1 * W * 3);
  return g;
};
const dirty = Uint8Array.from({ length: W * H }, (_, i) => (i >= 70 * W && i < 84 * W ? 1 : 0));
const worst = (a: Uint8Array, b: Uint8Array) => {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < W * H; i++)
    if (dirty[i] && i % W > 8 && i % W < W - 8) {
      for (let k = 0; k < 3; k++) sum += Math.abs(a[i * 3 + k] - b[i * 3 + k]);
      n += 3;
    }
  return sum / n;
};

describe('apagar do vídeo: a conta', () => {
  it('traz a imagem dos quadros limpos no lugar certo, mesmo com a câmera andando', () => {
    const truth = scene(W, H, 0, 0);
    const got = fillFrame(line(truth, 72, 82), [{ rgb: scene(W, H, -5, 3), near: 1 }, { rgb: scene(W, H, 6, -4), near: 1 }], dirty, W, H);
    expect(worst(got, truth)).toBeLessThan(3);
  });

  it('a luz mudou entre os quadros: a emenda acompanha a cor de volta', () => {
    const truth = scene(W, H, 0, 0).map((v) => Math.min(255, v + 20));
    const got = fillFrame(line(truth, 72, 82), [{ rgb: scene(W, H, -3, 0), near: 1 }], dirty, W, H);
    expect(worst(got, truth)).toBeLessThan(4);
  });

  it('sem quadro limpo, completa com o que está em volta (o risco some)', () => {
    const flat = new Uint8Array(W * H * 3).fill(90);
    const got = fillFrame(line(flat, 72, 82), [], dirty, W, H);
    expect(worst(got, flat)).toBeLessThan(1);
  });
});

const dir = mkdtempSync(join(tmpdir(), 'apagar-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('apagar do vídeo: no arquivo', () => {
  it('acha o risco que pisca nos quadros certos e devolve o pedaço sem ele; um vídeo limpo não acusa nada', async () => {
    const clean = join(dir, 'limpo.mp4');
    const bad = join(dir, 'risco.mp4');
    // Uma cena que anda para o lado, com um risco branco nos quadros 20 a 22.
    const vf = (extra: string) => ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'mandelbrot=s=800x360:rate=30:start_scale=0.4:end_scale=0.4', '-frames:v', '45', '-vf', `crop=640:360:n*2:0${extra}`, '-c:v', 'libx264', '-crf', '12', '-pix_fmt', 'yuv420p'];
    execFileSync(FFMPEG, [...vf(''), clean]);
    execFileSync(FFMPEG, [...vf(",drawbox=x=0:y=200:w=640:h=4:color=white:t=fill:enable='between(n,20,22)'"), bad]);
    const size = { ...G, width: 640, height: 360 };
    expect(await runFlashes(FFMPEG, { path: clean, ...size, from: 0, to: 1.5 }, () => undefined)).toEqual([]);
    const found = await runFlashes(FFMPEG, { path: bad, ...size, from: 0, to: 1.5 }, () => undefined);
    expect(found).toMatchObject([{ across: true, first: 20, count: 3 }]);
    expect(found[0].from * 360).toBeGreaterThan(180);
    expect(found[0].from * 360).toBeLessThanOrEqual(200);
    expect(found[0].to * 360).toBeGreaterThanOrEqual(204);
    expect(found[0].to * 360).toBeLessThan(225);

    const item = flashItem(found[0], G, 'a');
    const r = await runErase(FFMPEG, { path: bad, ...size, ...eraseFrames(item, G), area: item.area, soft: 3 }, () => undefined);
    if ('error' in r) throw new Error(r.error);
    const { head, frames } = unpackErase(r)!;
    expect(head).toMatchObject({ x: 0, w: 640, first: 20, clean: 2 });
    expect(frames.length).toBe(3);
    const got = inflateSync(frames[1]);
    // O mesmo pedaço no vídeo sem risco.
    const truth = execFileSync(FFMPEG, ['-loglevel', 'error', '-i', clean, '-vf', `select=eq(n\\,21),crop=${head.w}:${head.h}:${head.x}:${head.y}:exact=1`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1']);
    let sum = 0;
    let n = 0;
    for (let y = 200 - head.y; y < 204 - head.y; y++)
      for (let x = 0; x < 640; x++) {
        const i = (y * head.w + x) * 4;
        expect(got[i + 3]).toBe(255);
        for (let k = 0; k < 3; k++) sum += Math.abs(got[i + k] - truth[i + k]);
        n += 3;
      }
    expect(sum / n).toBeLessThan(12);
  }, 60_000);
});
