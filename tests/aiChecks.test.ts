import { describe, expect, it } from 'vitest';
import { CHECK_ROUNDS, CheckLedger, checksForAi, requiredChecks } from '../src/core/aiChecks';
import { coverageWarnings } from '../src/core/coverage';
import { forgottenLayers, unreadVideos } from '../src/core/forgotten';
import type { Op } from '../src/core/operations';
import { drawItemsAt, seenItems } from '../src/core/render';
import { base, run } from './fixtures';

const behindOps: Op[] = [
  { op: 'updateClip', clipId: 'v1', set: { cutout: true } },
  { op: 'setMatte', clipId: 't1', source: 'v1', mode: 'person' },
];

describe('conferência obrigatória da IA', () => {
  it('texto atrás da pessoa cobra a conferência quadro a quadro; mexer em outra coisa, não', () => {
    const p = run(base(), behindOps);
    expect(requiredChecks(p, behindOps)).toMatchObject([{ key: 'atras:t1', tool: 'check_behind_person', args: { layerId: 't1' } }]);
    // Mudar a letra ou o vídeo por baixo muda a borda.
    expect(requiredChecks(p, [{ op: 'updateClip', clipId: 't1', set: { text: 'OUTRO' } }])).toHaveLength(1);
    expect(requiredChecks(p, [{ op: 'renameProject', name: 'x' }])).toEqual([]);
    expect(requiredChecks(base(), [{ op: 'updateClip', clipId: 't1', set: { text: 'OUTRO' } }])).toEqual([]);
  });

  it('montagem com três camadas novas cobra o rascunho só do trecho delas', () => {
    const ops: Op[] = [1, 2, 3].map((n) => ({ op: 'addClip', clip: { kind: 'title', id: `n${n}`, text: 'A', start: n, duration: 1 } }));
    expect(requiredChecks(run(base(), ops), ops)).toMatchObject([{ key: 'quadros', tool: 'render_draft', args: { start: 1, end: 4 } }]);
    expect(requiredChecks(run(base(), ops.slice(0, 2)), ops.slice(0, 2))).toEqual([]);
  });

  it('dá a nota, conta as rodadas e para na terceira', () => {
    const p = run(base(), behindOps);
    const led = new CheckLedger();
    const owed = led.add(requiredChecks(p, behindOps));
    expect(checksForAi(owed).conferir).toHaveLength(1);
    expect(led.due(p)).toHaveLength(1);
    const res = (bad: number, extra = {}) => ({ state: 'done', layerId: 't1', frames: 100, bad, ...extra });
    expect(led.done('check_behind_person', { state: 'pending' })).toBeNull();
    expect(led.done('check_behind_person', res(30))).toMatchObject({ ok: false, round: 1 });
    expect(led.due(p)).toHaveLength(1);
    led.add(requiredChecks(p, behindOps));
    expect(led.done('check_behind_person', res(2))).toMatchObject({ ok: true, round: 2 });
    expect(led.due(p)).toEqual([]);
    // Pedido novo: a conta recomeça; na última rodada, manda parar e contar o que sobrou.
    led.begin();
    led.add(requiredChecks(p, behindOps));
    for (let i = 1; i < CHECK_ROUNDS; i++) expect(led.done('check_behind_person', res(9))).toMatchObject({ ok: false, round: i });
    expect(led.done('check_behind_person', res(9))!.next).toMatch(/Pare de tentar/);
    expect(led.due(p)).toEqual([]);
    expect(led.add(requiredChecks(p, behindOps))).toEqual([]);
  });

  it('desfeito pela pessoa: não cobra mais', () => {
    const p = run(base(), behindOps);
    const led = new CheckLedger();
    led.add(requiredChecks(p, behindOps));
    expect(led.due(base())).toEqual([]);
  });

  it('render_draft: piscada e buraco reprovam; troca de propósito passa', () => {
    const led = new CheckLedger();
    const ops: Op[] = [1, 2, 3].map((n) => ({ op: 'addClip', clip: { kind: 'title', id: `n${n}`, text: 'A', start: n, duration: 1 } }));
    led.add(requiredChecks(run(base(), ops), ops));
    expect(led.done('render_draft', { ok: false, issues: [{ kind: 'piscada' }] })).toMatchObject({ ok: false });
    expect(led.done('render_draft', { ok: false, issues: [{ kind: 'troca' }] })).toMatchObject({ ok: true });
  });
});

describe('camadas esquecidas', () => {
  const hide = (id: string): Op => ({ op: 'setProperty', clipId: id, prop: 'opacity', value: 0 });
  it('acha a camada com opacidade fixa em 0 e avisa a IA', () => {
    expect(forgottenLayers(base())).toEqual([]);
    const p = run(base(), [hide('t1')]);
    expect(forgottenLayers(p).map((c) => c.id)).toEqual(['t1']);
    expect(coverageWarnings(p).find((w) => w.kind === 'camadasInvisiveis')).toMatchObject({ count: 1, clipIds: ['t1'] });
  });

  it('não conta a que aparece em algum momento, a que serve de molde nem o vídeo com som', () => {
    const anim = run(base(), [hide('t1'), { op: 'setKeyframe', clipId: 't1', prop: 'opacity', t: 0.5, v: 1 }]);
    expect(forgottenLayers(anim)).toEqual([]);
    const mold = run(base(), [{ op: 'addClip', clip: { kind: 'title', id: 't9', text: 'X', start: 0, duration: 2 } }, { op: 'setMatte', clipId: 't9', source: 't1', mode: 'alpha' }, hide('t1')]);
    expect(forgottenLayers(mold)).toEqual([]);
    const video = run(base(), [hide('v1')]);
    const heard = video.media.find((m) => m.id === (video.clips.find((c) => c.id === 'v1') as { mediaId: string }).mediaId)!.hasAudio;
    expect(forgottenLayers(video).some((c) => c.id === 'v1')).toBe(!heard);
  });

  it('a camada com opacidade 0 não é desenhada, mas continua separando as cenas 3D', () => {
    const ids = (p: ReturnType<typeof base>, t = 0.5) => seenItems(drawItemsAt(p, t), t).map((l) => (l.kind === 'clip' ? l.clip.id : l.kind === 'scene' ? l.clips.map((c) => c.id) : l.kind));
    expect(ids(base())).toEqual(['v1', 't1', 'c1']);
    expect(ids(run(base(), [hide('t1')]))).toEqual(['v1', 'c1']);
    // Com pontos, só some enquanto está em 0.
    const fade = run(base(), [
      { op: 'setKeyframe', clipId: 't1', prop: 'opacity', t: 0, v: 0, ease: 'hold' },
      { op: 'setKeyframe', clipId: 't1', prop: 'opacity', t: 1, v: 1 },
    ]);
    expect([0.5, 1.2].map((t) => ids(fade, t).includes('t1'))).toEqual([false, true]);
    // Com rastro ela pode aparecer noutro instante de dentro do quadro: segue o caminho de sempre.
    expect(ids(run(fade, [{ op: 'updateClip', clipId: 't1', set: { motionBlur: 50 } } as Op]))).toContain('t1');
    const title = (id: string, extra: object = {}): Op => ({ op: 'addClip', clip: { kind: 'title', id, text: 'A', start: 0, duration: 3, ...extra } }) as Op;
    const p = run(base(), [title('a', { threeD: true }), title('meio'), title('b', { threeD: true }), hide('meio')]);
    expect(ids(p).filter((x) => Array.isArray(x))).toEqual([['a'], ['b']]);
    expect(ids(p)).not.toContain('meio');
    // A cena em que tudo está escondido também sai.
    expect(ids(run(p, [hide('b')])).filter((x) => Array.isArray(x))).toEqual([['a']]);
  });

  it('a exportação não lê o vídeo escondido que nada usa', () => {
    const copy: Op[] = [{ op: 'addClip', clip: { kind: 'video', id: 'v9', mediaId: 'm1', start: 0, duration: 3, row: 1 } } as Op, { op: 'updateClip', clipId: 'v9', set: { muted: true } } as Op];
    expect([...unreadVideos(run(base(), copy))]).toEqual([]);
    const p = run(base(), [...copy, hide('v9')]);
    expect([...unreadVideos(p)]).toEqual(['v9']);
    // Citado por outra camada (como o vídeo em que um texto está preso), continua sendo lido.
    const cited = { ...p, clips: p.clips.map((c) => (c.id === 't1' ? { ...c, glue: { videoId: 'v9' } } : c)) } as unknown as typeof p;
    expect([...unreadVideos(cited)]).toEqual([]);
  });
});
