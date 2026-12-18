import { describe, expect, it } from 'vitest';
import { type Project, createProject, findClip, projectDuration } from '../src/core/model';
import { type Op, applyOps } from '../src/core/operations';
import {
  anchoredScroll,
  deleteOps,
  fmtRemoved,
  followScroll,
  isTextEntry,
  lockedSplitTrack,
  markedRange,
  shouldFit,
  splitTargets,
  rulerTicks,
  tickStep,
  timelineWidth,
  visibleClips,
  withIn,
  withOut,
  zoomBounds,
  CLICK_SLOP_PX,
  groupMagnet,
  groupMoveOps,
  pastClickSlop,
  editPoints,
  nextEdit,
  prevEdit,
  clipAtPlayhead,
  trimToPlayheadPlan,
  clipRun,
  trimToPlayheadSpan,
  clipRows,
  magnetEdges,
  magnetMove,
  videoGaps,
  laneGapAt,
  closeGapOps,
  snapNeedle,
  strongEditPoints,
  trimMagnet,
} from '../src/renderer/timelineLogic';
import { base, clip, run, videos } from './fixtures';

/** Os vídeos em ordem: [id, início, duração]. */
const vidsOf = (p: Project) =>
  p.clips
    .filter((c) => c.kind === 'video')
    .sort((a, b) => a.start - b.start)
    .map((c) => [c.id, c.start, c.duration]);

/** v1 [0,6), t1 título [0,6), c1 legenda [3,4); e o mesmo projeto com a faixa de vídeo travada. */
function ctrlB(): { p: Project; locked: Project } {
  const p = applyOps(createProject(), [
    { op: 'addMedia', media: { id: 'm1', path: '/v/a.mp4', name: 'a.mp4', duration: 10, width: 64, height: 64, hasAudio: true } },
    { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', start: 0, duration: 6 } },
    { op: 'addClip', clip: { kind: 'title', id: 't1', text: 'A', start: 0, duration: 6 } },
    { op: 'addClip', clip: { kind: 'caption', id: 'c1', text: 'b', start: 3, duration: 1 } },
  ]).project;
  return { p, locked: applyOps(p, [{ op: 'updateTrack', trackId: 'trk_video', set: { locked: true } }]).project };
}

describe('marcas, alvos do Ctrl+B e chips', () => {
  it('marcas I e O', () => {
    const m = withOut(withIn({ in: null, out: null }, 3), 3.5);
    expect(markedRange(m)).toEqual([3, 3.5]);
    expect(markedRange(withIn(m, 4))).toBeNull(); // invertidas
    expect(markedRange({ in: 3, out: 3.0005 })).toBeNull(); // tamanho zero
    expect(markedRange({ in: null, out: 2 })).toBeNull();
  });
  it('Ctrl+B corta o escolhido ali; sem nada escolhido ali, a linha do tempo inteira; perto da borda, nada', () => {
    const { p, locked } = ctrlB();
    expect(splitTargets(p, ['t1', 'c1'], 2)).toEqual(['t1']);
    expect(splitTargets(p, [], 2)).toEqual(['v1', 't1']);
    expect(splitTargets(p, [], 3.5)).toEqual(['v1', 't1', 'c1']);
    expect(splitTargets(p, [], 6.02)).toEqual([]);
    expect(splitTargets(p, [], 0.02)).toEqual([]);
    expect(splitTargets(p, ['c1'], 5)).toEqual(['v1', 't1']);
    // Faixa travada fica de fora (o título, destravado, ainda corta).
    expect(splitTargets(locked, [], 2)).toEqual(['t1']);
    // A música também corta em dois pedaços (não perde nada nem anda: toca igual).
    const withMusic = run(p, [
      { op: 'addMedia', media: { id: 'mu', path: '/m/musica.mp3', name: 'musica.mp3', duration: 30, width: 0, height: 0, hasAudio: true } },
      { op: 'addClip', clip: { kind: 'audio', id: 'mus', mediaId: 'mu', start: 0, duration: 8 } },
    ]);
    expect(splitTargets(withMusic, [], 2)).toEqual(['v1', 't1', 'mus']);
    const cut = run(withMusic, splitTargets(withMusic, [], 2).map((clipId) => ({ op: 'splitClip', clipId, at: 2 }) as Op));
    const music = cut.clips.filter((c) => c.kind === 'audio').map((c) => [c.start, c.duration, (c as { in?: number }).in ?? 0]);
    expect(music).toEqual([[0, 2, 0], [2, 6, 2]]);
  });
  it('Ctrl+B numa faixa travada diz qual faixa está travada', () => {
    const { p, locked } = ctrlB();
    expect(lockedSplitTrack(locked, [], 2)).toBe('Vídeo');
    expect(lockedSplitTrack(p, [], 2)).toBeNull();
    expect(lockedSplitTrack(locked, [], 6.02)).toBeNull();
  });
  it('marca nova do lado errado tira a outra', () => {
    expect(withIn({ in: null, out: 5 }, 10)).toEqual({ in: 10, out: null });
    expect(withOut({ in: 10, out: null }, 3)).toEqual({ in: null, out: 3 });
    expect(withOut(withIn({ in: null, out: null }, 3), 3)).toEqual({ in: 3, out: 3 });
  });
  it('teclas de edição valem com o controle deslizante em foco', () => {
    expect(isTextEntry({ tagName: 'INPUT', type: 'range' })).toBe(false);
    expect(isTextEntry({ tagName: 'INPUT', type: 'number' })).toBe(true);
    expect(isTextEntry({ tagName: 'INPUT', type: 'text' })).toBe(true);
    expect(isTextEntry({ tagName: 'TEXTAREA' })).toBe(true);
    expect(isTextEntry({ tagName: 'SELECT' })).toBe(true);
    expect(isTextEntry({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(isTextEntry({ tagName: 'BODY' })).toBe(false);
    expect(isTextEntry(null)).toBe(false);
  });
  it('chip da emenda', () => {
    expect([0.4, 4, 12, 75].map(fmtRemoved)).toEqual(['\u22120,4 s', '\u22124,0 s', '\u22120:12', '\u22121:15']);
    expect([0.033, 0.004].map(fmtRemoved)).toEqual(['\u22120,03 s', '\u22120,01 s']);
  });
});

describe('linha do tempo longa', () => {
  it('só os pedaços na janela', () => {
    const clips = Array.from({ length: 3000 }, (_, i) => ({ id: `p${i}`, start: 1.2 * i, duration: 1 }));
    expect(visibleClips(clips, 600, 612).map((c) => c.id)).toEqual(Array.from({ length: 10 }, (_, i) => `p${500 + i}`));
  });
  it('passo da régua acompanha o zoom', () => {
    expect([80, 300, 1].map(tickStep)).toEqual([1, 0.5, 120]);
  });
  it('o zoom mínimo cabe uma hora na janela', () => {
    const h = zoomBounds(3600, 1240);
    expect(h.fit).toBeCloseTo(1200 / 3600, 6);
    expect(h.min).toBeLessThanOrEqual(h.fit);
    expect(zoomBounds(10, 1240)).toMatchObject({ fit: 120, max: 400 });
  });
  it('afastado, as faixas e a régua continuam até o fim da área (sem espaço vazio)', () => {
    // Projeto de 5 s a 124 px/s numa área de 1.278 px: o conteúdo (820 px) não pode parar no meio da área.
    expect(timelineWidth(5, 124, 1278)).toBe(1278);
    // Mais perto, o conteúdo passa da área: 200 px de folga depois do fim, como antes.
    expect(timelineWidth(5, 400, 1278)).toBe(2200);
    // Escondida (área 0), fica a largura do projeto.
    expect(timelineWidth(5, 124, 0)).toBe(820);
    // A régua tem traços até a borda do conteúdo, e nenhum depois dela.
    const end = 1278 / 124;
    const ticks = rulerTicks(1, -2, 14, end);
    expect(ticks[0]).toBe(0);
    expect(ticks.at(-1)).toBe(10);
    expect(rulerTicks(1, 3.5, 6.2, end)).toEqual([4, 5, 6]);
  });
  it('arrastando além do fim, a linha do tempo cresce junto (sobra meia tela depois do arrastado)', () => {
    // Projeto de 60 s a 100 px/s, área de 1.200 px: 6.200 px. Um clipe arrastado até 70 s leva a 7.000 + 600.
    expect(timelineWidth(60, 100, 1200, 70)).toBe(7600);
    // Arrastando dentro do vídeo, nada muda (a barra de rolagem não pula).
    expect(timelineWidth(60, 100, 1200, 59)).toBe(6200);
    expect(timelineWidth(60, 100, 1200, 0)).toBe(6200);
    // Mesmo com a área estreita, sobram pelo menos 200 px depois do arrastado.
    expect(timelineWidth(60, 100, 300, 61)).toBe(6300);
  });
  it('o zoom só se ajusta ao abrir um projeto ou ao ganhar o primeiro clipe', () => {
    expect(shouldFit(null, { loads: 0, empty: true })).toBe(true);
    expect(shouldFit({ loads: 0, empty: false }, { loads: 1, empty: false })).toBe(true);
    expect(shouldFit({ loads: 1, empty: true }, { loads: 1, empty: false })).toBe(true);
    expect(shouldFit({ loads: 1, empty: false }, { loads: 1, empty: false })).toBe(false);
    expect(shouldFit({ loads: 1, empty: false }, { loads: 1, empty: true })).toBe(false);
  });
  it('zoom ancorado na agulha e rolagem que acompanha', () => {
    expect(anchoredScroll(0, 1288, 0.347, 202, 1800)).toBeCloseTo(362975.4, 6);
    expect(anchoredScroll(10000, 1000, 100, 50, 0)).toBe(4750);
    expect(followScroll(0, 1288, 8000, 16)).toBeCloseTo(7871.2, 6);
    expect(followScroll(7871.2, 1288, 8100, 16)).toBe(7871.2);
    expect(followScroll(0, 1000, 990, 0)).toBe(0);
    expect(followScroll(0, 1000, 990, 16)).toBe(890);
  });
});

describe('deleteOps', () => {
  /** Mídia de 60 s; v1 [0,60) dividido em 25 ("right") e em 20 ("mid"); legendas cIn [21,23) e cAfter [30,32). */
  const pieces = (): Project =>
    applyOps(createProject(), [
      { op: 'addMedia', media: { id: 'm1', path: '/v/a.mp4', name: 'a.mp4', duration: 60, width: 64, height: 64, hasAudio: true } },
      { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', start: 0, duration: 60 } },
      { op: 'addClip', clip: { kind: 'caption', id: 'cIn', text: 'dentro', start: 21, duration: 2 } },
      { op: 'addClip', clip: { kind: 'caption', id: 'cAfter', text: 'depois', start: 30, duration: 2 } },
      { op: 'splitClip', clipId: 'v1', at: 25, newId: 'right' },
      { op: 'splitClip', clipId: 'v1', at: 20, newId: 'mid' },
    ]).project;
  /** Vídeos como [id, início, duração, in], em ordem. */
  const vids = (p: Project) =>
    p.clips
      .filter((c) => c.kind === 'video')
      .sort((a, b) => a.start - b.start)
      .map((c) => [c.id, c.start, c.duration, c.kind === 'video' ? c.in : null]);

  it('apagar um pedaço de vídeo fecha o buraco e leva as legendas junto', () => {
    const view = pieces();
    const after = applyOps(view, deleteOps(view, ['mid'])).project;
    expect(vids(after)).toEqual([['v1', 0, 20, 0], ['right', 20, 35, 25]]);
    expect(findClip(after, 'cIn')).toBeUndefined();
    expect(findClip(after, 'cAfter')!.start).toBe(25);
    expect(projectDuration(after)).toBe(55);
    expect(deleteOps(view, ['cAfter'])).toEqual([{ op: 'removeClip', clipId: 'cAfter' }]);
  });
  it('um pedaço sozinho na linha vira um removeRanges com as bordas dele (sem cortar o áudio separado)', () => {
    expect(deleteOps(pieces(), ['mid'])).toEqual([{ op: 'removeRanges', ranges: [[20, 25]], keepVoice: true }]);
  });
  it('vídeo com outro vídeo por cima ou por baixo sai sem fechar buraco', () => {
    // B [5,8) por cima de A [0,20), como imagem dentro de imagem: cortar o tempo levaria A e as legendas junto.
    const p = videos([['A', 0, 20, 0], ['B', 5, 3, 0]]);
    expect(deleteOps(p, ['B'])).toEqual([{ op: 'removeClip', clipId: 'B' }]);
    expect(deleteOps(p, ['A'])).toEqual([{ op: 'removeClip', clipId: 'A' }]);
  });
  it('legenda e pedaço selecionados: a legenda sai primeiro, depois o corte', () => {
    expect(deleteOps(pieces(), ['mid', 'cAfter'])).toEqual([
      { op: 'removeClip', clipId: 'cAfter' },
      { op: 'removeRanges', ranges: [[20, 25]], keepVoice: true },
    ]);
  });
  it('apaga mais de 500 trechos selecionados em uma edição, preservando o clipe fora da seleção', () => {
    const selected = Array.from({ length: 501 }, (_, i): [string, number, number, number] => [`v${i}`, i * 2, 1, 0]);
    const view = videos([...selected, ['kept', 1002, 1, 0]]);
    const ops = deleteOps(view, selected.map(([id]) => id));
    expect(ops).toHaveLength(2);
    const after = applyOps(view, ops).project;
    expect(vids(after)).toEqual([['kept', 501, 1, 0]]);
  });
  it('o corte do pedaço leva a legenda de depois para trás pelo tamanho do pedaço', () => {
    const view = pieces();
    const after = applyOps(view, deleteOps(view, ['mid'])).project;
    const mid = findClip(view, 'mid')!;
    expect(findClip(after, 'cAfter')!.start).toBe(findClip(view, 'cAfter')!.start - mid.duration);
  });
});

describe('atalhos da linha do tempo', () => {
  it('↑ e ↓ andam entre os cortes (começos e fins das faixas à vista), com meio quadro de folga', () => {
    const p = run(base(), [{ op: 'updateTrack', trackId: 'trk_captions', set: { hidden: true } }]);
    const pts = editPoints(p);
    expect(pts).toEqual([0, 3, 6, 9]);
    expect(nextEdit(pts, 0, 30)).toBe(3);
    expect(nextEdit(pts, 3.01, 30)).toBe(6);
    expect(prevEdit(pts, 6, 30)).toBe(3);
    expect(prevEdit(pts, 6.01, 30)).toBe(3);
    expect(prevEdit(pts, 0, 30)).toBeNull();
    expect(nextEdit(pts, 9, 30)).toBeNull();
  });

  it('Q e W: o escolhido na agulha (ou o vídeo de cima) perde o começo ou o fim do vídeo; no começo ou no fim dele, nada', () => {
    const p = base();
    expect(clipAtPlayhead(p, [], 2)?.id).toBe('v1');
    expect(clipAtPlayhead(p, ['t1'], 2)?.id).toBe('t1');
    expect(clipAtPlayhead(p, ['t1'], 4)?.id).toBe('v1');
    expect(clipAtPlayhead(p, ['t1'], 2, true)?.id).toBe('v1');
    // v1 e v2 são o mesmo arquivo, encostados (um vídeo cortado em dois): o vídeo vai de 0 a 9.
    expect(clipRun(p, clip(p, 'v2')).map((c) => c.id)).toEqual(['v1', 'v2']);
    const afterQ = run(p, trimToPlayheadPlan(p, clip(p, 'v1'), 2, 'start')!.ops);
    // O começo saiu em todas as faixas: o vídeo continua de onde estava a agulha e o v2 veio 2 s para trás.
    expect(clip(afterQ, 'v1')).toMatchObject({ duration: 4, in: 2 });
    expect(clip(afterQ, 'v2').start).toBe(4);
    const afterW = run(p, trimToPlayheadPlan(p, clip(p, 'v1'), 2, 'end')!.ops);
    // Depois da agulha, o vídeo inteiro sai (o v2 também), e não só até o corte.
    expect(vidsOf(afterW)).toEqual([['v1', 0, 2]]);
    expect(trimToPlayheadPlan(p, clip(p, 'v1'), 0.01, 'start')).toBeNull();
    expect(trimToPlayheadPlan(p, clip(p, 'v2'), 8.99, 'end')).toBeNull();
    // Num texto, só o texto encurta.
    const afterT = run(p, trimToPlayheadPlan(p, clip(p, 't1'), 1, 'start')!.ops);
    expect([clip(afterT, 't1').start, clip(afterT, 't1').duration, clip(afterT, 'v2').start]).toEqual([1, 2, 6]);
  });

  it('vídeo cortado (Ctrl+B) com a agulha em cima do corte: apaga o pedaço inteiro daquele lado', () => {
    // O caso do Bruno: um vídeo só, cortado em 4,5 s, e a agulha parada no corte.
    const p = run(createProject(), [
      { op: 'addMedia', media: { id: 'm', path: 'C:/v/gta.mp4', name: 'gta.mp4', duration: 7.383, width: 1080, height: 1920, hasAudio: true } },
      { op: 'addClip', clip: { kind: 'video', id: 'v', mediaId: 'm', start: 0, duration: 7.383 } },
      { op: 'splitClip', clipId: 'v', at: 4.5, newId: 'v2' },
    ]);
    const target = clipAtPlayhead(p, [], 4.5)!;
    expect(target.id).toBe('v2');
    const depois = trimToPlayheadPlan(p, target, 4.5, 'end')!;
    expect(depois.span).toEqual([4.5, 7.383]);
    expect(vidsOf(run(p, depois.ops))).toEqual([['v', 0, 4.5]]);
    const antes = trimToPlayheadPlan(p, target, 4.5, 'start')!;
    expect(antes.span).toEqual([0, 4.5]);
    expect(antes.seek).toBe(0);
    const afterQ = run(p, antes.ops);
    expect(vidsOf(afterQ)).toEqual([['v2', 0, 2.883]]);
    expect(clip(afterQ, 'v2')).toMatchObject({ in: 4.5 });
    // A um quadro do corte (60 fps), de um lado ou do outro, conta como no corte.
    for (const t of [4.483, 4.517]) {
      expect(trimToPlayheadPlan(p, clipAtPlayhead(p, [], t)!, t, 'end')!.span).toEqual([4.5, 7.383]);
      expect(trimToPlayheadPlan(p, clipAtPlayhead(p, [], t)!, t, 'start')!.span).toEqual([0, 4.5]);
    }
    // Pelo botão direito, qualquer pedaço do vídeo serve (o clicado pode ser o de antes do corte).
    expect(trimToPlayheadPlan(p, clip(p, 'v'), 4.5, 'end')!.span).toEqual([4.5, 7.383]);
    // No fim do vídeo não há nada depois.
    expect(trimToPlayheadPlan(p, clip(p, 'v2'), 7.383, 'end')).toBeNull();
  });

  it('vários pedaços (cortes, quadro parado, outra velocidade): sai tudo daquele lado; outro vídeo e a música ficam', () => {
    const p0 = run(createProject(), [
      { op: 'addMedia', media: { id: 'm', path: 'C:/v/a.mp4', name: 'a.mp4', duration: 60, width: 64, height: 64, hasAudio: true } },
      { op: 'addMedia', media: { id: 'o', path: 'C:/v/outro.mp4', name: 'outro.mp4', duration: 60, width: 64, height: 64, hasAudio: true } },
      { op: 'addMedia', media: { id: 'mu', path: 'C:/m/musica.mp3', name: 'musica.mp3', duration: 300, width: 0, height: 0, hasAudio: true } },
      { op: 'addClip', clip: { kind: 'video', id: 'a1', mediaId: 'm', start: 0, duration: 2 } },
      { op: 'addClip', clip: { kind: 'video', id: 'a2', mediaId: 'm', start: 2, duration: 2, in: 10, speed: 2 } },
      { op: 'addClip', clip: { kind: 'video', id: 'b', mediaId: 'o', start: 4, duration: 3 } },
      { op: 'addClip', clip: { kind: 'audio', id: 'mus', mediaId: 'mu', start: 0, duration: 8 } },
      // Congelar no meio do pedaço acelerado: a2 [2,3), quadro parado [3,4), o resto [4,5) e o outro vídeo em [5,8).
      { op: 'freezeFrame', clipId: 'a2', at: 3, duration: 1 },
    ]);
    const p = run(p0, [{ op: 'addClip', clip: { kind: 'caption', id: 'cap', text: 'oi', start: 3.5, duration: 1 } }]);
    expect(vidsOf(p).map((v) => v.slice(1))).toEqual([[0, 2], [2, 1], [3, 1], [4, 1], [5, 3]]);
    const fz = p.clips.find((c) => c.kind === 'video' && c.freeze)!;
    const rest = vidsOf(p)[3][0] as string;
    expect(clipRun(p, fz).map((c) => c.id)).toEqual(['a1', 'a2', fz.id, rest]);
    const w = trimToPlayheadPlan(p, clip(p, 'a1'), 1, 'end')!;
    expect(w.span).toEqual([1, 5]);
    const afterW = run(p, w.ops);
    // Do segundo 1 até o fim do vídeo saiu (o pedaço acelerado e o quadro parado também); o outro vídeo encostou.
    expect(vidsOf(afterW)).toEqual([['a1', 0, 1], ['b', 1, 3]]);
    expect(afterW.clips.some((c) => c.id === 'cap')).toBe(false);
    expect(clip(afterW, 'mus')).toMatchObject({ start: 0, duration: 8, in: 0 });
    const q = trimToPlayheadPlan(p, clip(p, rest), 4.5, 'start')!;
    expect(q.span).toEqual([0, 4.5]);
    const afterQ = run(p, q.ops);
    // Do começo até a agulha: sobra o fim do pedaço acelerado (do segundo 13 do arquivo), e o outro vídeo vem atrás.
    expect(vidsOf(afterQ)).toEqual([[rest, 0, 0.5], ['b', 0.5, 3]]);
    expect(clip(afterQ, rest)).toMatchObject({ in: 13 });
    expect(clip(afterQ, 'mus')).toMatchObject({ start: 0, duration: 8, in: 0 });
    // Na emenda com outro vídeo: antes da agulha é o vídeo de trás inteiro; depois, o da frente inteiro.
    expect(trimToPlayheadPlan(p, clipAtPlayhead(p, [], 5)!, 5, 'start')!.span).toEqual([0, 5]);
    expect(trimToPlayheadPlan(p, clipAtPlayhead(p, [], 5)!, 5, 'end')!.span).toEqual([5, 8]);
    expect(trimToPlayheadPlan(p, clip(p, rest), 4.99, 'end')!.span).toEqual([5, 8]);
    // O botão direito num clipe longe da agulha: nada.
    expect(trimToPlayheadPlan(p, clip(p, 'b'), 1, 'end')).toBeNull();
  });

  it('na Música (sem ripple): depois da agulha sai o resto dela; antes, o resto encosta onde ela começava', () => {
    const p = run(createProject(), [
      { op: 'addMedia', media: { id: 'mu', path: 'C:/m/musica.mp3', name: 'musica.mp3', duration: 300, width: 0, height: 0, hasAudio: true } },
      { op: 'addClip', clip: { kind: 'audio', id: 'mus', mediaId: 'mu', start: 0, duration: 200 } },
      { op: 'splitClip', clipId: 'mus', at: 30, newId: 'mus2' },
    ]);
    const afterW = run(p, trimToPlayheadPlan(p, clip(p, 'mus'), 10, 'end')!.ops);
    expect(afterW.clips.map((c) => [c.id, c.start, c.duration])).toEqual([['mus', 0, 10]]);
    const afterQ = run(p, trimToPlayheadPlan(p, clip(p, 'mus2'), 40, 'start')!.ops);
    expect(afterQ.clips.map((c) => [c.id, c.start, c.duration])).toEqual([['mus2', 0, 160]]);
    expect(clip(afterQ, 'mus2')).toMatchObject({ in: 40 });
  });

  it('sem nada escolhido, Q/W e o F pegam o vídeo da linha de cima', () => {
    const p = run(base(), [{ op: 'addClip', clip: { kind: 'video', id: 'v3', mediaId: 'm1', start: 1, duration: 3, row: 1 } }]);
    // v3 está numa linha de cima; v1 vem antes na lista, mas fica embaixo.
    const reordered = { ...p, clips: [...p.clips].sort((a, b) => (a.id === 'v3' ? -1 : b.id === 'v3' ? 1 : 0)) };
    expect(clipAtPlayhead(reordered, [], 2)?.id).toBe('v3');
    expect(clipAtPlayhead(reordered, [], 5)?.id).toBe('v1');
  });

  it('Apagar antes/depois: o pedaço pintado é o que sai, e a música fica inteira e no lugar', () => {
    const p = run(base(), [
      { op: 'addMedia', media: { id: 'mu', path: 'C:/m/musica.mp3', name: 'musica.mp3', duration: 30, width: 0, height: 0, hasAudio: true } },
      { op: 'addClip', clip: { kind: 'audio', id: 'mus', mediaId: 'mu', start: 0, duration: 9 } },
    ]);
    expect(trimToPlayheadSpan(p, clip(p, 'v1'), 2, 'start')).toEqual([0, 2]);
    expect(trimToPlayheadSpan(p, clip(p, 'v1'), 2, 'end')).toEqual([2, 9]);
    expect(trimToPlayheadSpan(p, clip(p, 'v2'), 7.5, 'end')).toEqual([7.5, 9]);
    expect(trimToPlayheadSpan(p, clip(p, 'v2'), 7.5, 'start')).toEqual([0, 7.5]);
    // No começo ou no fim do vídeo, nada a pintar (nem a apagar).
    expect(trimToPlayheadSpan(p, clip(p, 'v1'), 0.01, 'start')).toBeNull();
    expect(trimToPlayheadSpan(p, clip(p, 'v2'), 8.99, 'end')).toBeNull();
    for (const side of ['start', 'end'] as const) {
      const after = run(p, trimToPlayheadPlan(p, clip(p, 'v1'), 2, side)!.ops);
      expect(clip(after, 'mus')).toMatchObject({ start: 0, duration: 9, in: 0 });
    }
  });
});

describe('linhas de clipes sobrepostos na mesma faixa', () => {
  it('sem sobreposição fica tudo numa linha; o que se sobrepõe desce e volta a subir quando há espaço', () => {
    expect(clipRows([{ id: 'a', start: 0, duration: 2 }, { id: 'b', start: 2, duration: 1 }])).toEqual({ rows: new Map([['a', 0], ['b', 0]]), count: 1 });
    const r = clipRows([
      { id: 'cargo', start: 0.5, duration: 4 },
      { id: 'nome', start: 0.5, duration: 4 },
      { id: 'tarde', start: 1, duration: 1 },
      { id: 'depois', start: 4.5, duration: 1 },
    ]);
    expect([...r.rows]).toEqual([['cargo', 0], ['nome', 1], ['tarde', 2], ['depois', 0]]);
    expect(r.count).toBe(3);
    expect(clipRows([]).count).toBe(1);
  });
});

describe('ímã ao arrastar um clipe', () => {
  it('encaixa o começo ou o fim na borda mais perto dentro da tolerância', () => {
    // Clipe [2, 4) indo 0,95 s para a direita: o fim (4,95) encaixa no começo de outro em 5.
    expect(magnetMove(2, 2, 0.95, [0, 5, 9], 0.1)).toEqual({ dt: 1, at: 5 });
    // O começo (2 − 1,97 = 0,03) encaixa no zero.
    expect(magnetMove(2, 2, -1.97, [0, 5], 0.1)).toEqual({ dt: -2, at: 0 });
  });
  it('longe de tudo, fica como está', () => {
    expect(magnetMove(2, 2, 0.5, [0, 5], 0.1)).toEqual({ dt: 0.5, at: null });
  });
  it('as bordas são a agulha e as dos clipes da mesma faixa (ímã forte), o zero e as das outras faixas (leve)', () => {
    const clips = [
      { id: 'a', trackId: 'v', start: 1, duration: 2 },
      { id: 'b', trackId: 'v', start: 4, duration: 1 },
      { id: 'c', trackId: 'm', start: 6, duration: 3 },
    ];
    const e = magnetEdges({ clips }, new Set(['a']), 7);
    expect([...e.near].sort((x, y) => x - y)).toEqual([4, 5, 7]);
    expect([...e.far].sort((x, y) => x - y)).toEqual([0, 6, 9]);
  });
});

describe('buracos na faixa Vídeo', () => {
  const p = (clips: { start: number; duration: number }[]) => ({
    tracks: [{ id: 'v', kind: 'video' }],
    settings: { fps: 30 },
    clips: clips.map((c) => ({ ...c, kind: 'video', trackId: 'v' })),
  });
  it('acha o vão entre dois vídeos e ignora a sobra de arredondamento', () => {
    expect(videoGaps(p([{ start: 0, duration: 2 }, { start: 2.5, duration: 1 }, { start: 3.51, duration: 1 }]))).toEqual([[2, 2.5]]);
  });
  it('vídeos encostados ou sobrepostos não têm buraco', () => {
    expect(videoGaps(p([{ start: 0, duration: 3 }, { start: 1, duration: 1 }, { start: 3, duration: 1 }]))).toEqual([]);
  });
});

describe('folga do clique na linha do tempo', () => {
  it('apertar e soltar com a mão tremendo um pouco ainda é clique (leva a agulha, não apara nem move)', () => {
    for (const dx of [0, 1, -2, 3, -3.9]) expect(pastClickSlop(false, dx)).toBe(false);
  });
  it('passando da folga, vira arraste para qualquer lado', () => {
    expect(pastClickSlop(false, CLICK_SLOP_PX)).toBe(true);
    expect(pastClickSlop(false, -CLICK_SLOP_PX - 1)).toBe(true);
  });
  it('depois de virar arraste, voltar para perto do começo continua arraste (dá para aparar um quadro só)', () => {
    expect(pastClickSlop(true, 1)).toBe(true);
    expect(pastClickSlop(true, 0)).toBe(true);
  });
});

describe('mover vários clipes juntos', () => {
  const clips = [
    { id: 'a', start: 1, duration: 2 },
    { id: 'b', start: 4, duration: 1 },
    { id: 'c', start: 8, duration: 2 },
  ];
  const all = new Set(['a', 'b', 'c']);
  it('o grupo inteiro anda o mesmo tanto', () => {
    expect(groupMagnet({ clips }, all, 2.5, 0, 0.1, false).dt).toBe(2.5);
    expect(groupMoveOps({ clips }, all, 2.5)).toEqual([
      { op: 'updateClip', clipId: 'a', set: { start: 3.5 } },
      { op: 'updateClip', clipId: 'b', set: { start: 6.5 } },
      { op: 'updateClip', clipId: 'c', set: { start: 10.5 } },
    ]);
  });
  it('para no 0 s sem mudar a distância entre os clipes', () => {
    const dt = groupMagnet({ clips }, all, -5, 0, 0.1, true).dt;
    expect(dt).toBe(-1);
    expect(groupMoveOps({ clips }, all, dt).map((o) => (o as { set: { start: number } }).set.start)).toEqual([0, 3, 7]);
  });
  it('o ímã encaixa as pontas do grupo, não os clipes de dentro', () => {
    // Só a e b andam; o fim de b (5) chega perto do começo de c (8) com +2,95 e encaixa em +3.
    expect(groupMagnet({ clips }, new Set(['a', 'b']), 2.95, 0, 0.1, false).dt).toBe(3);
    // O começo de b encostaria no fim de a (3), mas a anda junto: não encaixa ali.
    expect(groupMagnet({ clips }, new Set(['a', 'b']), -1.05, 20, 0.01, false).dt).toBe(-1);
  });
  it('com Alt (sem ímã) o grupo anda livre', () => {
    expect(groupMagnet({ clips }, new Set(['a', 'b']), 2.95, 0, 0.1, true).dt).toBe(2.95);
  });
});

describe('clipe trava na agulha e na ponta de outro ao arrastar', () => {
  const clips = [
    { id: 'a', trackId: 'v', start: 1, duration: 2 },
    { id: 'b', trackId: 'v', start: 8, duration: 2 },
    { id: 't', trackId: 'txt', start: 12, duration: 1 },
  ];
  const a = new Set(['a']);
  it('a agulha puxa de mais longe que as pontas de outras faixas: o começo ou o fim trava nela', () => {
    // Agulha em 5. O começo de a (1 + 3,8 = 4,8) está a 0,2 s: fora do ímã leve (0,1), dentro do forte (0,3).
    expect(groupMagnet({ clips }, a, 3.8, 5, 0.1, false, 0.3)).toEqual({ dt: 4, at: 5, needle: true });
    // O fim de a (3 + 1,75 = 4,75) a 0,25 s antes da agulha também trava.
    expect(groupMagnet({ clips }, a, 1.75, 5, 0.1, false, 0.3)).toEqual({ dt: 2, at: 5, needle: true });
  });
  it('dos dois lados da agulha ele fica parado nela, até passar do ímã (a travadinha)', () => {
    for (const dt of [3.75, 3.9, 4, 4.1, 4.25]) expect(groupMagnet({ clips }, a, dt, 5, 0.1, false, 0.3).dt).toBe(4);
    expect(groupMagnet({ clips }, a, 4.35, 5, 0.1, false, 0.3)).toEqual({ dt: 4.35, at: null, needle: false });
  });
  it('encostando em outro clipe da mesma faixa, trava na ponta dele com o ímã forte; empurrando mais, passa', () => {
    // O fim de a chega a 7,75 (0,25 s antes do começo de b): trava em 8.
    expect(groupMagnet({ clips }, a, 4.75, 0, 0.1, false, 0.3)).toEqual({ dt: 5, at: 8, needle: false });
    // Empurrando para dentro de b até 0,25 s, continua encostado; passando do ímã, entra (e o mover leva para cima).
    expect(groupMagnet({ clips }, a, 5.25, 0, 0.1, false, 0.3).dt).toBe(5);
    expect(groupMagnet({ clips }, a, 5.4, 0, 0.1, false, 0.3).at).toBeNull();
  });
  it('a ponta de um clipe de outra faixa só puxa com o ímã leve', () => {
    // O começo de a a 0,2 s do começo do título (12): longe para o ímã leve.
    expect(groupMagnet({ clips }, a, 10.8, 0, 0.1, false, 0.3).at).toBeNull();
    expect(groupMagnet({ clips }, a, 10.95, 0, 0.1, false, 0.3)).toEqual({ dt: 11, at: 12, needle: false });
  });
  it('a ponta mais perto ganha da agulha; empatado, a agulha', () => {
    // Fim de a indo a 7,95: a ponta de b (8) está a 0,05 s; a agulha (7,7) a 0,25 s.
    expect(groupMagnet({ clips }, a, 4.95, 7.7, 0.1, false, 0.3)).toEqual({ dt: 5, at: 8, needle: false });
    // Agulha em cima da ponta de b: a agulha acende.
    expect(groupMagnet({ clips }, a, 4.95, 8, 0.1, false, 0.3)).toEqual({ dt: 5, at: 8, needle: true });
  });
  it('com Alt anda livre e não para no 0 s nem passa dele', () => {
    expect(groupMagnet({ clips }, a, 3.8, 5, 0.1, true, 0.3)).toEqual({ dt: 3.8, at: null, needle: false });
    expect(groupMagnet({ clips }, a, -3, 5, 0.1, true, 0.3)).toEqual({ dt: -1, at: null, needle: false });
  });
});

describe('esticar ou encolher um clipe pela ponta: trava na agulha e na ponta de outro', () => {
  // Vídeo de 20 s. Linha de baixo: v1 [0, 4) e v2 [6, 9) (do 6 s do arquivo). Por cima (linha 1): ov [1, 5).
  // Título t1 [2, 3), legenda c1 [6,5, 7,5) e música [0, 12).
  const p = applyOps(createProject(), [
    { op: 'addMedia', media: { id: 'm1', path: '/v/a.mp4', name: 'a.mp4', duration: 20, width: 64, height: 64, hasAudio: true } },
    { op: 'addMedia', media: { id: 'mu', path: '/m/mu.mp3', name: 'mu.mp3', duration: 30, width: 0, height: 0, hasAudio: true } },
    { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', start: 0, duration: 4 } },
    { op: 'addClip', clip: { kind: 'video', id: 'v2', mediaId: 'm1', start: 6, in: 6, duration: 3 } },
    { op: 'addClip', clip: { kind: 'video', id: 'ov', mediaId: 'm1', start: 1, duration: 4, row: 1 } },
    { op: 'addClip', clip: { kind: 'title', id: 't1', text: 'A', start: 2, duration: 1 } },
    { op: 'addClip', clip: { kind: 'caption', id: 'c1', text: 'oi', start: 6.5, duration: 1 } },
    { op: 'addClip', clip: { kind: 'audio', id: 'mus', mediaId: 'mu', start: 0, duration: 12 } },
  ]).project;
  const tm = (id: string, edge: 'start' | 'end', dt: number, playhead = 15, free = false) => trimMagnet(p, id, edge, dt, playhead, 0.1, free, 0.3);

  it('o fim esticado trava na agulha (ela acende) dos dois lados dela; passando do ímã, solta', () => {
    // Agulha em 2,5 (encolhendo o fim de 4 s): ela puxa a 0,3 s; o título (2 e 3) só a 0,1 s.
    for (const dt of [-1.75, -1.6, -1.5, -1.4, -1.25]) expect(tm('v1', 'end', dt, 2.5)).toEqual({ dt: -1.5, at: 2.5, needle: true });
    expect(tm('v1', 'end', -1.85, 2.5)).toEqual({ dt: -1.85, at: null, needle: false });
    // Esticando até perto dela (4,5 s), o mesmo.
    expect(tm('v1', 'end', 0.3, 4.5)).toEqual({ dt: 0.5, at: 4.5, needle: true });
  });
  it('o fim trava na ponta de outro vídeo que fica parado (o de cima) com o ímã forte', () => {
    expect(tm('v1', 'end', 0.8)).toEqual({ dt: 1, at: 5, needle: false });
  });
  it('na linha de baixo, o que vem depois anda junto ao esticar: as pontas dele não puxam; a música, que fica, puxa', () => {
    // O começo de v2 (6) e o da legenda (6,5) andam junto com o fim de v1: nada trava.
    expect(tm('v1', 'end', 1.95)).toEqual({ dt: 1.95, at: null, needle: false });
    expect(tm('v1', 'end', 2.45).at).toBeNull();
    // A música fica (12 s): esticando v2 até perto do fim dela, trava ali (ímã leve, outra faixa).
    expect(tm('v2', 'end', 2.95)).toEqual({ dt: 3, at: 12, needle: false });
  });
  it('encolhendo pelo fim, trava na ponta de um clipe de outra faixa só com o ímã leve', () => {
    expect(tm('v1', 'end', -0.8).at).toBeNull(); // 3,2: a 0,2 s do fim do título
    expect(tm('v1', 'end', -0.95)).toEqual({ dt: -1, at: 3, needle: false });
  });
  it('pela alça esquerda de um vídeo da linha de baixo: trava na agulha (cortar o começo até ela)', () => {
    expect(tm('v1', 'start', 2.8, 3)).toEqual({ dt: 3, at: 3, needle: true });
    // O fim do título (3) anda junto (o começo cortado puxa tudo para trás): não puxa.
    expect(tm('v1', 'start', 2.95).at).toBeNull();
  });
  it('fora da linha de baixo nada anda junto: a ponta do vídeo de cima trava nas pontas dos de baixo', () => {
    expect(tm('ov', 'end', -0.9)).toEqual({ dt: -1, at: 4, needle: false });
    expect(tm('ov', 'end', 0.8)).toEqual({ dt: 1, at: 6, needle: false });
    // Um título: o começo dele anda com a alça esquerda e trava no começo do vídeo de cima (1 s, outra faixa, leve).
    expect(tm('t1', 'start', -0.95)).toEqual({ dt: -1, at: 1, needle: false });
  });
  it('a borda onde a ponta já estava não prende o começo do arrasto (nem a agulha em cima dela)', () => {
    // O fim do título (3) e a agulha nele: a ponta anda livre logo de cara.
    expect(tm('t1', 'end', 0.05, 3)).toEqual({ dt: 0.05, at: null, needle: false });
  });
  it('não trava onde a ponta não chega (o arquivo acaba antes) e com Alt fica solta', () => {
    // ov começa no 0 s do arquivo: a alça esquerda não volta. O começo de v1 (0) pediria 1 s antes do arquivo.
    expect(trimMagnet(p, 'ov', 'start', -0.95, 15, 0.1, false, 2).at).toBeNull();
    expect(tm('v1', 'end', 0.4, 4.5, true)).toEqual({ dt: 0.4, at: null, needle: false });
  });
});

describe('agulha arrastada: travadinha forte nas pontas dos vídeos', () => {
  // v1 [0,6), t1 [0,6), c1 [3,4): forte no 0 e no 6 (vídeo e fim); a legenda (3 e 4) com o ímã leve.
  const { p } = ctrlB();
  const pts = editPoints(p);
  const strong = strongEditPoints(p);
  it('as pontas fortes são o zero, as pontas dos vídeos e o fim', () => {
    expect([...new Set(strong)].sort((a, b) => a - b)).toEqual([0, 6]);
  });
  it('perto de uma ponta de vídeo trava de mais longe; na da legenda, só de perto', () => {
    // 5,86: a 0,14 s do fim (fora do leve de 0,1, dentro do forte de 0,15).
    expect(snapNeedle(pts, 5.86, 0.1, 30).stuck).toBeNull();
    expect(snapNeedle(pts, 5.86, 0.1, 30, false, strong, 0.15).stuck).toBe('end');
    expect(snapNeedle(pts, 3.12, 0.1, 30, false, strong, 0.15).stuck).toBeNull();
    expect(snapNeedle(pts, 3.08, 0.1, 30, false, strong, 0.15)).toEqual({ t: 3, stuck: 'edge' });
  });
});

describe('dois cliques no espaço vazio de uma faixa', () => {
  const at = (p: Project, id: string) => findClip(p, id)?.start;
  const lane = (p: Project, kind: string) => p.clips.filter((c) => c.trackId === p.tracks.find((t) => t.kind === kind)?.id);
  /** Fecha o vão de `kind` em `t` e devolve o projeto depois. */
  const close = (p: Project, kind: string, t: number, row?: number) => {
    const r = closeGapOps(p, lane(p, kind), t, row);
    if (!r || 'error' in r) throw new Error(`não fechou: ${JSON.stringify(r)}`);
    return applyOps(p, r.ops).project;
  };
  /** v1 [0, 4) e v2 [6, 9) na linha de baixo, legenda c1 [6,5; 7,5), título t1 [3; 5), música [0, 12). */
  const story = (extra: Op[] = []) =>
    applyOps(createProject(), [
      { op: 'addMedia', media: { id: 'm1', path: '/v/a.mp4', name: 'a.mp4', duration: 20, width: 64, height: 64, hasAudio: true } },
      { op: 'addMedia', media: { id: 'mu', path: '/m/mu.mp3', name: 'mu.mp3', duration: 30, width: 0, height: 0, hasAudio: true } },
      { op: 'addClip', clip: { kind: 'video', id: 'v1', mediaId: 'm1', start: 0, duration: 4 } },
      { op: 'addClip', clip: { kind: 'video', id: 'v2', mediaId: 'm1', start: 6, in: 6, duration: 3 } },
      { op: 'addClip', clip: { kind: 'caption', id: 'c1', text: 'oi', start: 6.5, duration: 1 } },
      { op: 'addClip', clip: { kind: 'audio', id: 'mus', mediaId: 'mu', start: 0, duration: 12 } },
      ...extra,
    ]).project;

  it('o vão é do fim do clipe de antes ao começo do de depois; em cima de um clipe, no começo ou no fim, não há', () => {
    const clips = [{ start: 0, duration: 2 }, { start: 1, duration: 3 }, { start: 6, duration: 1 }, { start: 9, duration: 1 }];
    expect(laneGapAt(clips, 5, 30)).toEqual([4, 6]);
    expect(laneGapAt(clips, 4, 30)).toEqual([4, 6]);
    expect(laneGapAt(clips, 8, 30)).toEqual([7, 9]);
    expect(laneGapAt(clips, 3, 30)).toBeNull(); // em cima de um clipe
    expect(laneGapAt(clips, 11, 30)).toBeNull(); // depois do último
    expect(laneGapAt([{ start: 2, duration: 1 }], 1, 30)).toBeNull(); // antes do primeiro
    expect(laneGapAt([{ start: 0, duration: 1 }, { start: 1.01, duration: 1 }], 1.005, 30)).toBeNull(); // menos de meio quadro
  });

  it('na linha de baixo do Vídeo, fecha como o buraco vermelho: o resto vem junto, a música fica', () => {
    const p = story();
    const r = closeGapOps(p, lane(p, 'video'), 5, 0);
    expect(r).toMatchObject({ ops: [{ op: 'removeRanges', ranges: [[4, 6]], keepVoice: true }], gap: [4, 6] });
    const q = close(p, 'video', 5, 0);
    expect([at(q, 'v2'), at(q, 'c1'), at(q, 'mus')]).toEqual([4, 4.5, 0]);
  });

  it('com um vídeo de cima passando pelo vão, nada é cortado: o de depois vem e o de cima fica', () => {
    const p = story([{ op: 'addClip', clip: { kind: 'video', id: 'o1', mediaId: 'm1', start: 4.5, duration: 1, row: 1 } }]);
    const q = close(p, 'video', 5, 0);
    expect([at(q, 'v2'), at(q, 'c1'), at(q, 'o1'), at(q, 'mus')]).toEqual([4, 4.5, 4.5, 0]);
    expect(findClip(q, 'o1')?.duration).toBe(1);
  });

  it('não fecha se um vídeo de cima cairia em cima de outro na mesma linha', () => {
    const p = story([
      { op: 'addClip', clip: { kind: 'video', id: 'o1', mediaId: 'm1', start: 5, duration: 2, row: 1 } },
      { op: 'addClip', clip: { kind: 'video', id: 'o2', mediaId: 'm1', start: 8, duration: 1, row: 1 } },
    ]);
    expect(closeGapOps(p, lane(p, 'video'), 4.5, 0)).toMatchObject({ error: expect.stringMatching(/em cima de outro/) });
  });

  it('numa linha de cima do Vídeo, só os vídeos daquela linha andam', () => {
    const p = story([
      { op: 'addClip', clip: { kind: 'video', id: 'o1', mediaId: 'm1', start: 1, duration: 1, row: 1 } },
      { op: 'addClip', clip: { kind: 'video', id: 'o2', mediaId: 'm1', start: 3, duration: 2, row: 1 } },
    ]);
    const q = close(p, 'video', 2.5, 1);
    expect([at(q, 'o2'), at(q, 'v2'), at(q, 'c1')]).toEqual([2, 6, 6.5]);
    expect(closeGapOps(p, lane(p, 'video'), 0.5, 1)).toBeNull(); // antes do primeiro da linha
  });

  it('na faixa Áudio, só os pedaços do áudio separado andam; o vídeo fica', () => {
    const p = run(videos([['v1', 0, 10, 0]]), [
      { op: 'detachAudio', clipId: 'v1', newId: 'a1' },
      { op: 'splitClip', clipId: 'a1', at: 3, newId: 'a2' },
      { op: 'splitClip', clipId: 'a2', at: 6, newId: 'a3' },
      { op: 'removeClip', clipId: 'a2' },
    ]);
    const q = close(p, 'voice', 4, undefined);
    expect([at(q, 'a1'), at(q, 'a3'), at(q, 'v1')]).toEqual([0, 3, 0]);
    expect(findClip(q, 'v1')?.duration).toBe(10);
  });

  it('nos textos, o de depois gruda e os seguintes andam o mesmo tanto (os outros vãos ficam)', () => {
    const p = applyOps(createProject(), [
      { op: 'addClip', clip: { kind: 'title', id: 't1', text: 'A', start: 0, duration: 2 } },
      { op: 'addClip', clip: { kind: 'title', id: 't2', text: 'B', start: 5, duration: 1 } },
      { op: 'addClip', clip: { kind: 'title', id: 't3', text: 'C', start: 8, duration: 1 } },
    ]).project;
    const q = close(p, 'text', 3);
    expect([at(q, 't1'), at(q, 't2'), at(q, 't3')]).toEqual([0, 2, 5]);
  });

  it('na faixa Música, a música de depois gruda na de antes', () => {
    const p = story([{ op: 'addClip', clip: { kind: 'audio', id: 'mus2', mediaId: 'mu', start: 15, duration: 5 } }]);
    const q = close(p, 'audio', 13);
    expect([at(q, 'mus'), at(q, 'mus2'), at(q, 'v2')]).toEqual([0, 12, 6]);
  });
});

describe('ímã da agulha arrastada', () => {
  // v1 [0,6), t1 [0,6), c1 [3,4): pontas em 0, 3, 4 e 6 (o fim).
  const pts = editPoints(ctrlB().p);
  const reach = 8 / 80; // 8 px com 80 px por segundo

  it('chegando perto da ponta de um clipe, gruda nela (antes ou depois dela)', () => {
    expect(snapNeedle(pts, 2.95, reach, 30)).toEqual({ t: 3, stuck: 'edge' });
    expect(snapNeedle(pts, 4.08, reach, 30)).toEqual({ t: 4, stuck: 'edge' });
  });
  it('no fim do projeto, gruda no último quadro (o fim exato já é preto)', () => {
    for (const t of [5.95, 6.05]) {
      const r = snapNeedle(pts, t, reach, 30);
      expect(r.stuck).toBe('end');
      expect(r.t).toBeCloseTo(6 - 1 / 30, 9);
    }
  });
  it('longe das pontas ou com Alt, fica no quadro mais perto do ponteiro', () => {
    const far = snapNeedle(pts, 2.51, reach, 30);
    expect(far.stuck).toBeNull();
    expect(far.t).toBeCloseTo(2.5, 9);
    const alt = snapNeedle(pts, 2.94, reach, 30, true);
    expect(alt.stuck).toBeNull();
    expect(alt.t).toBeCloseTo(2.9333333, 6);
    expect(snapNeedle(pts, -1, reach, 30).t).toBe(0);
  });
  it('entre duas pontas perto, gruda na mais perto', () => {
    expect(snapNeedle([0, 1, 1.1, 5], 1.06, 0.1, 30).t).toBe(1.1);
    expect(snapNeedle([0, 1, 1.1, 5], 1.04, 0.1, 30).t).toBe(1);
  });
});
