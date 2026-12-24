import { describe, expect, it } from 'vitest';
import {
  cameraOsd,
  EFFECT_CLEAN,
  EFFECT_PRESETS,
  EFFECT_TYPES,
  effectFrame,
  effectLook,
  glitchAt,
  paramsAt,
  seedOf,
} from '../src/core/effects';
import { type EffectClip, createProject, findClip, parseProject, type Project } from '../src/core/model';
import { applyOps, describeOp, type Op } from '../src/core/operations';
import { effectAt, isActiveAt, renderFrame, visibleClipsAt } from '../src/core/render';
import { costOf, rangeKey } from '../src/core/renderCache';
import { layersAt } from '../src/core/transitions';
import { reviewEdit } from '../src/core/editReview';
import { stepFocus } from '../src/core/stepFocus';
import { changesComposition } from '../src/shared/visualReference';
import { compactClip } from '../src/core/api';
import { base, clip, fails, run } from './fixtures';

const fx = (p: Project, id: string) => findClip(p, id) as EffectClip;

/** Contexto de mentira: guarda as chamadas (o canvas é um objeto qualquer, só para conferir o que vai para o gancho). */
function fakeCtx() {
  const calls: { name: string; args: unknown[] }[] = [];
  const state: Record<string, unknown> = { canvas: { id: 'tela' } };
  const ctx = new Proxy(state, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      if (prop === 'measureText') return (s: string) => ({ width: s.length * 10 });
      return (...args: unknown[]) => calls.push({ name: prop, args });
    },
    set(target, prop: string, value) {
      target[prop] = value;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

describe('efeitos de vídeo (addEffect)', () => {
  it('cada modelo entra na faixa Efeitos, com nome, semente do id e até o fim do vídeo', () => {
    expect(EFFECT_TYPES.map((t) => t.id)).toEqual(['vhs', 'retro', 'glitch', 'hacker', 'film', 'camera', 'light', 'shine']);
    for (const t of EFFECT_TYPES) expect(EFFECT_PRESETS.filter((e) => e.type === t.id).length).toBe(t.id === 'light' ? 6 : 3);
    for (const e of EFFECT_PRESETS) {
      const p = run(base(), [{ op: 'addEffect', effect: e.id, id: 'fx1' }]);
      const c = fx(p, 'fx1');
      expect(c).toMatchObject({ kind: 'effect', trackId: 'trk_effects', start: 0, duration: 9, effect: { preset: e.id, seed: seedOf('fx1') } });
      expect(c.name).toBe(`${EFFECT_TYPES.find((t) => t.id === e.type)!.label}: ${e.label}`);
      expect(e.hint.length).toBeGreaterThan(20);
    }
  });

  it('trecho, força e recusas', () => {
    const p = run(base(), [{ op: 'addEffect', effect: 'vhs-gasta', id: 'fx1', at: 2, duration: 3, amount: 60 }]);
    expect(fx(p, 'fx1')).toMatchObject({ start: 2, duration: 3, props: { amount: { value: 60 } } });
    expect(fails(base(), [{ op: 'addEffect', effect: 'vhs-nada' }])).toMatch(/vhs-caseira/);
    expect(fails(base(), [{ op: 'addEffect', effect: 'vhs-gasta', amount: 140 }])).toMatch(/amount/);
    expect(fails(p, [{ op: 'animate', clipId: 'fx1', preset: 'fadeIn' }])).toMatch(/amount/);
    expect(fails(p, [{ op: 'setProperty', clipId: 'fx1', prop: 'x', value: 10 }])).toMatch(/não existe para effect/);
    const fading = run(p, [
      { op: 'setKeyframe', clipId: 'fx1', prop: 'amount', t: 0, v: 0 },
      { op: 'setKeyframe', clipId: 'fx1', prop: 'amount', t: 1, v: 100 },
    ]);
    expect(effectAt(fading, fx(fading, 'fx1'), 2.5)!.frame!.amount).toBeCloseTo(0.5, 1);
    expect(fails(base(), [{ op: 'addEffect', effect: 'vhs-gasta', camera: { date: '2001-01-01' } }])).toMatch(/câmera/i);
    expect(fails(base(), [{ op: 'addEffect', effect: 'camera-rec', camera: { date: '31/12/1998' } }])).toMatch(/AAAA-MM-DD/);
    expect(fails(base(), [{ op: 'addEffect', effect: 'camera-rec', camera: { time: '25:00' } }])).toMatch(/HH:MM/);
    expect(describeOp({ op: 'addEffect', effect: 'filme-pb' })).toBe('Filme antigo: Filme P&B antigo');
  });

  it('a câmera nasce com a data e a hora de agora, e aceita as pedidas', () => {
    const p = run(base(), [
      { op: 'addEffect', effect: 'camera-rec', id: 'a' },
      { op: 'addEffect', effect: 'camera-seguranca', id: 'b', camera: { date: '1998-07-14', time: '23:59', cam: 3 } },
    ]);
    expect(fx(p, 'a').effect.camera?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(fx(p, 'a').effect.camera?.time).toMatch(/^\d{2}:\d{2}$/);
    expect(fx(p, 'b').effect.camera).toEqual({ date: '1998-07-14', time: '23:59', cam: 3 });
  });

  it('trocar o modelo mantém lugar e força; sair da câmera tira os letreiros', () => {
    let p = run(base(), [{ op: 'addEffect', effect: 'camera-rec', id: 'fx1', at: 1, duration: 4, amount: 70, camera: { date: '1998-07-14', time: '10:00' } }]);
    p = run(p, [{ op: 'updateClip', clipId: 'fx1', set: { effect: { camera: { time: '11:30' } } } }]);
    expect(fx(p, 'fx1').effect.camera).toEqual({ date: '1998-07-14', time: '11:30' });
    p = run(p, [{ op: 'updateClip', clipId: 'fx1', set: { effect: { preset: 'camera-play' } } }]);
    expect(fx(p, 'fx1').effect).toMatchObject({ preset: 'camera-play', camera: { date: '1998-07-14', time: '11:30' } });
    p = run(p, [{ op: 'updateClip', clipId: 'fx1', set: { effect: { preset: 'glitch-leve' } } }]);
    expect(fx(p, 'fx1')).toMatchObject({ start: 1, duration: 4, name: 'Glitch: Glitch leve', props: { amount: { value: 70 } } });
    expect(fx(p, 'fx1').effect.camera).toBeUndefined();
    expect(fails(p, [{ op: 'updateClip', clipId: 'fx1', set: { effect: { preset: 'x' } } }])).toMatch(/effect.preset/);
  });

  it('salvar e abrir de novo mantém o efeito; projeto antigo ganha a faixa Efeitos (por cima de tudo o que aparece)', () => {
    const p = run(base(), [{ op: 'addEffect', effect: 'camera-seguranca', id: 'fx1', camera: { date: '2020-02-29', time: '08:15', cam: 7, showDate: false } }]);
    const again = parseProject(JSON.parse(JSON.stringify(p)));
    expect(fx(again, 'fx1')).toEqual(fx(p, 'fx1'));
    const old = JSON.parse(JSON.stringify(base()));
    old.tracks = old.tracks.filter((t: { kind: string }) => t.kind !== 'effects');
    const opened = parseProject(old);
    const kinds = opened.tracks.map((t) => t.kind);
    expect(kinds.indexOf('effects')).toBe(kinds.indexOf('captions') + 1);
    // Projeto de quando a faixa Efeitos ficava entre Gráficos e Texto: ela sobe para depois das Legendas.
    const before = JSON.parse(JSON.stringify(p));
    const order = ['video', 'graphics', 'effects', 'text', 'captions', 'camera', 'voice', 'audio'];
    before.tracks = before.tracks.filter((t: { kind: string }) => t.kind !== 'sfx' && t.kind !== 'sounds');
    before.tracks.sort((a: { kind: string }, b: { kind: string }) => order.indexOf(a.kind) - order.indexOf(b.kind));
    const moved = parseProject(before).tracks.map((t) => t.kind);
    expect(moved).toEqual(['video', 'graphics', 'text', 'captions', 'effects', 'camera', 'sfx', 'voice', 'sounds', 'audio']);
    expect(fx(parseProject(before), 'fx1')).toEqual(fx(p, 'fx1'));
  });

  it('dividir um efeito deixa os dois pedaços com o mesmo modelo', () => {
    const p = run(base(), [
      { op: 'addEffect', effect: 'filme-super8', id: 'fx1' },
      { op: 'splitClip', clipId: 'fx1', at: 4, newId: 'fx2' },
    ]);
    expect(fx(p, 'fx1')).toMatchObject({ start: 0, duration: 4, effect: { preset: 'filme-super8' } });
    expect(fx(p, 'fx2')).toMatchObject({ start: 4, duration: 5, effect: { preset: 'filme-super8' } });
  });
});

describe('efeito na composição do quadro', () => {
  const scene = () =>
    run(base(), [
      { op: 'addClip', clip: { kind: 'shape', id: 's1', start: 0, duration: 9, shape: { type: 'rect', width: 100, height: 100, color: '#ff0000', radius: 0 } } },
      { op: 'addEffect', effect: 'vhs-caseira', id: 'fx1' },
    ]);

  it('fica por cima de tudo: vídeo, gráficos, textos e legendas', () => {
    const order = layersAt(scene(), 1, isActiveAt).map((l) => (l.kind === 'transition' ? 'tr' : l.clip.id));
    expect(order).toEqual(['v1', 's1', 't1', 'c1', 'fx1']);
    expect(visibleClipsAt(scene(), 1).map((c) => c.id)).not.toContain('fx1');
  });

  it('o quadro inteiro passa pelo gancho, que recebe o quadro do efeito; a imagem volta no lugar', () => {
    const { ctx, calls } = fakeCtx();
    const seen: unknown[][] = [];
    const out = { id: 'saida' };
    renderFrame(ctx, scene(), 1.5, {
      getVideoFrame: () => null,
      scale: 0.5,
      effect: (...args) => {
        seen.push(args);
        return out as unknown as CanvasImageSource;
      },
    });
    expect(seen.length).toBe(1);
    const [fr, src, x, y, w, h] = seen[0] as [ReturnType<typeof effectFrame>, unknown, number, number, number, number];
    expect(fr).toMatchObject({ type: 'vhs', amount: 1, frame: 45 });
    expect(src).toEqual({ id: 'tela' });
    const { width: W, height: H } = scene().settings;
    expect([x, y, w, h]).toEqual([0, 0, W / 2, H / 2]);
    const draw = calls.find((c) => c.name === 'drawImage' && c.args[0] === out);
    expect(draw?.args.slice(1)).toEqual([0, 0, W / 2, H / 2]);
    // O título vem antes do efeito (pega o efeito junto).
    const iFx = calls.findIndex((c) => c.name === 'drawImage' && c.args[0] === out);
    const iText = calls.findIndex((c) => c.name === 'fillText');
    expect(iText).toBeGreaterThanOrEqual(0);
    expect(iText).toBeLessThan(iFx);
  });

  it('força 0 não desenha nada; a câmera desenha os letreiros mesmo sem o gancho', () => {
    const p = run(scene(), [{ op: 'setProperty', clipId: 'fx1', prop: 'amount', value: 0 }]);
    let called = 0;
    renderFrame(fakeCtx().ctx, p, 1, { getVideoFrame: () => null, effect: () => (called++, null) });
    expect(called).toBe(0);
    expect(effectAt(p, fx(p, 'fx1'), 1)).toBeNull();
    const cam = run(base(), [{ op: 'addEffect', effect: 'camera-rec', id: 'cam', camera: { date: '1998-07-14', time: '10:00' } }]);
    const { ctx, calls } = fakeCtx();
    renderFrame(ctx, cam, 2, { getVideoFrame: () => null });
    // Letra de pontos: muitos quadradinhos (fillRect) depois do fundo.
    expect(calls.filter((c) => c.name === 'fillRect').length).toBeGreaterThan(100);
  });

  it('o efeito muda a assinatura do cache de render (trocar o modelo refaz o trecho)', () => {
    const p = scene();
    const q = run(p, [{ op: 'updateClip', clipId: 'fx1', set: { effect: { preset: 'vhs-gasta' } } }]);
    expect(rangeKey(p, 0, 2)).not.toBe(rangeKey(q, 0, 2));
    const decode = () => ({ width: 1920, height: 1080 });
    const withFx = costOf(q, [clip(q, 'v1'), clip(q, 'fx1')], decode);
    expect(withFx.cost).toBeGreaterThan(costOf(q, [clip(q, 'v1')], decode).cost);
    expect(withFx.reasons).toContain('efeito de vídeo');
  });

  it('sozinho não é imagem: a revisão continua vendo só o vídeo', () => {
    const p = run(base(), [{ op: 'addEffect', effect: 'vhs-caseira', id: 'fx1', at: 0, duration: 30 }]);
    expect(reviewEdit(p).duration).toBe(9);
  });

  it('a IA: muda a composição e o foco da etapa é o trecho do efeito', () => {
    const ops: Op[] = [{ op: 'addEffect', effect: 'glitch-leve', at: 2, duration: 1 }];
    expect(changesComposition(ops as unknown as Record<string, unknown>[])).toBe(true);
    expect(changesComposition([{ op: 'updateClip', clipId: 'fx1', set: { effect: { preset: 'vhs-gasta' } } }])).toBe(true);
    const p = applyOps(base(), ops).project;
    expect(stepFocus(ops, p)).toMatchObject({ start: 2, end: 3 });
    const cam = run(base(), [{ op: 'addEffect', effect: 'camera-rec', id: 'cam', amount: 60, camera: { date: '1998-07-14', time: '10:00' } }]);
    const seen = compactClip(clip(cam, 'cam'), true, cam);
    expect(seen).toMatchObject({ kind: 'effect', effect: 'camera-rec', camera: { date: '1998-07-14', time: '10:00' } });
    expect(JSON.stringify(seen)).toContain('amount');
  });
});

describe('quadro a quadro', () => {
  it('força 0 é a imagem limpa; força 1 é o modelo', () => {
    for (const e of EFFECT_PRESETS) {
      if (e.type === 'camera' || e.type === 'shine') continue;
      const clean = paramsAt(e.type, e.params, 0);
      for (const [k, v] of Object.entries(EFFECT_CLEAN[e.type])) expect(clean[k]).toBe(['lines', 'blockSize', 'hue', 'grainSize', 'burst'].includes(k) ? (e.params[k] ?? v) : v);
      const full = paramsAt(e.type, e.params, 1);
      for (const [k, v] of Object.entries(e.params)) expect(full[k]).toBeCloseTo(v, 9);
    }
  });

  it('o mesmo quadro desenha sempre igual; outra semente muda os sorteios', () => {
    for (const e of EFFECT_PRESETS) {
      if (e.type === 'camera' || e.type === 'shine') continue;
      expect(effectFrame(e.id, 1, 37, 30, 11)).toEqual(effectFrame(e.id, 1, 37, 30, 11));
    }
    const a = effectFrame('filme-pb', 1, 10, 30, 1)!.film!;
    const b = effectFrame('filme-pb', 1, 10, 30, 2)!.film!;
    expect(a).not.toEqual(b);
  });

  it('o glitch leve falha algumas vezes em 5 s (nem nunca, nem o tempo todo)', () => {
    const p = paramsAt('glitch', EFFECT_PRESETS.find((e) => e.id === 'glitch-leve')!.params, 1);
    let on = 0;
    let bursts = 0;
    let was = false;
    for (let f = 0; f < 150; f++) {
      const g = glitchAt(p, f, 30, 5);
      const now = g.on > 0;
      if (now) on++;
      if (now && !was) bursts++;
      was = now;
    }
    expect(bursts).toBeGreaterThanOrEqual(2);
    expect(on).toBeLessThan(75);
    // Nenhuma semente passa mais de 4 s sem falha (uma janela vazia de vez em quando, nunca duas seguidas).
    for (let seed = 0; seed < 400; seed++) {
      let gap = 0;
      let worst = 0;
      for (let f = 0; f < 300; f++) {
        gap = glitchAt(p, f, 30, seed).on > 0 ? 0 : gap + 1;
        worst = Math.max(worst, gap);
      }
      expect(worst, `semente ${seed}`).toBeLessThan(125);
      // O glitch num trecho curto ("na virada") falha logo no começo.
      expect([0, 1, 2, 3, 4, 5].some((f) => glitchAt(p, f, 30, seed).on > 0), `semente ${seed}`).toBe(true);
    }
    const pane = paramsAt('glitch', EFFECT_PRESETS.find((e) => e.id === 'glitch-pane')!.params, 1);
    let onPane = 0;
    for (let f = 0; f < 150; f++) if (glitchAt(pane, f, 30, 5).on > 0) onPane++;
    expect(onPane).toBeGreaterThan(on);
  });

  it('filme: risco, poeira e balanço mudam a cada quadro; a fita gasta tem a faixa de tracking embaixo e a com defeito, faixas subindo', () => {
    const frames = Array.from({ length: 30 }, (_, f) => effectFrame('filme-pb', 1, f, 30, 3)!.film!);
    expect(new Set(frames.map((f) => f.weaveX.toFixed(8))).size).toBeGreaterThan(20);
    expect(frames.some((f) => f.scratches.length > 0)).toBe(true);
    expect(effectFrame('vhs-caseira', 1, 0, 30, 3)!.tracking!.bands.length).toBe(0);
    expect(effectFrame('vhs-gasta', 1, 0, 30, 3)!.tracking!.bands.length).toBe(1);
    expect(effectFrame('vhs-defeito', 1, 0, 30, 3)!.tracking!.bands.length).toBe(2);
  });

  it('câmera: a base de fita por baixo, com a força junto; letreiros com relógio andando', () => {
    const look = effectLook({ preset: 'camera-rec', seed: 1, camera: { date: '1998-12-31', time: '23:59' } }, 1, 61.2, 30)!;
    expect(look.frame).toMatchObject({ type: 'vhs' });
    expect(look.frame!.amount).toBeCloseTo(0.45, 6);
    const texts = look.osd!.items.map((i) => i.text);
    expect(texts).toContain('REC');
    expect(texts).toContain('0:01:01');
    // 23:59 + 61 s: virou o ano.
    expect(texts).toContain('01 JAN 1999');
    expect(texts).toContain('00:00');
    const cctv = cameraOsd({ mode: 'cctv', date: '2024-03-05', time: '08:00', cam: 3 }, 5);
    expect(cctv.items.map((i) => i.text)).toEqual(expect.arrayContaining(['CAM 03', '05/03/2024', '08:00:05']));
    const hidden = cameraOsd({ mode: 'play', date: '2024-03-05', time: '08:00', showDate: false }, 0);
    expect(hidden.items.map((i) => i.text).join(' ')).not.toMatch(/2024/);
  });
});
