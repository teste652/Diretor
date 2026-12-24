// Recorte automático da pessoa: que quadros são precisos, o arquivo do recorte, e o caminho inteiro (ffmpeg + motor da
// IA) com um modelo de mentira em que "pessoa" é o que é vermelho.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CUTOUT_BLOCK, cutoutFileName, cutoutId, parseCutoutId, cutoutSize, cutoutSpans, decodeMatte, encodeMatte, matteBox, packBlock, parseCutoutFile, spanBlocks, unpackBlock } from '../src/core/cutout';
import { gridFrame } from '../src/core/frameGrid';
import { groupCache } from '../src/core/cacheSpace';
import { compactClip } from '../src/core/api';
import { hasPerson, hasPersonMask, masksAt, maskItems, personClone } from '../src/core/mask';
import { parseProject, type VideoClip } from '../src/core/model';
import { matteAt } from '../src/core/render';
import { rangeKey } from '../src/core/renderCache';
import { blockRuns, runCutout } from '../src/main/cutoutRun';
import { base, clip, fails, run } from './fixtures';

const FFMPEG: string =
  process.env.DIRETOR_FFMPEG ??
  (() => {
    try {
      return require('ffmpeg-static') ?? 'ffmpeg';
    } catch {
      return 'ffmpeg';
    }
  })();

const body = [
  [-10, -40],
  [10, -40],
  [15, 40],
  [-15, 40],
] as [number, number][];
const auto = () =>
  run(base(), [
    { op: 'updateClip', clipId: 'v1', set: { cutout: true } },
    { op: 'setMatte', clipId: 't1', source: 'v1', mode: 'person' },
  ]);

describe('recorte automático no projeto', () => {
  it('liga e desliga no vídeo, aparece para a IA e fica no arquivo do projeto', () => {
    const p = auto();
    const v = clip(p, 'v1');
    expect(hasPerson(v)).toBe(true);
    expect(hasPersonMask(v)).toBe(false);
    expect(compactClip(v, false)).toMatchObject({ cutout: true });
    expect(matteAt(p, clip(p, 't1'), clip(p, 't1').start + 0.1)?.source.id).toBe('v1');
    expect((parseProject(JSON.parse(JSON.stringify(p))).clips.find((c) => c.id === 'v1') as VideoClip).cutout).toBe(true);
    expect(rangeKey(p, 0, 2)).not.toBe(rangeKey(run(p, [{ op: 'updateClip', clipId: 'v1', set: { cutout: false } }]), 0, 2));
    fails(base(), [{ op: 'updateClip', clipId: 't1', set: { cutout: true } }]);
  });

  it('só pede o recorte onde uma camada passa por trás da pessoa', () => {
    const p = auto();
    const t = clip(p, 't1');
    const v = clip(p, 'v1');
    const spans = cutoutSpans(p);
    expect(spans).toHaveLength(1);
    expect(spans[0].from).toBeCloseTo(Math.max(t.start, v.start));
    expect(spans[0].to).toBeCloseTo(Math.min(t.start + t.duration, v.start + v.duration));
    expect(cutoutSpans(run(p, [{ op: 'setMatte', clipId: 't1', remove: true }]))).toEqual([]);
    expect(cutoutSpans(base())).toEqual([]);
    const at = (from: number, to: number, inn: number) => spanBlocks({ clip: { ...v, start: 0, in: inn } as VideoClip, from, to }, { fps: 30, phase: 0 });
    expect(at(0, 1, 0)).toEqual([0]);
    expect(at(0, 5, 0)).toEqual([0, 1, 2]);
    expect(at(0, 1, 64 / 30)).toEqual([1]);
  });

  it('o retoque não vira contorno à mão nem recorta o vídeo', () => {
    const p = run(auto(), [
      { op: 'setMask', clipId: 'v1', points: body, retouch: 'intersect' },
      { op: 'setMask', clipId: 'v1', index: 1, points: body, person: true },
    ]);
    const v = clip(p, 'v1') as VideoClip;
    expect(maskItems(v.mask).map((m) => [m.person, m.retouch])).toEqual([
      [true, 'intersect'],
      [true, undefined],
    ]);
    expect(masksAt(v, 0)).toBeNull();
    expect(maskItems((personClone(v) as VideoClip).mask)).toHaveLength(1);
    // Tirando o retoque, o contorno à mão passa a ser a 1ª máscara, sem herdar o retoque.
    expect(maskItems((clip(run(p, [{ op: 'setMask', clipId: 'v1', index: 0, remove: true }]), 'v1') as VideoClip).mask)[0].retouch).toBeUndefined();
  });
});

describe('arquivo do recorte', () => {
  const W = 40;
  const H = 30;
  const soft = Uint8Array.from({ length: W * H }, (_, i) => {
    const d = Math.hypot((i % W) - 20, Math.floor(i / W) - 14);
    return Math.max(0, Math.min(255, Math.round((10 - d) * 60 + 128)));
  });

  it('guarda e abre a transparência (com no máximo 2 níveis de diferença)', () => {
    const f = encodeMatte(soft, W, H);
    const box = matteBox(f)!;
    expect(f.length).toBeLessThan(W * H * 0.4);
    const rgba = new Uint8ClampedArray(box.w * box.h * 4);
    decodeMatte(f, rgba);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const inside = x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;
        const got = inside ? rgba[((y - box.y) * box.w + x - box.x) * 4 + 3] : 0;
        const want = soft[y * W + x];
        expect(Math.abs(got - (want < 5 ? 0 : want > 250 ? 255 : want))).toBeLessThanOrEqual(2);
      }
  });
  it('sequências longas, quadro vazio e quadro cheio', () => {
    expect(matteBox(encodeMatte(new Uint8Array(W * H), W, H))).toBeNull();
    const full = encodeMatte(new Uint8Array(600 * 400).fill(255), 600, 400);
    expect(full.length).toBeLessThan(40);
    const rgba = new Uint8ClampedArray(600 * 400 * 4);
    decodeMatte(full, rgba);
    expect(rgba.every((v) => v === 255)).toBe(true);
  });
  it('junta os quadros num bloco e recusa um arquivo estragado', () => {
    const a = encodeMatte(soft, W, H);
    const file = packBlock(W, H, [a, new Uint8Array(8), a]);
    const b = unpackBlock(file)!;
    expect([b.w, b.h, b.frames.length]).toEqual([W, H, 3]);
    expect(b.frames[2]).toEqual(a);
    expect(unpackBlock(file.slice(0, -3))).toBeNull();
    expect(unpackBlock(new Uint8Array(30))).toBeNull();
  });
  it('o nome diz de que vídeo e bloco é, e a limpeza do cache junta os blocos', () => {
    const key = 'a'.repeat(24);
    expect(parseCutoutFile(cutoutFileName(key, '7'))).toEqual({ key, id: '7' });
    expect(parseCutoutFile(cutoutFileName(key, cutoutId(7, 'f0_0_64_64_15_0')))).toEqual({ key, id: '7-f0_0_64_64_15_0' });
    expect(parseCutoutId('7-f0_0_64_64_15_0')).toEqual({ block: 7, tag: 'f0_0_64_64_15_0' });
    expect(parseCutoutId('7/../x')).toBeNull();
    expect(parseCutoutFile(`${key}.mp4`)).toBeNull();
    const g = groupCache(['1', '2-f0_0_64_64_15_0'].map((id, n) => ({ dir: 'proxies' as const, name: cutoutFileName(key, id), size: 10, mtime: n })));
    expect(g).toMatchObject([{ kind: 'cutout', key, size: 20 }]);
  });
  it('conta o quadro do arquivo e o tamanho', () => {
    expect(gridFrame(1 / 60, { fps: 60, phase: 0 })).toBe(1);
    expect(gridFrame(0.9 / 30, { fps: 30, phase: 0 })).toBe(0);
    expect(cutoutSize(3840, 2160)).toEqual({ w: 1920, h: 1080 });
    expect(blockRuns([{ block: 5 }, { block: 1 }, { block: 2 }])).toEqual([[{ block: 1 }, { block: 2 }], [{ block: 5 }]]);
  });
});

describe('o caminho inteiro (ffmpeg + motor da IA)', () => {
  it('recorta cada quadro no lugar certo, também quando o trecho começa no meio e passa do fim', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'diretor-recorte-'));
    const video = join(dir, 'v.mp4');
    // Um quadrado vermelho que anda 2 px por quadro, 90 quadros a 30 fps.
    execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=gray:s=320x180:r=30:d=3', '-f', 'lavfi', '-i', 'color=c=red:s=40x40:r=30:d=3', '-filter_complex', "[0][1]overlay=x='20+n*2':y=60", '-c:v', 'libx264', '-crf', '10', '-g', '30', '-pix_fmt', 'yuv420p', video]);
    const ort = require('onnxruntime-node');
    const file = join(dir, 'b1');
    let frames = 0;
    await runCutout(ort, { ffmpeg: FFMPEG, model: join(__dirname, 'modelos', 'recorte-de-mentira.onnx'), path: video, fps: 30, phase: 0, groups: [{ w: 320, h: 180, blocks: [{ block: 1, id: '1', file }] }] }, new AbortController().signal, (n) => (frames += n));
    const b = unpackBlock(new Uint8Array(readFileSync(file)))!;
    expect(frames).toBe(90 - CUTOUT_BLOCK);
    expect(b.frames).toHaveLength(90 - CUTOUT_BLOCK);
    /** O meio do vermelho no quadro `n` do arquivo, tirado direto pelo ffmpeg (a referência). */
    const middle = (n: number) => {
      const px = execFileSync(FFMPEG, ['-loglevel', 'error', '-i', video, '-vf', `select=eq(n\\,${n})`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
      const xs = Array.from({ length: 320 }, (_, x) => x).filter((x) => px[(80 * 320 + x) * 3] > 200);
      return (xs[0] + xs[xs.length - 1] + 1) / 2;
    };
    for (const i of [0, 7, 25]) {
      const box = matteBox(b.frames[i])!;
      expect(Math.abs(box.x + box.w / 2 - middle(CUTOUT_BLOCK + i))).toBeLessThan(1);
      expect(Math.abs(box.w - 40)).toBeLessThanOrEqual(3);
    }

    // Capricho: só um pedaço do quadro, ampliado, indo e voltando. O mesmo lugar, na escala do pedaço.
    const src = { x: 100, y: 40, w: 160, h: 90 };
    const fine = join(dir, 'b0f');
    await runCutout(ort, { ffmpeg: FFMPEG, model: join(__dirname, 'modelos', 'recorte-de-mentira.onnx'), path: video, fps: 30, phase: 0, groups: [{ w: 320, h: 180, src, fine: true, gain: 1.5, blocks: [{ block: 0, id: 'x', file: fine }] }] }, new AbortController().signal, () => undefined);
    const f = unpackBlock(new Uint8Array(readFileSync(fine)))!;
    expect(f.frames).toHaveLength(CUTOUT_BLOCK);
    for (const i of [50, 63]) {
      const box = matteBox(f.frames[i])!;
      expect(Math.abs((box.x + box.w / 2) / 2 + src.x - middle(i))).toBeLessThan(1);
      expect(Math.abs(box.y / 2 + src.y - 60)).toBeLessThan(1.5);
    }
  });
});
