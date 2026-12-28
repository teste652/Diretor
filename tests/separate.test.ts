import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ffmpeg from 'ffmpeg-static';
import { afterAll, describe, expect, it } from 'vitest';
import '../src/core/render';
import { createProject, type ImageClip, parseProject, type Project, type TitleClip } from '../src/core/model';
import { applyOps, type Op } from '../src/core/operations';
import { separatedStore } from '../src/core/separate';
import { cutObject, fillBehind, paintStrokes, refineMatte, toPlanes, tuneEdge } from '../src/core/separateMatte';
import { readSeparateSpec, SEPARATE_DEFAULT, separateErrors } from '../src/core/separateSpec';
import type { Ort } from '../src/main/cutoutStill';
import { runSeparate } from '../src/main/separateRun';

const run = (p: Project, ops: Op[]) => applyOps(p, ops).project;
const make = (width = 1080, height = 1920): Project => {
  const p = createProject();
  p.settings = { width: 1080, height: 1920, fps: 30 };
  p.media.push({ id: 'foto', path: '/f/paris.jpg', name: 'paris.jpg', duration: 0, width, height, hasAudio: false, still: true });
  return run(p, [{ op: 'addClip', clip: { kind: 'image', id: 'i', mediaId: 'foto', start: 1, duration: 4 } }]);
};
const ready = (id: string, more: object = {}) => separatedStore.set(id, { id, mediaId: 'foto', src: '/f/paris.jpg', spec: SEPARATE_DEFAULT, found: 'sky', width: 1080, height: 1920, object: `/r/${id}-objeto.png`, back: `/r/${id}-fundo.jpg`, ...more });
const images = (p: Project) => p.clips.filter((c): c is ImageClip => c.kind === 'image');
const pathOf = (p: Project, c: ImageClip) => p.media.find((m) => m.id === c.mediaId)!.path;

describe('Separar do fundo: as camadas', () => {
  it('a foto vira fundo e objeto, no mesmo lugar, com o objeto por cima, e o projeto guarda o pedido', () => {
    ready('a');
    const p = run(make(), [{ op: 'separateImage', clipId: 'i', cutId: 'a' }]);
    const [back, object] = images(p);
    expect(back.id).toBe('i');
    expect([pathOf(p, back), pathOf(p, object)]).toEqual(['/r/a-fundo.jpg', '/r/a-objeto.png']);
    expect([object.start, object.duration, object.fit]).toEqual([1, 4, back.fit]);
    expect(p.media.find((m) => m.id === 'foto')!.path).toBe('/f/paris.jpg');
    const again = parseProject(JSON.parse(JSON.stringify(p)));
    expect(again.media.map((m) => m.cut?.part)).toEqual([undefined, 'object', 'back']);
    expect(again.media[1].cut).toEqual(p.media[1].cut);
  });
  it('texto atrás: o título fica entre as duas', () => {
    ready('b');
    const p = run(make(), [{ op: 'separateImage', clipId: 'i', cutId: 'b', text: 'PARIS' }]);
    const title = p.clips.find((c): c is TitleClip => c.kind === 'title')!;
    const [back, object] = images(p);
    expect(title.text).toBe('PARIS');
    expect(object.level ?? 0).toBeGreaterThan(title.level ?? 0);
    expect(title.level ?? 0).toBeGreaterThanOrEqual(back.level ?? 0);
  });
  it('profundidade: parado, o objeto vem para a frente; andando, ele anda mais que o fundo', () => {
    ready('c');
    const still = images(run(make(), [{ op: 'separateImage', clipId: 'i', cutId: 'c', depth: 20 }]));
    expect(still[0].props.scale?.keyframes ?? []).toHaveLength(0);
    expect(still[1].props.scale.keyframes.map((k) => k.v)).toEqual([1, 1.1]);
    const p = run(make(), [{ op: 'setKeyframe', clipId: 'i', prop: 'x', t: 0, v: 10 }, { op: 'setKeyframe', clipId: 'i', prop: 'x', t: 4, v: 110 }]);
    const moving = images(run(p, [{ op: 'separateImage', clipId: 'i', cutId: 'c', depth: 50 }]));
    expect(moving.map((c) => c.props.x.keyframes.map((k) => k.v))).toEqual([[10, 110], [10, 160]]);
  });
  it('ajustar de novo troca os arquivos e deixa o que foi feito nas camadas', () => {
    ready('d');
    let p = run(make(), [{ op: 'separateImage', clipId: 'i', cutId: 'd' }]);
    const object = images(p)[1].id;
    p = run(p, [{ op: 'setProperty', clipId: object, prop: 'x', value: 77 }]);
    ready('e', { spec: { ...SEPARATE_DEFAULT, soft: 3 } });
    const q = run(p, [{ op: 'separateImage', clipId: object, cutId: 'e' }]);
    expect(images(q)).toHaveLength(2);
    expect(images(q).map((c) => pathOf(q, c))).toEqual(['/r/e-fundo.jpg', '/r/e-objeto.png']);
    expect(images(q)[1].props.x.value).toBe(77);
    expect(q.media.find((m) => m.cut)!.cut!.spec.soft).toBe(3);
  });
  it('uma foto maior que o limite sai menor, mas do mesmo tamanho na tela; só o objeto, uma camada', () => {
    ready('f', { width: 2400, height: 1200 });
    const q = run(make(4000, 2000), [{ op: 'separateImage', clipId: 'i', cutId: 'f', layers: 'object' }]);
    expect(images(q)).toHaveLength(1);
    // As duas encolhem para caber no quadro: o tamanho na tela já é o mesmo.
    expect(images(q)[0].props.scale?.value ?? 1).toBeCloseTo(1, 3);
    ready('g', { width: 500, height: 250 });
    const small = run(make(1000, 500), [{ op: 'separateImage', clipId: 'i', cutId: 'g', layers: 'object' }]);
    expect(images(small)[0].props.scale.value).toBeCloseTo(2, 3);
  });
  it('recusa o que não vale, em português', () => {
    const p = make();
    expect(() => run(p, [{ op: 'separateImage', clipId: 'i', cutId: 'nada' }])).toThrow(/separate_photo/);
    ready('h');
    expect(() => run(p, [{ op: 'separateImage', clipId: 'i', cutId: 'h', layers: 'object', text: 'X' }])).toThrow(/duas camadas/);
    expect(separateErrors({ what: 'click' })[0]).toMatch(/points/);
    expect(separateErrors({ soft: 99 })[0]).toMatch(/0 a 20/);
    expect(readSeparateSpec({ what: 'nada' })).toEqual(SEPARATE_DEFAULT);
  });
  it('trocar uma imagem por outra vale também numa proposta (sem "in")', () => {
    const p = make();
    p.media.push({ id: 'outra', path: '/f/roma.jpg', name: 'roma.jpg', duration: 0, width: 800, height: 1000, hasAudio: false, still: true });
    const { project, applied } = applyOps(p, [{ op: 'swapMedia', clipId: 'i', mediaId: 'outra' }]);
    expect(images(project)[0].mediaId).toBe('outra');
    // A proposta guarda a operação aplicada e confere de novo na hora de aceitar.
    expect(images(run(p, applied))[0].mediaId).toBe('outra');
  });
});

describe('Separar do fundo: a borda', () => {
  // Um céu em degradê e uma torre amarela com um vão quadrado no meio; o mapa da IA erra a borda e tampa o vão.
  const [W, H] = [200, 260];
  const inTower = (x: number, y: number) => x >= 80 && x < 140 && y >= 40;
  const inHole = (x: number, y: number) => x >= 104 && x < 114 && y >= 120 && y < 132;
  const rgb = new Uint8Array(W * H * 3);
  const map = new Float32Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      rgb.set(inTower(x, y) && !inHole(x, y) ? [230, 170, 30] : [90 + y / 6, 130 + y / 6, 210], i * 3);
      map[i] = x >= 75 && x < 146 && y >= 36 ? 1 : 0;
    }
  const planes = toPlanes(rgb, W * H);
  const at = (a: Float32Array, x: number, y: number) => a[y * W + x];
  it('a borda vai para o lugar certo e o vão abre', () => {
    const a = refineMatte(planes, map, W, H, 8);
    expect([at(a, 77, 150), at(a, 84, 150), at(a, 110, 60), at(a, 143, 150), at(a, 20, 20)].map((v) => Math.round(v * 10) / 10)).toEqual([0, 1, 1, 0, 0]);
    expect(at(a, 109, 126)).toBeLessThan(0.25);
    expect(at(refineMatte(planes, map, W, H, 8, false), 109, 126)).toBe(1);
  });
  it('pincel, crescer e encolher', () => {
    const a = refineMatte(planes, map, W, H, 8);
    paintStrokes(a, W, H, [{ object: false, size: 0.05, points: [[0.5, 0.9], [0.55, 0.9]] }, { object: true, size: 0.05, points: [[0.1, 0.1]] }]);
    expect([at(a, 102, 234), at(a, 20, 26)]).toEqual([0, 1]);
    const wide = tuneEdge(a, W, H, 3, 0);
    const thin = tuneEdge(a, W, H, -3, 0);
    expect([at(wide, 78, 180), at(thin, 81, 180), at(thin, 90, 180)].map(Math.round)).toEqual([1, 0, 1]);
    const soft = tuneEdge(a, W, H, 0, 6);
    expect(at(soft, 80, 180)).toBeGreaterThan(0.2);
    expect(at(soft, 80, 180)).toBeLessThan(0.8);
  });
  it('o fundo completado continua o céu, sem amarelo, e o objeto sai limpo', () => {
    const a = refineMatte(planes, map, W, H, 8);
    const back = fillBehind(rgb, a, W, H, 3);
    const o = (180 * W + 110) * 3;
    expect(back[o + 2]).toBeGreaterThan(190);
    expect(Math.abs(back[o] - (90 + 30))).toBeLessThan(15);
    const cut = cutObject(rgb, a, W, H, true);
    expect(cut[(20 * W + 20) * 4 + 3]).toBe(0);
    expect([...cut.subarray((180 * W + 110) * 4, (180 * W + 110) * 4 + 4)]).toEqual([230, 170, 30, 255]);
  });
});

describe('Separar do fundo: o processo do recorte', () => {
  const dir = mkdtempSync(join(tmpdir(), 'separar-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  it('grava o objeto e o fundo do tamanho da foto, e o segundo recorte usa o mapa guardado', async () => {
    const photo = join(dir, 'foto.png');
    execFileSync(ffmpeg!, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x5080d0:s=320x240', '-vf', 'drawbox=x=100:y=80:w=90:h=120:color=0xe0a020:t=fill', '-frames:v', '1', photo]);
    const job = { separate: true as const, ffmpeg: ffmpeg!, path: photo, spec: SEPARATE_DEFAULT, models: null, map: join(dir, 'm.mapa'), object: join(dir, 'o.png'), back: join(dir, 'b.jpg') };
    const noAi = {} as Ort;
    const r = await runSeparate(noAi, job);
    expect(r).toMatchObject({ found: 'sky', width: 320, height: 240 });
    expect(r.share).toBeCloseTo((90 * 120) / (320 * 240), 1);
    const px = (f: string, x: number, y: number) => [...execFileSync(ffmpeg!, ['-v', 'error', '-i', f, '-vf', `format=rgba,crop=1:1:${x}:${y}`, '-f', 'rawvideo', '-'])];
    expect(px(job.object, 20, 20)[3]).toBe(0);
    expect(px(job.object, 140, 140)[3]).toBe(255);
    expect(px(job.back, 140, 140)[2]).toBeGreaterThan(180);
    const map = readFileSync(job.map);
    await runSeparate(noAi, { ...job, spec: { ...SEPARATE_DEFAULT, strokes: [{ object: false, size: 0.1, points: [[0.45, 0.6]] }] } });
    expect(readFileSync(job.map).equals(map)).toBe(true);
    expect(px(job.object, 144, 144)[3]).toBe(0);
  });
});
