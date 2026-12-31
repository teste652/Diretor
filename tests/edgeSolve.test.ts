// Prender um grupo na borda reta de um objeto, do arquivo até a tela: um vídeo de 30 quadros por segundo com um celular
// liso que anda, gira e cresce, num projeto de 60. O grupo tem de ficar à mesma distância da borda em todos os quadros.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { pathGaps, pinnedAt } from '../src/core/attachOps';
import { settleClip } from '../src/core/attach';
import { solveStore } from '../src/core/glue';
import { createProject, type Layer3DClip, type VideoClip } from '../src/core/model';
import { applyOps, type Op } from '../src/core/operations';
import { evalClipProp } from '../src/core/properties';
import { runSolve } from '../src/main/solveRun';
import { FFMPEG } from './audioHelpers';

const [W, H, N] = [360, 640, 40];
const [PW, PH] = [80, 150];
const pose = (i: number) => ({ x: 170 + 1.5 * i, y: 260 + 12 * Math.sin(i * 0.2), a: -0.1 + 0.4 * Math.sin(i * 0.08), k: 1 + 0.004 * i });
const dir = mkdtempSync(join(tmpdir(), 'borda-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
/** Um lugar do celular (a partir do meio dele) na tela, no quadro `i`. */
const on = (i: number, u: number, v: number): [number, number] => {
  const p = pose(i);
  return [p.x + p.k * (Math.cos(p.a) * u - Math.sin(p.a) * v), p.y + p.k * (Math.sin(p.a) * u + Math.cos(p.a) * v)];
};
function video(): string {
  const all = Buffer.alloc(W * H * N);
  for (let i = 0; i < N; i++) {
    const p = pose(i);
    const [c, s] = [Math.cos(p.a) / p.k, Math.sin(p.a) / p.k];
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        // O pixel (x, y) tem o meio em x + 0,5.
        const [dx, dy] = [x + 0.5 - p.x, y + 0.5 - p.y];
        const [u, v] = [c * dx + s * dy, -s * dx + c * dy];
        const X = x + 5 * i;
        const back = 135 + 35 * Math.sin(X * 0.09) * Math.cos(y * 0.11) + 25 * Math.sin(X * 0.03 + y * 0.05);
        const edge = Math.max(0, Math.min(1, Math.min(PW - Math.abs(u), PH - Math.abs(v)) * p.k + 0.5));
        all[(i * H + y) * W + x] = back * (1 - edge) + 30 * edge;
      }
  }
  const out = join(dir, 'celular.mp4');
  const r = spawnSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${W}x${H}`, '-r', '30', '-i', '-', '-pix_fmt', 'yuv420p', '-crf', '18', out], { input: all });
  if (r.status) throw new Error(String(r.stderr));
  return out;
}

describe('prender numa borda reta', () => {
  it('o grupo fica à mesma distância e com o giro da borda, sem escorregar entre os quadros da filmagem', async () => {
    const path = video();
    const mark = 12;
    const [a, b] = [on(mark, -PW + 6, PH + 3), on(mark, PW - 6, PH - 2)];
    const solve = await runSolve(FFMPEG, { path, width: W, height: H, t0: mark / 30, from: 0, to: N / 30, kind: 'surface', model: 'edge', area: [a, b].map(([x, y]) => [x / W, y / H]) as [number, number][] });
    if ('error' in solve) throw new Error(solve.error);
    expect(solve.t).toHaveLength(N);
    expect(solve.edge).toHaveLength(2);
    solveStore.set('borda', { ...solve, id: 'borda', mediaId: 'm' });
    // O texto e a forma, 40 px abaixo da borda, no quadro marcado.
    const spot = on(mark, 0, PH + 40);
    const ops: Op[] = [
      { op: 'addMedia', media: { id: 'm', path, name: 'c', duration: N / 30, width: W, height: H, hasAudio: false } },
      { op: 'setFormat', width: W, height: H },
      { op: 'addClip', clip: { kind: 'video', id: 'v', mediaId: 'm', start: 0, duration: N / 30, in: 0 } },
      { op: 'addClip', clip: { kind: 'shape', id: 'f', start: 0, duration: N / 30, shape: { type: 'rect', width: 60, height: 20, color: '#ffffff' } } },
      { op: 'addClip', clip: { kind: 'title', id: 't', text: 'oi', start: 0, duration: N / 30 } },
      ...['f', 't'].flatMap((clipId): Op[] => [
        { op: 'setProperty', clipId, prop: 'x', value: spot[0] - W / 2 },
        { op: 'setProperty', clipId, prop: 'y', value: spot[1] - H / 2 },
      ]),
      { op: 'group', clipIds: ['f', 't'], id: 'g' } as unknown as Op,
    ];
    let p = createProject();
    p.settings.fps = 60;
    p = applyOps(p, ops).project;
    const g = p.clips.find((c) => c.kind === 'shape' && (c as Layer3DClip & { shape?: { type: string } }).shape?.type === 'group') ?? p.clips.find((c) => c.id === 'g')!;
    p = applyOps(p, [{ op: 'pin', clipId: g.id, solveId: 'borda', time: mark / 30, smooth: 0 }]).project;
    const pin = (p.clips.find((c) => c.id === g.id) as Layer3DClip).pin!;
    expect(pin.turn).toBe(100);
    let [worst, turn] = [0, 0];
    for (let k = 0; k < N * 2; k++) {
      const t = k / 60;
      const i = Math.floor(k / 2);
      const c = settleClip(p, p.clips.find((x) => x.id === 'f')!, t);
      // Sempre à mesma distância da borda, mesmo com o celular crescendo.
      const want = on(i, 0, PH + (40 * pose(mark).k) / pose(i).k);
      worst = Math.max(worst, Math.hypot(evalClipProp(c, 'x', t) + W / 2 - want[0], evalClipProp(c, 'y', t) + H / 2 - want[1]));
      turn = Math.max(turn, Math.abs(evalClipProp(c, 'rotZ', t) - ((pose(i).a - pose(mark).a) * 180) / Math.PI));
    }
    expect(worst).toBeLessThan(0.7);
    expect(turn).toBeLessThan(0.35);
    // As pontas marcadas andam com a borda: é por elas que o caminho continua quando a camada é esticada.
    const v = p.clips.find((c) => c.id === 'v') as VideoClip;
    const end = pinnedAt(p, { ...pin, at: solve.edge![0] }, v, (N - 1) / 30)!;
    const want = on(N - 1, -PW + 6, PH + 3);
    expect(Math.hypot(end[0] + 0 - want[0], end[1] - want[1])).toBeLessThan(1.5);
    expect(pathGaps(p, p.clips.find((c) => c.id === g.id)!)).toEqual([]);
  }, 60_000);
  it('num fundo liso, diz que não achou a borda', async () => {
    const path = join(dir, 'liso.mp4');
    spawnSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=gray:s=320x180:d=0.5:r=30', '-pix_fmt', 'yuv420p', path]);
    const r = await runSolve(FFMPEG, { path, width: 320, height: 180, t0: 0.1, from: 0, to: 0.5, kind: 'surface', model: 'edge', area: [[0.2, 0.5], [0.8, 0.5]] }); // prettier-ignore
    expect(r).toMatchObject({ error: expect.stringContaining('borda') });
  });
});
