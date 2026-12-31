import { describe, expect, it } from 'vitest';
import { compileAudioPlan } from '../src/core/audio/plan';
import { buildContext } from '../src/core/api';
import { parseProject, type VideoClip } from '../src/core/model';
import { describeOp } from '../src/core/operations';
import { isActiveAt, videosToShow, visibleClipsAt } from '../src/core/render';
import { rangeSignature, pieces } from '../src/core/renderCache';
import { EditorSession } from '../src/core/session';
import { SAMPLE_RATE } from '../src/core/time';
import {
  heldSourceTime,
  layersAt,
  maxTransitionDuration,
  progressAt,
  RAMP_PEAK,
  rampAt,
  rampExtra,
  rampTime,
  seamNear,
  TRANSITIONS,
  transitionLabel,
  transitionSpans,
  videoSeams,
  visualExtent,
} from '../src/core/transitions';
import { clip, fails, run, videos } from './fixtures';

// a [0, 4) do arquivo 2–6, b [4, 8) do arquivo 10–14 (sobra dos dois lados), c [8, 10) da m2 desde o começo (sem sobra antes).
const three = () =>
  videos([
    ['a', 0, 4, 2],
    ['b', 4, 4, 10],
    ['c', 8, 2, 0, 'm2'],
  ]);
const tr = (p: ReturnType<typeof three>, id: string) => (clip(p, id) as VideoClip).transitionOut;

describe('transições: modelo na emenda', () => {
  it('fica no vídeo de antes, com a duração padrão do tipo e a direção', () => {
    const p = run(three(), [
      { op: 'setTransition', clipId: 'a', type: 'dissolve' },
      { op: 'setTransition', clipId: 'b', type: 'push', direction: 'up', duration: 1 },
    ]);
    expect(tr(p, 'a')).toEqual({ type: 'dissolve', duration: 0.8 });
    expect(tr(p, 'b')).toEqual({ type: 'push', duration: 1, direction: 'up' });
    const spans = transitionSpans(p);
    expect(spans.map((s) => [s.a.id, s.b.id, s.cut, s.t0, s.t1])).toEqual([
      ['a', 'b', 4, 3.6, 4.4],
      ['b', 'c', 8, 7.5, 8.5],
    ]);
  });

  it('pelo tempo do corte (at), a emenda mais perto', () => {
    const p = run(three(), [{ op: 'setTransition', at: 8.1, type: 'whip' }]);
    expect(tr(p, 'b')).toEqual({ type: 'whip', duration: 0.4, direction: 'left' });
    expect(seamNear(p, 6)).toBeUndefined();
    expect(fails(p, [{ op: 'setTransition', at: 6, type: 'dissolve' }])).toMatch(/Não há emenda/);
  });

  it('recusa sem vídeo do outro lado, tipo errado, duração demais e direção onde não cabe', () => {
    const p = three();
    expect(fails(p, [{ op: 'setTransition', clipId: 'c', type: 'dissolve' }])).toMatch(/Não há vídeo logo depois/);
    expect(fails(p, [{ op: 'setTransition', clipId: 'a', type: 'estrela' as never }])).toMatch(/type:/);
    expect(fails(p, [{ op: 'setTransition', clipId: 'b', type: 'dissolve', duration: 2.5 }])).toMatch(/no máximo 2.00 s/);
    expect(fails(p, [{ op: 'setTransition', clipId: 'a', type: 'dissolve', direction: 'up' }])).toMatch(/direction só vale/);
    expect(fails(p, [{ op: 'setTransition', clipId: 'a', type: null, duration: 1 }])).toMatch(/não mande duration/);
    expect(fails(p, [{ op: 'setTransition', type: 'dissolve' } as never])).toMatch(/clipId .* ou at/);
    expect(maxTransitionDuration(clip(p, 'b'), clip(p, 'c'))).toBe(2);
  });

  it('trocar o tipo guarda a duração escolhida; null tira', () => {
    let p = run(three(), [{ op: 'setTransition', clipId: 'a', type: 'dissolve', duration: 1.5 }]);
    p = run(p, [{ op: 'setTransition', clipId: 'a', type: 'push' }]);
    expect(tr(p, 'a')).toEqual({ type: 'push', duration: 1.5, direction: 'left' });
    p = run(p, [{ op: 'setTransition', clipId: 'a', type: null }]);
    expect(tr(p, 'a')).toBeUndefined();
  });

  it('dividir o vídeo de antes leva a transição para o pedaço da direita (o que encosta no corte)', () => {
    let p = run(three(), [{ op: 'setTransition', clipId: 'a', type: 'dissolve' }]);
    p = run(p, [{ op: 'splitClip', clipId: 'a', at: 2, newId: 'a2' }]);
    expect(tr(p, 'a')).toBeUndefined();
    expect(tr(p, 'a2')).toEqual({ type: 'dissolve', duration: 0.8 });
    expect(transitionSpans(p).map((s) => [s.a.id, s.b.id])).toEqual([['a2', 'b']]);
  });

  it('apagar um trecho no meio do vídeo de antes mantém a transição; cortar através da emenda a tira', () => {
    const p0 = run(three(), [{ op: 'setTransition', clipId: 'a', type: 'dissolve' }]);
    const kept = run(p0, [{ op: 'removeRanges', ranges: [[1, 2]] }]);
    expect(transitionSpans(kept).map((s) => [s.b.id, s.cut])).toEqual([['b', 3]]);
    const cut = run(p0, [{ op: 'removeRanges', ranges: [[3.5, 4.5]] }]);
    expect(transitionSpans(cut)).toEqual([]);
    // Nenhum vídeo guarda a transição antiga (ela não passa para a emenda nova).
    expect(cut.clips.some((c) => c.kind === 'video' && c.transitionOut)).toBe(false);
  });

  it('apagar o vídeo de depois (Delete sem buraco) tira a transição em vez de passá-la ao próximo', () => {
    const p0 = run(three(), [{ op: 'setTransition', clipId: 'a', type: 'dissolve' }]);
    const p = run(p0, [{ op: 'removeRanges', ranges: [[4, 8]] }]);
    expect(videoSeams(p).map((s) => [s.a.id, s.b.id])).toEqual([['a', 'c']]);
    expect(transitionSpans(p)).toEqual([]);
  });

  it('mover o vídeo para longe tira a transição; aparar com ripple mantém a emenda', () => {
    const p0 = run(three(), [{ op: 'setTransition', clipId: 'a', type: 'dissolve' }]);
    expect(tr(run(p0, [{ op: 'updateClip', clipId: 'b', set: { start: 20 } }]), 'a')).toBeUndefined();
    const trimmed = run(p0, [{ op: 'trimClip', clipId: 'a', edge: 'end', delta: -1 }]);
    expect(transitionSpans(trimmed).map((s) => [s.a.id, s.b.id, s.cut])).toEqual([['a', 'b', 3]]);
  });

  it('salvar e abrir: a transição volta igual; sem vídeo do outro lado, sai; tipo desconhecido é ignorado', () => {
    const p = run(three(), [{ op: 'setTransition', clipId: 'b', type: 'wipe', direction: 'down', duration: 0.7 }]);
    const back = parseProject(JSON.parse(JSON.stringify(p)));
    expect(tr(back, 'b')).toEqual({ type: 'wipe', duration: 0.7, direction: 'down' });
    const raw = JSON.parse(JSON.stringify(p));
    raw.clips.find((c: { id: string }) => c.id === 'c').start = 30;
    expect(tr(parseProject(raw), 'b')).toBeUndefined();
    raw.clips.find((c: { id: string }) => c.id === 'a').transitionOut = { type: 'estrela', duration: 1 };
    expect(tr(parseProject(raw), 'a')).toBeUndefined();
  });

  it('a duração vale no máximo o menor dos dois pedaços (duas transições num pedaço nunca se encostam)', () => {
    let p = run(three(), [
      { op: 'setTransition', clipId: 'a', type: 'dissolve', duration: 4 },
      { op: 'setTransition', clipId: 'b', type: 'dissolve', duration: 2 },
    ]);
    // Encurtar b depois: a duração guardada fica, a que vale é limitada.
    p = run(p, [{ op: 'trimClip', clipId: 'b', edge: 'end', delta: -2.5, ripple: true }]);
    const [ab, bc] = transitionSpans(p);
    expect(ab.duration).toBe(1.5);
    expect(bc.duration).toBe(1.5);
    expect(ab.t1).toBeLessThanOrEqual(bc.t0 + 1e-9);
  });
});

describe('transições: o que aparece em cada instante', () => {
  const p = run(three(), [
    { op: 'setTransition', clipId: 'a', type: 'dissolve', duration: 2 },
    { op: 'setTransition', clipId: 'b', type: 'flashWhite', duration: 2 },
  ]);

  it('na janela, os dois vídeos viram uma camada só; fora dela, cada um sozinho', () => {
    expect(layersAt(p, 2.9, isActiveAt).map((l) => l.kind)).toEqual(['clip']);
    const mid = layersAt(p, 4, isActiveAt);
    expect(mid).toHaveLength(1);
    expect(mid[0].kind === 'transition' && [mid[0].span.a.id, mid[0].span.b.id, mid[0].u]).toEqual(['a', 'b', 0.5]);
    expect(visibleClipsAt(p, 3.5).map((c) => c.id)).toEqual(['a', 'b']);
    expect(visibleClipsAt(p, 5.1).map((c) => c.id)).toEqual(['b']);
    expect(progressAt(transitionSpans(p)[0], 3)).toBe(0);
  });

  it('cada lado no seu ponto do arquivo: o de antes continua depois do fim, o de depois começa antes', () => {
    const at = (t: number) => videosToShow(p, t).map((v) => [v.clip.id, Math.round(v.src * 1000) / 1000, v.hold]);
    expect(at(3.5)).toEqual([
      ['a', 5.5, false],
      ['b', 9.5, false],
    ]);
    expect(at(4.5)).toEqual([
      ['a', 6.5, false],
      ['b', 10.5, false],
    ]);
  });

  it('sem sobra no arquivo, o primeiro quadro fica parado (com o aviso de quanto)', () => {
    const sp = transitionSpans(p)[1];
    expect(sp.holdB).toBe(1);
    expect(sp.holdA).toBe(0);
    expect(heldSourceTime(p, clip(p, 'c') as VideoClip, 7.5)).toEqual({ src: 0, hold: true });
    expect(videosToShow(p, 7.4).find((v) => v.clip.id === 'c')).toEqual({ clip: clip(p, 'c'), src: 0, hold: true });
    // O de antes passa do fim do arquivo (20 s): o último quadro fica parado.
    const end = videos([
      ['x', 0, 4, 16],
      ['y', 4, 4, 2],
    ]);
    const q = run(end, [{ op: 'setTransition', clipId: 'x', type: 'dissolve', duration: 2 }]);
    expect(transitionSpans(q)[0].holdA).toBe(1);
    expect(heldSourceTime(q, clip(q, 'x') as VideoClip, 4.9).hold).toBe(true);
  });

  it('a extensão de cada vídeo inclui a metade das transições dos lados', () => {
    expect(visualExtent(p, clip(p, 'b'))).toEqual([3, 9]);
    expect(visualExtent(p, clip(p, 'a'))).toEqual([0, 5]);
  });
});

describe('transições: giro e rampa de velocidade', () => {
  it('o giro guarda o sentido (horário por padrão) e recusa para cima ou para baixo', () => {
    const p = run(three(), [{ op: 'setTransition', clipId: 'a', type: 'spin' }]);
    expect(tr(p, 'a')).toEqual({ type: 'spin', duration: 0.6, direction: 'right' });
    expect(transitionLabel(tr(p, 'a')!)).toBe('Giro ↻ 0,6 s');
    expect(tr(run(p, [{ op: 'setTransition', clipId: 'a', type: 'spin', direction: 'left' }]), 'a')?.direction).toBe('left');
    expect(fails(p, [{ op: 'setTransition', clipId: 'a', type: 'spin', direction: 'up' }])).toMatch(/horário/);
    // De uma transição que anda para uma que gira (e ao contrário), a direção antiga não serve.
    const pushed = run(three(), [{ op: 'setTransition', clipId: 'a', type: 'push', direction: 'up' }]);
    expect(tr(run(pushed, [{ op: 'setTransition', clipId: 'a', type: 'spin' }]), 'a')?.direction).toBe('right');
    expect(tr(run(p, [{ op: 'setTransition', clipId: 'a', type: 'push' }]), 'a')?.direction).toBe('left');
    // Na janela, os dois lados viram uma camada só, como nas outras.
    expect(layersAt(p, 4.1, isActiveAt).map((l) => l.kind)).toEqual(['transition']);
  });

  it('na rampa, cada vídeo aparece só no próprio pedaço e o arquivo anda mais rápido perto do corte', () => {
    const p = run(three(), [{ op: 'setTransition', clipId: 'a', type: 'speedRamp', duration: 0.8 }]);
    const [a, b] = [clip(p, 'a') as VideoClip, clip(p, 'b') as VideoClip];
    const sp = transitionSpans(p)[0];
    const extra = rampExtra(0.8);
    expect(extra).toBeCloseTo(0.3, 9);
    // Nenhuma camada de transição: o vídeo de antes até o corte, o de depois a partir dele.
    expect(layersAt(p, 3.9, isActiveAt)).toEqual([{ kind: 'clip', clip: a }]);
    expect(layersAt(p, 4.1, isActiveAt)).toEqual([{ kind: 'clip', clip: b }]);
    expect(videosToShow(p, 3.9).map((v) => v.clip.id)).toEqual(['a']);
    expect(visualExtent(p, a)).toEqual([0, 4]);
    // Fora da janela e no começo dela, o tempo normal e a velocidade normal.
    expect(heldSourceTime(p, a, 3)).toEqual({ src: 5, hold: false });
    expect(heldSourceTime(p, a, 3.6)).toEqual({ src: 5.6, hold: false, rate: 1 });
    // Logo antes do corte: quase RAMP_PEAK vezes mais rápido e quase `extra` adiantado.
    const late = heldSourceTime(p, a, 4 - 1.6e-3);
    expect(late.rate).toBeCloseTo(RAMP_PEAK, 1);
    expect(late.src).toBeCloseTo(6 + extra - 1.6e-3 * RAMP_PEAK, 3);
    // No quadro do corte guardado em milésimos (até meio milésimo antes dele), já é o de depois, na rampa dele.
    const edge = heldSourceTime(p, b, 4 - 3.4e-4);
    expect(edge.rate).toBeCloseTo(RAMP_PEAK, 1);
    expect(edge.src).toBeCloseTo(10 - extra, 2);
    // O de depois começa atrasado o mesmo tanto, rápido, e chega ao tempo normal no fim da janela.
    const early = heldSourceTime(p, b, 4);
    expect(early.rate).toBeCloseTo(RAMP_PEAK, 6);
    expect(early.src).toBeCloseTo(10 - extra, 6);
    expect(heldSourceTime(p, b, 4.4)).toEqual({ src: 10.4, hold: false });
    // O arquivo nunca volta e a velocidade só sobe até o corte.
    let last = -Infinity;
    for (let i = 0; i < 24; i++) {
      const now = heldSourceTime(p, a, 3.6 + i / 60).src;
      expect(now).toBeGreaterThan(last);
      last = now;
    }
    expect(rampTime(sp, 'a', 3.8).rate).toBeCloseTo(1 + (RAMP_PEAK - 1) / 8, 9);
    expect(rampAt(p, a, 4.1)).toBeUndefined();
    expect(rampAt(p, b, 4.1)?.side).toBe('b');
  });

  it('rampa sem sobra no arquivo: avisa quanto o quadro fica parado', () => {
    // b [4, 8) vem depois de a; c começa no início do arquivo dele (sem sobra antes).
    const p = run(three(), [{ op: 'setTransition', clipId: 'b', type: 'speedRamp', duration: 0.8 }]);
    const sp = transitionSpans(p)[0];
    expect(sp.holdA).toBe(0);
    expect(sp.holdB).toBeCloseTo(0.3, 9);
    expect(heldSourceTime(p, clip(p, 'c') as VideoClip, 8)).toEqual({ src: 0, hold: true });
  });
});

describe('transições: som, cache de render, Claude e textos', () => {
  it('o som cruza na emenda com a mesma duração da transição (até onde há sobra)', () => {
    const p = run(three(), [
      { op: 'setTransition', clipId: 'a', type: 'dissolve', duration: 1 },
      { op: 'setTransition', clipId: 'b', type: 'dissolve', duration: 1 },
    ]);
    const segs = compileAudioPlan(p).segments;
    const [a, b, c] = segs;
    expect(a.post).toBe(SAMPLE_RATE / 2);
    expect(b.pre).toBe(SAMPLE_RATE / 2);
    expect(a.edgeOut).toEqual({ len: SAMPLE_RATE, cross: true });
    // c começa no início do arquivo: não há som antes dele, então a emenda b→c usa uma rampa curta.
    expect(c.pre).toBe(0);
    expect(b.edgeOut.cross).toBe(false);
    // Sem transição, o som cruzado padrão de 60 ms.
    const plain = compileAudioPlan(three()).segments;
    expect(plain[0].post).toBe(Math.round(0.03 * SAMPLE_RATE));
  });

  it('a chave do cache muda com a transição e a janela vira um pedaço à parte', () => {
    const p0 = three();
    const p1 = run(p0, [{ op: 'setTransition', clipId: 'a', type: 'dissolve', duration: 1 }]);
    const p2 = run(p0, [{ op: 'setTransition', clipId: 'a', type: 'push', duration: 1 }]);
    expect(rangeSignature(p0, 3, 5)).not.toBe(rangeSignature(p1, 3, 5));
    expect(rangeSignature(p1, 3, 5)).not.toBe(rangeSignature(p2, 3, 5));
    // Só a metade depois do corte: o vídeo de antes aparece nela e entra na chave.
    expect(rangeSignature(p1, 4, 4.4)).toContain('"tr"');
    const decode = () => ({ width: 1920, height: 1080 });
    const win = pieces(p1, decode).find((pc) => pc.start === 3.5 && pc.end === 4);
    expect(win?.reasons).toContain('transição');
    expect(pieces(p1, decode).some((pc) => pc.start === 4 && pc.end === 4.5)).toBe(true);
  });

  it('o Claude vê a transição no contexto, e o cartão descreve em português', () => {
    const s = new EditorSession();
    s.load(run(three(), [{ op: 'setTransition', clipId: 'a', type: 'whip', duration: 0.5, direction: 'right' }]), null);
    s.setSelection({ clipIds: ['a'] });
    const ctx = buildContext(s, {}) as { selection: { transitionOut?: unknown }[] };
    expect(ctx.selection[0].transitionOut).toEqual({ type: 'whip', duration: 0.5, direction: 'right' });
    expect(describeOp({ op: 'setTransition', clipId: 'a', type: 'whip', duration: 0.5, direction: 'right' })).toBe('Transição Chicote → 0,5 s');
    expect(describeOp({ op: 'setTransition', clipId: 'a', type: null })).toBe('Tirar transição');
    expect(transitionLabel({ type: 'dissolve', duration: 0.8 })).toBe('Dissolver 0,8 s');
  });

  it('todos os tipos têm nome, grupo e duração dentro dos limites', () => {
    expect(new Set(TRANSITIONS.map((d) => d.id)).size).toBe(15);
    for (const d of TRANSITIONS) {
      expect(d.label.length).toBeGreaterThan(2);
      expect(d.duration).toBeGreaterThanOrEqual(0.1);
      expect(d.duration).toBeLessThanOrEqual(4);
    }
  });
});
