import { describe, expect, it } from 'vitest';
import { type CameraClip, type Clip, type Project, type VideoClip, createProject, parseProject } from '../src/core/model';
import { type Op, applyOps } from '../src/core/operations';
import { fxActiveAt } from '../src/core/clipFx';
import { freezeTarget } from '../src/core/freeze';
import { isActiveAt, sourceTime, videosToShow, visibleClipsAt } from '../src/core/render';
import { activeCamera } from '../src/core/scene3d';
import { FRAME_SLACK, coversFrame, round } from '../src/core/time';
import { heldSourceTime } from '../src/core/transitions';
import { clipAtPlayhead } from '../src/renderer/timelineLogic';

const FPS = [24, 25, 30, 50, 60, 30000 / 1001, 29.97, 60000 / 1001, 59.94];
const LAST = 600;

const base: Project = applyOps(createProject('x', { width: 1080, height: 1920, fps: 60 }, 60), [
  { op: 'addMedia', media: { id: 'm', path: '/v/a.mp4', name: 'a.mp4', duration: 4000, width: 1080, height: 1920, hasAudio: false } },
  { op: 'addClip', clip: { kind: 'video', id: 'a', mediaId: 'm', in: 20, start: 0, duration: 10 } },
  { op: 'addClip', clip: { kind: 'video', id: 'b', mediaId: 'm', in: 900, start: 10, duration: 10 } },
] as Op[]).project;

/** O projeto com `b` entrando no quadro `cut` e indo até o quadro `end`, com os tempos guardados como o app guarda (milésimos). */
function cutAt(fps: number, cut: number, end: number, more: { a?: Partial<VideoClip>; b?: Partial<VideoClip> } = {}): Project {
  const [t1, t2] = [round(cut / fps), round(end / fps)];
  const [a, b] = base.clips as VideoClip[];
  return {
    ...base,
    settings: { ...base.settings, fps: fps as 60 },
    clips: [
      { ...a, start: 0, duration: t1, ...more.a },
      { ...b, start: t1, duration: round(t2 - t1), ...more.b },
    ],
  };
}
const videoIds = (p: Project, t: number) => visibleClipsAt(p, t).filter((c) => c.kind === 'video').map((c) => c.id);

/** Um corte em cada quadro de 1 a 600: em volta dele, cada quadro tem exatamente um vídeo, e o do corte é o novo. */
function sweep(more: (cut: number) => { a?: Partial<VideoClip>; b?: Partial<VideoClip> }) {
  const bad: string[] = [];
  let seen = 0;
  for (const fps of FPS)
    for (let cut = 1; cut <= LAST; cut++) {
      const p = cutAt(fps, cut, cut + 40, more(cut));
      const b = p.clips[1] as VideoClip;
      for (let k = Math.max(0, cut - 3); k <= cut + 3; k++) {
        const ids = videoIds(p, k / fps);
        const shown = videosToShow(p, k / fps);
        seen++;
        if (ids.join() !== (k < cut ? 'a' : 'b') || shown.length !== 1 || shown[0].clip.id !== ids[0]) bad.push(`${fps} qps, corte ${cut}, quadro ${k}: [${ids}]`);
        // O que se lê do arquivo nunca vem antes do ponto de entrada.
        else if (ids[0] === 'b' && (shown[0].src < b.in || sourceTime(b, k / fps) !== shown[0].src)) bad.push(`${fps} qps, corte ${cut}, quadro ${k}: arquivo em ${shown[0].src}`);
      }
      const last = videoIds(p, (cut + 39) / fps);
      if (last.join() !== 'b' || videoIds(p, (cut + 40) / fps).length) bad.push(`${fps} qps, corte ${cut}: o fim não bate`);
    }
  expect(bad.slice(0, 5), `${bad.length} errados em ${seen} quadros`).toEqual([]);
  expect(seen).toBeGreaterThan(FPS.length * LAST * 6);
}

describe('corte entre dois vídeos encostados: um só em cada quadro', () => {
  it('cortes em todos os quadros de 1 a 600, em 24, 25, 30, 50, 60, 29,97 e 59,94', () => sweep(() => ({})));

  it('com quadro congelado de um lado, do outro ou dos dois', () => {
    sweep(() => ({ a: { freeze: true } }));
    sweep(() => ({ b: { freeze: true } }));
    sweep(() => ({ a: { freeze: true }, b: { freeze: true } }));
  });

  it('com velocidade diferente de 1', () => {
    sweep(() => ({ a: { speed: 2 }, b: { speed: 0.5 } }));
    sweep(() => ({ a: { speed: 0.35 }, b: { speed: 3.7 } }));
  });

  it('uma linha do tempo inteira cortada a cada poucos quadros: nenhum quadro sem vídeo nem com dois', () => {
    for (const fps of FPS)
      for (const step of [1, 2, 7]) {
        const [a] = base.clips as VideoClip[];
        const clips = Array.from({ length: Math.floor(LAST / step) }, (_, i): VideoClip => ({ ...a, id: `v${i}`, start: round((i * step) / fps), duration: round(round(((i + 1) * step) / fps) - round((i * step) / fps)) }));
        for (let k = 0; k < clips.length * step; k++) {
          const on = clips.filter((c) => isActiveAt(c, k / fps)).map((c) => c.id);
          if (on.join() !== `v${Math.floor(k / step)}`) expect.fail(`${fps} qps, a cada ${step}: quadro ${k} mostra [${on}]`);
        }
      }
  });

  it('com transição na emenda, os dois continuam aparecendo na janela inteira dela', () => {
    const bad: string[] = [];
    for (const fps of FPS)
      for (let cut = 45; cut <= LAST; cut++) {
        const p = cutAt(fps, cut, cut + 60, { a: { transitionOut: { type: 'dissolve', duration: 0.5 } } });
        const at = p.clips[1].start;
        for (let k = cut - 20; k <= cut + 20; k++) {
          const t = k / fps;
          const inside = t >= at - 0.25 - 1e-9 && t < at + 0.25 - 1e-9;
          const want = inside ? 'a,b' : k < cut ? 'a' : 'b';
          const got = videosToShow(p, t).map((x) => x.clip.id).join();
          if (got !== want) bad.push(`${fps} qps, corte ${cut}, quadro ${k}: [${got}] em vez de [${want}]`);
        }
      }
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it('na rampa de velocidade, o quadro do corte já é o do vídeo novo, na velocidade da rampa', () => {
    for (let cut = 45; cut <= LAST; cut++) {
      const p = cutAt(60, cut, cut + 60, { a: { transitionOut: { type: 'speedRamp', duration: 0.6 } } });
      const shown = videosToShow(p, cut / 60);
      expect(shown.map((x) => x.clip.id)).toEqual(['b']);
      expect(shown[0].rate).toBeGreaterThan(3.9);
      expect(videosToShow(p, (cut - 1) / 60).map((x) => x.clip.id)).toEqual(['a']);
    }
  });
});

describe('a mesma regra para câmera, efeito de dentro e edição na agulha', () => {
  it('câmeras em seguida: uma só em cada quadro', () => {
    const p0 = applyOps(base, [{ op: 'addClip', clip: { kind: 'camera', id: 'c1', start: 0, duration: 5 } }, { op: 'addClip', clip: { kind: 'camera', id: 'c2', start: 5, duration: 5 } }] as Op[]).project;
    const [c1, c2] = p0.clips.filter((c): c is CameraClip => c.kind === 'camera');
    for (const fps of FPS)
      for (let cut = 1; cut <= LAST; cut++) {
        const at = round(cut / fps);
        const clips: Clip[] = [{ ...c1, start: 0, duration: at }, { ...c2, start: at, duration: 5 }];
        const p = { ...p0, clips };
        for (let k = cut - 1; k <= cut + 1; k++) {
          expect(clips.filter((c) => isActiveAt(c, k / fps))).toHaveLength(1);
          expect(activeCamera(p, k / fps)?.id).toBe(k < cut ? 'c1' : 'c2');
        }
      }
  });

  it('o efeito do clipe inteiro já vale no primeiro quadro dele, mesmo meio milésimo antes do começo guardado', () => {
    expect(fxActiveAt({}, 2, -3.4e-4)).toBe(true);
    expect(fxActiveAt({ to: 1 }, 2, -3.4e-4)).toBe(true);
    expect(fxActiveAt({ from: 0.5 }, 2, -3.4e-4)).toBe(false);
    expect(fxActiveAt({ to: 1 }, 2, 1)).toBe(false);
  });

  it('com a agulha no quadro do corte, congelar e aparar pegam o vídeo que está na tela', () => {
    const p = cutAt(60, 1000, 1100);
    const t = 1000 / 60;
    expect(t).toBeLessThan(p.clips[1].start);
    expect(clipAtPlayhead(p, [], t)?.id).toBe('b');
    expect(freezeTarget(p, t)?.id).toBe('b');
    const r = applyOps(p, [{ op: 'freezeFrame', clipId: 'b', at: t, duration: 1 }] as Op[]).project;
    expect(r.clips.find((c) => c.kind === 'video' && c.freeze)).toMatchObject({ in: 900, start: 16.667 });
  });
});

describe('o quadro 21.322 do projeto de 60 quadros por segundo', () => {
  const t = 21322 / 60;
  it('mostra o clipe que começa em 355,367, no ponto de entrada dele', () => {
    const p = cutAt(60, 21322, 21400);
    expect(p.clips[1].start).toBe(355.367);
    expect(videoIds(p, t)).toEqual(['b']);
    expect(heldSourceTime(p, p.clips[1] as VideoClip, t).src).toBe(900);
    expect(videoIds(p, 21321 / 60)).toEqual(['a']);
  });

  it('projeto antigo com 1 milésimo de vão na emenda: o quadro não sai mais vazio, e abrir o projeto fecha o vão', () => {
    const old = cutAt(60, 21322, 21400, { a: { duration: 355.366 } });
    expect(videoIds(old, t)).toEqual(['b']);
    const p = parseProject(JSON.parse(JSON.stringify(old)));
    expect(p.clips.map((c) => [c.start, c.duration])).toEqual([[0, 355.367], [355.367, 1.3]]);
  });
});

describe('projetos gravados com vão de arredondamento', () => {
  const frames = (p: Project, n: number) => Array.from({ length: n }, (_, k) => k).filter((k) => videoIds(p, k / p.settings.fps).length !== 1);
  it('qualquer vão de 1 ms, caia o quadro onde cair, some ao abrir; nenhum começo muda', () => {
    for (const fps of [30, 60])
      for (let cut = 10; cut < 130; cut++)
        for (const off of [-1, 0, 1]) {
          const at = round(round(cut / fps) + off / 1000);
          const old = cutAt(fps, cut, cut + 40, { a: { duration: round(at - 0.001) }, b: { start: at } });
          const p = parseProject(JSON.parse(JSON.stringify(old)));
          expect(frames(p, cut + 39)).toEqual([]);
          expect(p.clips.map((c) => c.start)).toEqual([0, at]);
        }
  });

  it('um vão de verdade, e o vídeo de outra linha, ficam como estão', () => {
    const gap = cutAt(60, 600, 640, { a: { duration: 9.98 } });
    expect(parseProject(JSON.parse(JSON.stringify(gap))).clips.map((c) => c.duration)).toEqual(gap.clips.map((c) => c.duration));
    const row = cutAt(60, 600, 640, { a: { duration: 9.999 }, b: { row: 1 } });
    expect(parseProject(JSON.parse(JSON.stringify(row))).clips.map((c) => c.duration)).toEqual(row.clips.map((c) => c.duration));
  });
});

it('títulos vizinhos com o começo e a duração arredondados cada um por si: em todo quadro de 20 s, um só', () => {
  // Como a IA e as ferramentas mandam: cada número vai para o milésimo mais perto, sem olhar o outro.
  const r2 = (n: number) => Math.round(n * 1000) / 1000;
  for (const fps of FPS)
    for (const len of [1, 2, 4, 7]) {
      const bad: number[] = [];
      const clips = Array.from({ length: Math.ceil((20 * fps) / len) }, (_, i) => ({ start: r2((i * len) / fps), duration: r2(len / fps) }));
      for (let k = 0; k < clips.length * len; k++) if (clips.filter((c, i) => Math.abs(i - k / len) < 3 && coversFrame(c, k / fps)).length !== 1) bad.push(k);
      expect(bad, `${fps} fps, ${len} quadros`).toEqual([]);
    }
  // Os casos do vídeo do João Cury.
  expect(coversFrame({ start: 0.167, duration: 0.067 }, 14 / 60)).toBe(false);
  expect(coversFrame({ start: 4.967, duration: 4.217 }, 551 / 60)).toBe(false);
});

it('a folga cobre os arredondamentos e fica bem abaixo de um quadro', () => {
  expect(coversFrame({ start: 1, duration: 1 }, 1 - 1e-3)).toBe(true);
  expect(coversFrame({ start: 1, duration: 1 }, 2 - 1e-3)).toBe(false);
  expect(coversFrame({ start: 1, duration: 1 }, 1 - 5e-4)).toBe(true);
  expect(coversFrame({ start: 1, duration: 1 }, 2 - 5e-4)).toBe(false);
  expect(FRAME_SLACK).toBeLessThan(0.1 / 60);
});
