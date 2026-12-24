// Lógica pura da linha do tempo: marcas I e O, o que o Ctrl+B divide e o que o
// Delete apaga, o texto dos chips de emenda, o que está na janela, o passo da
// régua, os limites e a âncora do zoom e as teclas. Sem DOM e sem o store, para
// os testes.

import { groupMembers, isGroup, withMembers } from '../core/attach';
import { beatsOnTimeline, wordsOnTimeline } from '../core/beats';
import { type Clip, type Project, type VideoClip, isMusicClip, isVoiceAudio, videoRow } from '../core/model';
import { type Op, type TrimEdge, trimLimits } from '../core/operations';
import { MAX_RANGES, normalizeRanges, type TimeRange, tagShiftOps } from '../core/ripple';
import { EPS, MIN_DURATION, SAME_T, round } from '../core/time';

/** Marcas I e O da régua (s): o trecho que "Apagar trecho" tira. */
export interface Marks {
  in: number | null;
  out: number | null;
}

/** Marca a entrada; uma saída que ficou antes dela sai (sem duas linhas soltas que não marcam nada). */
export const withIn = (m: Marks, t: number): Marks => {
  const v = round(t);
  return { in: v, out: m.out !== null && m.out < v ? null : m.out };
};

/** Marca a saída; uma entrada que ficou depois dela sai. */
export const withOut = (m: Marks, t: number): Marks => {
  const v = round(t);
  return { out: v, in: m.in !== null && m.in > v ? null : m.in };
};

/** O trecho marcado: só com as duas marcas e a saída pelo menos 1 ms depois da entrada (invertidas ou de tamanho zero, nada). */
export function markedRange(m: Marks): [number, number] | null {
  if (m.in === null || m.out === null || m.out - m.in < 0.001 - EPS) return null;
  return [m.in, m.out];
}

/**
 * O trecho que o Repetir toca: o marcado (cortado no último quadro do vídeo) ou, sem marcas, o vídeo inteiro. Nada
 * quando não sobra pelo menos 2 quadros para tocar.
 */
export function loopRange(m: Marks, last: number, fps: number): [number, number] | null {
  const r = markedRange(m);
  const a = r ? Math.min(r[0], last) : 0;
  const b = r ? Math.min(r[1], last) : last;
  return b - a >= 2 / fps - EPS ? [a, b] : null;
}

/** O data-lane da faixa Áudio (o som separado dos vídeos) na linha do tempo. */
export const VOICE_LANE = 'voice';

/**
 * O que o Ctrl+B corta no instante `t`: os clipes selecionados em faixa destravada que contêm `t`
 * com pelo menos MIN_DURATION de cada lado (a folga da validação do splitClip); se nenhum, com o mouse na faixa
 * Áudio (`lane`), só o áudio separado debaixo dele; senão, a linha do tempo inteira ali: todos os clipes de faixa
 * destravada nas mesmas condições (vídeo, legenda, título, música...), menos o áudio separado: ele e o vídeo se cortam
 * separados. Cortar não tira nem empurra nada: a música continua tocando igual, só em dois pedaços.
 */
export function splitTargets(view: Project, selection: string[], t: number, lane: string | null = null): string[] {
  const at = round(t);
  const unlocked = new Set(view.tracks.filter((tr) => !tr.locked).map((tr) => tr.id));
  // Um grupo não se divide: as camadas dele, sim.
  const fits = (c: Clip) => !isGroup(c) && unlocked.has(c.trackId) && at >= c.start + MIN_DURATION - EPS && at <= c.start + c.duration - MIN_DURATION + EPS;
  const selected = new Set(withMembers(view, selection));
  const chosen = view.clips.filter((c) => selected.has(c.id) && fits(c));
  if (chosen.length) return chosen.map((c) => c.id);
  const onVoice = lane === VOICE_LANE;
  return view.clips.filter((c) => fits(c) && isVoiceAudio(view, c) === onVoice).map((c) => c.id);
}

/** Quando o Ctrl+B não acha o que dividir: o nome da faixa travada que tem o clipe sob a agulha, se houver. */
export function lockedSplitTrack(view: Project, selection: string[], t: number, lane: string | null = null): string | null {
  const open: Project = { ...view, tracks: view.tracks.map((tr) => ({ ...tr, locked: false })) };
  for (const id of splitTargets(open, selection, t, lane)) {
    const tr = view.tracks.find((x) => x.id === view.clips.find((c) => c.id === id)?.trackId);
    if (tr?.locked) return tr.name;
  }
  return null;
}

/**
 * O que o Delete faz com os clipes selecionados. Legendas e títulos saem com removeClip, primeiro. Um vídeo sai
 * com o trecho dele, e o buraco fecha levando as legendas junto (o áudio separado, como a música, fica inteiro e no
 * lugar); mas um vídeo que outro vídeo não selecionado cobre, por cima ou por baixo, sai com removeClip: o corte
 * valeria para o outro também.
 */
export function deleteOps(view: Project, selection: string[]): Op[] {
  // Apagar um grupo já apaga as camadas dele.
  const inside = new Set(view.clips.filter((c) => selection.includes(c.id) && isGroup(c)).flatMap((g) => groupMembers(view, g.id).map((m) => m.id)));
  const selected = new Set(selection.filter((id) => !inside.has(id)));
  const sel = view.clips.filter((c) => selected.has(c.id));
  const otherVideos = view.clips.filter((c) => c.kind === 'video' && !selected.has(c.id));
  const ops: Op[] = sel.filter((c) => c.kind !== 'video').map((c): Op => ({ op: 'removeClip', clipId: c.id }));
  const ranges: TimeRange[] = [];
  for (const c of sel) {
    if (c.kind !== 'video') continue;
    const end = round(c.start + c.duration);
    const covered = otherVideos.some((o) => o.start < end - EPS && round(o.start + o.duration) > c.start + EPS);
    // Um vídeo numa linha de cima (por cima de outro) sai sozinho: o que vem depois não anda.
    if (covered || c.row) ops.push({ op: 'removeClip', clipId: c.id });
    else ranges.push([c.start, end]);
  }
  if (ranges.length <= MAX_RANGES) {
    if (ranges.length) ops.push({ op: 'removeRanges', ranges, keepVoice: true });
    return ops;
  }

  // Aplica do fim ao começo na mesma edição: os trechos seguintes ainda usam os tempos do projeto original.
  const combined = normalizeRanges(view, ranges);
  for (let end = combined.length; end > 0; end -= MAX_RANGES) {
    ops.push({ op: 'removeRanges', ranges: combined.slice(Math.max(0, end - MAX_RANGES), end), keepVoice: true });
  }
  return ops;
}

/**
 * Chip de uma emenda do rascunho: quanto o corte tirou. Abaixo de 0,05 s com duas casas e no mínimo 0,01
 * ("−0,03 s"); abaixo de 10 s com uma casa ("−0,4 s"); daí para cima, "−m:ss". Nenhum corte aparece como zero,
 * para os cortes curtos (de respiração, de um quadro) não sumirem. O que arredonda para 10,0 s sai como "−0:10".
 */
export function fmtRemoved(sec: number): string {
  if (sec < 0.05) return `\u22120,${String(Math.max(1, Math.round(sec * 100))).padStart(2, '0')} s`;
  const tenths = Math.round(sec * 10);
  if (tenths < 100) return `\u2212${Math.floor(tenths / 10)},${tenths % 10} s`;
  const whole = Math.round(sec);
  return `\u2212${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/**
 * Clipes que se sobrepõem na mesma faixa descem para uma linha de baixo: o nome e o cargo de um título pronto
 * ficam um embaixo do outro, os dois à vista e clicáveis. Sem sobreposição, tudo fica numa linha só.
 */
export function clipRows<T extends { id: string; start: number; duration: number }>(clips: T[]): { rows: Map<string, number>; count: number } {
  const ends: number[] = [];
  const rows = new Map<string, number>();
  for (const c of [...clips].sort((a, b) => a.start - b.start)) {
    let r = ends.findIndex((e) => e <= c.start + 1e-6);
    if (r < 0) r = ends.length;
    ends[r] = c.start + c.duration;
    rows.set(c.id, r);
  }
  return { rows, count: Math.max(1, ends.length) };
}

/** Só o que aparece na janela [t0, t1] (s): um vídeo longo tem milhares de pedaços, e a linha do tempo desenha só estes. */
export function visibleClips<T extends { start: number; duration: number }>(clips: T[], t0: number, t1: number): T[] {
  return clips.filter((c) => c.start < t1 && c.start + c.duration > t0);
}

/** Passos da régua (s), do mais curto ao mais longo. */
const TICK_STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];

/** Passo da régua: o menor com pelo menos 70 px entre dois traços, para os rótulos não se encostarem. */
export function tickStep(pps: number): number {
  return TICK_STEPS.find((s) => s * pps >= 70) ?? TICK_STEPS[TICK_STEPS.length - 1];
}

/**
 * Largura do conteúdo da linha do tempo (px): o projeto e 200 px de folga, mas nunca menos que a área visível.
 * Afastado além do caber tudo (ou com a janela mais larga), as faixas e a régua continuam até a borda, sem um
 * pedaço escuro e vazio depois delas.
 */
export function timelineWidth(total: number, pps: number, viewportPx: number, reach = 0): number {
  const base = Math.max(total * pps + 200, viewportPx);
  // Arrastando além do fim do vídeo (`reach`: até onde o arrastado chega, em s), a linha do tempo cresce junto e sobra
  // meia tela depois dele: segurando na borda da direita, ela continua rolando sozinha.
  return reach > total ? Math.max(base, Math.round(reach * pps + Math.max(200, viewportPx / 2))) : base;
}

/** Traços da régua (s) a cada `step`, dentro da janela desenhada [t0, t1] e só até `end` (a borda do conteúdo). */
export function rulerTicks(step: number, t0: number, t1: number, end: number): number[] {
  const out: number[] = [];
  const last = Math.min(t1, end);
  for (let k = Math.max(0, Math.ceil(t0 / step)); k * step <= last; k++) out.push(k * step);
  return out;
}

/**
 * Limites do zoom (px por segundo) para um projeto de `total` s numa área de `viewportPx` px. `fit` cabe o
 * projeto inteiro na área (entre `min` e 300). `min` deixa afastar até caber o projeto (uma hora em 1.240 px dá
 * 0,33 px/s), entre 0,05 e 20. `max` é 400.
 */
export function zoomBounds(total: number, viewportPx: number): { min: number; fit: number; max: number } {
  const raw = (viewportPx - 40) / Math.max(total, 5);
  const min = Math.min(20, Math.max(0.05, raw));
  return { min, fit: Math.min(300, Math.max(min, raw)), max: 400 };
}

/** O que decide o zoom de caber o projeto: quantos projetos já abriram e se a linha do tempo está vazia. */
export interface FitKey {
  loads: number;
  empty: boolean;
}

/** O zoom só se ajusta ao projeto inteiro ao abrir um projeto ou quando a linha do tempo ganha o primeiro clipe: cortes, desfazer e rascunhos não tiram a pessoa de onde está. */
export function shouldFit(prev: FitKey | null, next: FitKey): boolean {
  return !prev || prev.loads !== next.loads || (prev.empty && !next.empty);
}

/**
 * Rolagem (px) depois de mudar o zoom de `oldPps` para `newPps`: a agulha fica no mesmo ponto da tela; se ela
 * estava fora da área, o meio da área fica parado.
 */
export function anchoredScroll(scrollLeft: number, viewportPx: number, oldPps: number, newPps: number, playhead: number): number {
  const x = playhead * oldPps - scrollLeft;
  const onScreen = x >= 0 && x <= viewportPx;
  const ax = onScreen ? x : viewportPx / 2;
  const t = onScreen ? playhead : (scrollLeft + ax) / oldPps;
  return Math.max(0, t * newPps - ax);
}

/**
 * Rolagem (px) que mantém a agulha (em `x` px) à vista: parada enquanto ela está na área (a `margin` px da borda
 * direita, ao tocar); se saiu, a agulha passa a ficar a 10% da área.
 */
export function followScroll(scrollLeft: number, viewportPx: number, x: number, margin = 0): number {
  if (x >= scrollLeft && x <= scrollLeft + viewportPx - margin) return scrollLeft;
  return Math.max(0, x - viewportPx * 0.1);
}

/** Campo onde se digita: lá as teclas são do texto. Um controle deslizante em foco (zoom, volume) não conta. */
export function isTextEntry(el: { tagName: string; type?: string; isContentEditable?: boolean } | null): boolean {
  if (!el) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  return el.tagName === 'INPUT' && el.type !== 'range';
}

/** Pontos de corte para ↑ e ↓: o zero e o começo e o fim de cada clipe das faixas à vista, em ordem, sem repetir. */
export function editPoints(view: Project): number[] {
  const hidden = new Set(view.tracks.filter((t) => t.hidden).map((t) => t.id));
  const pts = [0];
  for (const c of view.clips) if (!hidden.has(c.trackId)) pts.push(round(c.start), round(c.start + c.duration));
  pts.sort((a, b) => a - b);
  return pts.filter((t, i) => i === 0 || t - pts[i - 1] > EPS);
}

/** ↑: o ponto de corte antes da agulha (meio quadro de folga, para não ficar parado onde já está); sem nenhum, null. */
export function prevEdit(points: number[], t: number, fps: number): number | null {
  const tol = 0.5 / fps;
  for (let i = points.length - 1; i >= 0; i--) if (points[i] < t - tol) return points[i];
  return null;
}

/** ↓: o ponto de corte depois da agulha; sem nenhum, null. */
export function nextEdit(points: number[], t: number, fps: number): number | null {
  const tol = 0.5 / fps;
  for (const p of points) if (p > t + tol) return p;
  return null;
}

/**
 * O clipe que Q e W (ou Ctrl+Q e Ctrl+P) aparam e que o F congela na agulha: o escolhido que passa por ela (o primeiro, em faixa
 * destravada); sem ele, com o mouse na faixa Áudio (`lane`), o áudio separado debaixo dele (o vídeo fica como está);
 * senão, o vídeo de cima nela. Q e W aceitam qualquer tipo de clipe escolhido; o F, só vídeo.
 */
export function clipAtPlayhead(view: Project, selection: string[], t: number, videoOnly = false, lane: string | null = null): Clip | undefined {
  const open = new Set(view.tracks.filter((tr) => !tr.locked && !tr.hidden).map((tr) => tr.id));
  const covers = (c: Clip) => open.has(c.trackId) && c.start - EPS <= t && t < c.start + c.duration - EPS && (!videoOnly || c.kind === 'video');
  const chosen = view.clips.find((c) => selection.includes(c.id) && covers(c));
  if (chosen) return chosen;
  if (lane === VOICE_LANE && !videoOnly) return view.clips.find((c) => isVoiceAudio(view, c) && covers(c));
  // O de cima: a linha mais alta da faixa Vídeo (na mesma linha, o que vem por último).
  const vids = view.clips.filter((c): c is VideoClip => c.kind === 'video' && covers(c));
  return vids.reduce<VideoClip | undefined>((top, c) => (!top || videoRow(c) >= videoRow(top) ? c : top), undefined);
}

/** O fim do clipe no grid de 1 ms. */
const endOf = (c: Clip) => round(c.start + c.duration);

/** O arquivo de onde vem o clipe (vídeo, áudio, imagem); texto e forma não têm. */
const mediaOf = (c: Clip): string | undefined => ('mediaId' in c && typeof c.mediaId === 'string' ? c.mediaId : undefined);

/** Na mesma faixa e, no vídeo, na mesma linha (vídeo por cima de vídeo é outra linha). */
const sameLane = (a: Clip, b: Clip) => a.trackId === b.trackId && (a.kind === 'video' ? b.kind === 'video' && videoRow(a) === videoRow(b) : b.kind !== 'video');

/**
 * O vídeo inteiro em volta de `c`, como a pessoa vê: os pedaços seguidos do mesmo arquivo (cortados pelo Cortar, pelo
 * Ctrl+B ou pela IA, com um quadro congelado ou outra velocidade no meio), na mesma faixa e linha, um encostado no
 * outro. Um vão ou outro arquivo encerra. Texto e forma: só ele.
 */
export function clipRun(view: Project, c: Clip): Clip[] {
  const m = mediaOf(c);
  if (!m) return [c];
  const lane = view.clips.filter((x) => x.id === c.id || (mediaOf(x) === m && sameLane(x, c))).sort((a, b) => a.start - b.start);
  let i = lane.findIndex((x) => x.id === c.id);
  let j = i;
  while (i > 0 && Math.abs(endOf(lane[i - 1]) - lane[i].start) <= SAME_T) i--;
  while (j < lane.length - 1 && Math.abs(endOf(lane[j]) - lane[j + 1].start) <= SAME_T) j++;
  return lane.slice(i, j + 1);
}

/** O clipe encostado no começo (dir −1) ou no fim (dir 1) desses pedaços, na mesma faixa e linha. */
function laneNeighbor(view: Project, run: Clip[], dir: 1 | -1): Clip | undefined {
  const at = dir > 0 ? endOf(run[run.length - 1]) : run[0].start;
  const ids = new Set(run.map((x) => x.id));
  return view.clips.find((x) => !ids.has(x.id) && sameLane(x, run[0]) && Math.abs((dir > 0 ? x.start : endOf(x)) - at) <= SAME_T);
}

/** O que Apagar antes/depois faz: as ops (um passo de desfazer), o trecho que sai e para onde a agulha vai depois do Q. */
export interface TrimPlan {
  ops: Op[];
  /** O trecho [de, até] que sai, na linha do tempo de hoje (o que a linha do tempo pinta com o mouse no botão). */
  span: TimeRange;
  /** Apagar antes: onde passa a começar o que estava na agulha (null = a agulha fica). */
  seek: number | null;
}

/**
 * Q, Ctrl+Q e o botão Apagar antes (lado "start") apagam do começo do vídeo até a agulha; W, Ctrl+P e Apagar depois
 * ("end"), da agulha até o fim do vídeo. O vídeo é o arquivo inteiro como está na faixa (clipRun): cortado em vários
 * pedaços, saem todos os pedaços daquele lado, e não só até o próximo corte. Com a agulha em cima de um corte (ou a
 * menos de um pedaço mínimo dele), o lado é o pedaço inteiro dali; na borda de um vídeo, o vídeo encostado nela (antes
 * da agulha, o de trás; depois, o da frente). No vídeo da linha de baixo, sem deixar buraco: o resto vem para trás em
 * todas as faixas menos a Música e o áudio separado (como aparar). Na Música, num áudio, num vídeo por cima de outro e
 * num texto, só ele muda (no apagar antes, o que fica encosta onde ele começava). Nada daquele lado: null.
 */
export function trimToPlayheadPlan(view: Project, c: Clip, t: number, side: 'start' | 'end'): TrimPlan | null {
  let run = clipRun(view, c);
  const runStart = run[0].start;
  const runEnd = endOf(run[run.length - 1]);
  // O clipe do botão direito pode ser outro pedaço do mesmo vídeo; longe da agulha, nada.
  if (t < runStart - MIN_DURATION || t > runEnd + MIN_DURATION) return null;
  const at = run.find((x) => x.start - EPS <= t && t < endOf(x) - EPS) ?? (t < runStart ? run[0] : run[run.length - 1]);
  // Colada num corte, a agulha está nele: nenhum pedaço menor que o mínimo fica nem sai.
  const s = t - at.start < MIN_DURATION ? at.start : endOf(at) - t < MIN_DURATION ? endOf(at) : round(t);
  let a = side === 'start' ? runStart : s;
  let b = side === 'start' ? s : runEnd;
  let inside = true;
  if (b - a < MIN_DURATION - EPS) {
    const n = laneNeighbor(view, run, side === 'start' ? -1 : 1);
    if (!n) return null;
    run = clipRun(view, n);
    inside = false;
    if (side === 'start') [a, b] = [run[0].start, runStart];
    else [a, b] = [runEnd, endOf(run[run.length - 1])];
  }
  const whole = run.filter((x) => x.start >= a - EPS && endOf(x) <= b + EPS);
  const part = run.find((x) => (side === 'start' ? x.start < b - EPS && endOf(x) > b + EPS : x.start < a - EPS && endOf(x) > a + EPS));
  const ops: Op[] = [];
  const ripple = c.kind === 'video' && !videoRow(c);
  if (ripple) {
    // O pedaço cortado na agulha é aparado (mantém o id, os efeitos e as etiquetas, como o aparar de sempre) e os
    // pedaços inteiros saem pelo planejador do apagar (o áudio separado fica). O aparar vem antes: o apagar, por
    // último, não muda o tempo de nada que outra op ainda use.
    const cut = (x: number, y: number) => y - x > EPS && ops.push({ op: 'removeRanges', ranges: [[round(x), round(y)]], keepVoice: true });
    if (side === 'end') {
      if (part) ops.push({ op: 'trimClip', clipId: part.id, edge: 'end', delta: round(a - endOf(part)) });
      // Depois do aparar, os pedaços de depois já encostaram na agulha.
      cut(a, a + b - (part ? endOf(part) : a));
    } else {
      if (part) ops.push({ op: 'trimClip', clipId: part.id, edge: 'start', delta: round(b - part.start) });
      cut(a, part ? part.start : b);
    }
    return { ops, span: [a, b], seek: side === 'start' ? a : null };
  }
  for (const x of whole) ops.push({ op: 'removeClip', clipId: x.id });
  if (side === 'end') {
    if (part) ops.push({ op: 'trimClip', clipId: part.id, edge: 'end', delta: round(a - endOf(part)), ripple: false });
    return { ops, span: [a, b], seek: null };
  }
  if (part) ops.push({ op: 'trimClip', clipId: part.id, edge: 'start', delta: round(b - part.start), ripple: false });
  if (inside) {
    // O que fica do vídeo encosta onde ele começava, como o aparar do começo de um clipe só.
    if (part && part.start - a > EPS && mediaOf(part)) ops.push({ op: 'shiftClips', clipIds: [part.id], delta: round(a - part.start) });
    const after = run.filter((x) => x !== part && x.start >= b - EPS).map((x) => x.id);
    if (after.length) ops.push({ op: 'shiftClips', clipIds: after, delta: round(a - b) });
  }
  return { ops, span: [a, b], seek: inside && c.kind === 'video' ? a : null };
}

/** O trecho que Q/W (Ctrl+Q/Ctrl+P, os botões Apagar antes/depois) tirariam: o que a linha do tempo pinta. */
export function trimToPlayheadSpan(view: Project, c: Clip, t: number, side: 'start' | 'end'): [number, number] | null {
  return trimToPlayheadPlan(view, c, t, side)?.span ?? null;
}

/**
 * Folga do clique na linha do tempo, em pixels: até o ponteiro andar isso, apertar e soltar num clipe (inclusive nas
 * bordas de aparar, no losango ou na alça do som) é um clique, que leva a agulha, e não um arraste.
 */
export const CLICK_SLOP_PX = 4;

/** Se o arraste já começou: uma vez que passou da folga, continua arraste mesmo que o ponteiro volte para perto. */
export function pastClickSlop(moved: boolean, dxPx: number): boolean {
  return moved || Math.abs(dxPx) >= CLICK_SLOP_PX;
}

/**
 * Pegar a agulha pela linha dela (px de cada lado): apertando aí, numa faixa ou num clipe, e arrastando para o lado,
 * quem anda é a agulha. Na régua vale um pouco mais, a largura da cabeça dela.
 */
export const NEEDLE_GRAB_PX = 4;
export const NEEDLE_HEAD_PX = 7;

/** Ímã da agulha (px): perto assim de uma ponta de clipe, ela gruda, como o ímã dos clipes. */
export const NEEDLE_SNAP_PX = 8;
/**
 * Ímã forte da agulha (px), o mesmo do mover (MAGNET_STRONG_PX): nas pontas dos vídeos, no zero e no fim ela dá uma
 * travadinha que se sente; nas pontas de legendas, textos e música, a de `NEEDLE_SNAP_PX`, para as legendas (cheias de
 * pontas) não a prenderem o tempo todo.
 */
export const NEEDLE_STRONG_PX = 12;

/** As pontas do ímã forte da agulha: o zero, as pontas dos clipes da faixa Vídeo (todas as linhas) e o fim do projeto. */
export function strongEditPoints(view: Project): number[] {
  const video = new Set(view.tracks.filter((t) => t.kind === 'video' && !t.hidden).map((t) => t.id));
  const pts = [0];
  for (const c of view.clips) if (video.has(c.trackId)) pts.push(round(c.start), round(c.start + c.duration));
  const all = editPoints(view);
  pts.push(all[all.length - 1]);
  return pts;
}

/**
 * Onde a agulha arrastada para: perto (até `reach` s; das pontas de `strong`, até `strongReach`) de uma ponta de clipe
 * (`editPoints`), gruda na mais perto (`stuck` 'edge'); continuando a arrastar, passa. No fim do projeto, no último
 * quadro, como o ↓ (o fim exato já é preto; `stuck` 'end'). Longe de todas ou com `free` (Alt), no quadro (`stuck`
 * null).
 */
export function snapNeedle(
  points: readonly number[],
  t: number,
  reach: number,
  fps: number,
  free = false,
  strong: readonly number[] = [],
  strongReach = reach,
  beats: readonly number[] = [],
): { t: number; stuck: 'edge' | 'end' | null } {
  const at = Math.max(0, t);
  const frame = { t: Math.round(at * fps) / fps, stuck: null };
  if (free || !points.length) return frame;
  const isStrong = (p: number) => strong.some((s) => Math.abs(s - p) <= EPS);
  let best: number | null = null;
  for (const p of points) {
    const r = isStrong(p) ? strongReach : reach;
    if (Math.abs(p - at) <= r + EPS && (best === null || Math.abs(p - at) < Math.abs(best - at))) best = p;
  }
  // As batidas da música puxam quando nenhuma ponta está perto.
  if (best === null) {
    const b = nearest(beats, at, reach);
    return b === null ? frame : { t: b, stuck: 'edge' };
  }
  const end = points[points.length - 1];
  return best >= end - EPS && end > 0 ? { t: Math.max(0, end - 1 / fps), stuck: 'end' } : { t: best, stuck: 'edge' };
}

/** O mais perto de `t` numa lista em ordem, até `reach`; null: nenhum. */
function nearest(list: readonly number[], t: number, reach: number): number | null {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid] < t) lo = mid + 1;
    else hi = mid;
  }
  let best: number | null = null;
  for (const v of [list[lo - 1], list[lo]]) if (v !== undefined && Math.abs(v - t) <= reach + EPS && (best === null || Math.abs(v - t) < Math.abs(best - t))) best = v;
  return best;
}

/** As batidas e os começos de palavra que o ímã usa: os da linha do tempo, menos os dos clipes que andam junto (`moving`) e os grudados demais na tela. */
export function beatEdges(view: Project, moving: ReadonlySet<string>, pps: number): number[] {
  const wide = (marks: { t: number; clipId: string }[]): number[] => {
    const out: number[] = [];
    for (const b of marks) if (!moving.has(b.clipId) && (!out.length || (b.t - out[out.length - 1]) * pps >= 1)) out.push(b.t);
    const gap = out.length > 1 ? ((out[out.length - 1] - out[0]) / (out.length - 1)) * pps : Infinity;
    return gap >= 20 ? out : [];
  };
  const [beats, words] = [wide(beatsOnTimeline(view)), wide(wordsOnTimeline(view))];
  return words.length ? [...beats, ...words].sort((a, b) => a - b) : beats;
}

/**
 * Ímã ao arrastar um clipe: se o começo ou o fim dele chega a menos de `tol` segundos de uma borda (outro clipe, a
 * agulha, o zero), o deslocamento encaixa nela. Devolve o deslocamento final e a borda usada (para a linha guia).
 */
export function magnetMove(start: number, duration: number, dt: number, edges: readonly number[], tol: number): { dt: number; at: number | null } {
  let best: { dt: number; at: number; d: number } | null = null;
  for (const e of edges) {
    for (const ref of [start + dt, start + duration + dt]) {
      const d = Math.abs(e - ref);
      if (d <= tol && (!best || d < best.d)) best = { dt: dt + (e - ref), at: e, d };
    }
  }
  if (!best || start + best.dt < -1e-9) return { dt, at: null };
  return { dt: Math.round(best.dt * 1000) / 1000, at: best.at };
}

type MagnetClip = { id: string; start: number; duration: number; trackId?: string };

/**
 * As bordas que o ímã usa para um clipe (ou um grupo andando junto). `near` (ímã forte): a agulha e as pontas dos
 * clipes da mesma faixa, onde ele encosta certinho; `far` (ímã leve): o zero e as pontas dos clipes das outras faixas.
 */
export function magnetEdges(p: { clips: readonly MagnetClip[] }, moving: ReadonlySet<string>, playhead: number): { near: number[]; far: number[] } {
  const tracks = new Set(p.clips.filter((c) => moving.has(c.id)).map((c) => c.trackId));
  const near = [playhead];
  const far = [0];
  for (const c of p.clips) if (!moving.has(c.id)) (tracks.has(c.trackId) ? near : far).push(c.start, c.start + c.duration);
  return { near, far };
}

/** Ímã forte ao mover um clipe (px): na agulha e na ponta de outro clipe da mesma faixa ele dá uma travadinha. */
export const MAGNET_STRONG_PX = 12;
/** Ímã leve (px): o zero e as pontas dos clipes das outras faixas. */
export const MAGNET_PX = 8;

/** Onde o mover encaixou: o deslocamento final, a borda (para a linha guia; null, solto) e se foi na agulha. */
export interface MagnetHit {
  dt: number;
  at: number | null;
  needle: boolean;
}

/**
 * Mover vários clipes juntos (Ctrl+A, ou a caixa de seleção, e arrastar um deles): o deslocamento que vale para o
 * grupo inteiro. O ímã olha as pontas do grupo (o começo do primeiro e o fim do último), e o grupo para no 0 s sem
 * mudar a distância entre os clipes. Com um clipe só, é o mover de sempre.
 *
 * A agulha e as pontas dos clipes da mesma faixa puxam de mais longe (`strongTol`) que o zero e as outras faixas
 * (`tol`): chegando perto, o clipe trava ali enquanto o ponteiro anda até `strongTol` do outro lado, e aí passa. A
 * borda mais perto ganha; empate, o ímã forte (e, nele, a agulha, que acende).
 */
export function groupMagnet(
  p: { clips: readonly MagnetClip[] },
  ids: ReadonlySet<string>,
  dt: number,
  playhead: number,
  tol: number,
  free: boolean,
  strongTol = tol,
  beats: readonly number[] = [],
): MagnetHit {
  let start = Infinity;
  let end = -Infinity;
  for (const c of p.clips) {
    if (!ids.has(c.id)) continue;
    start = Math.min(start, c.start);
    end = Math.max(end, c.start + c.duration);
  }
  const loose = { dt, at: null, needle: false };
  if (!Number.isFinite(start)) return loose;
  if (free) return { ...loose, dt: Math.max(-start, dt) };
  const { near, far } = magnetEdges(p, ids, playhead);
  for (const e of [start + dt, end + dt]) {
    const b = nearest(beats, e, tol);
    if (b !== null) far.push(b);
  }
  // A agulha primeiro na lista do forte: empatada com a ponta de um clipe, é ela que ganha.
  const strong = magnetMove(start, end - start, dt, near, strongTol);
  const light = magnetMove(start, end - start, dt, far, tol);
  const useStrong = strong.at !== null && (light.at === null || Math.abs(strong.dt - dt) <= Math.abs(light.dt - dt) + 1e-9);
  const hit = useStrong ? strong : light;
  if (hit.at === null || start + hit.dt < -1e-9) return { ...loose, dt: Math.max(-start, dt) };
  return { dt: hit.dt, at: hit.at, needle: useStrong && Math.abs(hit.at - playhead) < 1e-6 };
}

/**
 * Ímã ao esticar ou encolher um clipe pela ponta (as alças de aparar), como o do mover: a ponta agarrada trava a
 * `strongTol` da agulha e das pontas dos clipes da mesma faixa e a `tol` do zero e das outras faixas; continuando a
 * arrastar, passa. A ponta é onde está o ponteiro: o fim novo (alça direita) ou o começo novo (alça esquerda; no
 * vídeo e no áudio o clipe fica no lugar e o ponto é onde o conteúdo passa a começar, como o Ctrl+Q na agulha).
 *
 * Só puxam as bordas que ficam paradas enquanto a ponta anda: no vídeo da linha de baixo, aparar empurra (ou puxa) o
 * que vem depois em todas as faixas menos a Música e o áudio separado, e essas bordas andam junto. Também não puxam a
 * borda onde a ponta já estava (o arrasto começaria preso) nem uma que ela não alcança (o arquivo acaba antes, ou o
 * clipe ficaria curto demais). `dt` é quanto a ponta andou (s); devolve o quanto fica e a borda usada.
 */
export function trimMagnet(p: Project, clipId: string, edge: TrimEdge, dt: number, playhead: number, tol: number, free: boolean, strongTol = tol, beats: readonly number[] = []): MagnetHit {
  const loose: MagnetHit = { dt, at: null, needle: false };
  const c = p.clips.find((x) => x.id === clipId);
  if (!c || free) return loose;
  const from = edge === 'end' ? c.start + c.duration : c.start;
  const lim = trimLimits(p, c, edge);
  const ripple = c.kind === 'video' && !videoRow(c);
  /** A borda `e` do clipe `x` fica parada enquanto esta ponta anda. */
  const stays = (x: Clip, e: number): boolean => {
    if (!ripple || isMusicClip(p, x) || isVoiceAudio(p, x)) return true;
    // Alça direita: o que começa a partir do fim anda junto. Alça esquerda: tudo depois do começo anda (ou é cortado).
    return edge === 'end' ? x.start < from - SAME_T : e <= from + SAME_T;
  };
  const reachable = (e: number) => Math.abs(e - from) > SAME_T && e - from >= lim.min - EPS && e - from <= lim.max + EPS;
  // A agulha primeiro: empatada com a ponta de um clipe, é ela que ganha.
  const near = [playhead];
  const far = [0];
  for (const x of p.clips) {
    if (x.id === c.id) continue;
    for (const e of [x.start, x.start + x.duration]) if (stays(x, e)) (x.trackId === c.trackId ? near : far).push(e);
  }
  const at = from + dt;
  const beat = nearest(beats, at, tol);
  if (beat !== null) far.push(beat);
  const best = (edges: number[], reach: number): number | null => {
    let b: number | null = null;
    for (const e of edges) if (reachable(e) && Math.abs(e - at) <= reach + EPS && (b === null || Math.abs(e - at) < Math.abs(b - at) - 1e-9)) b = e;
    return b;
  };
  const strong = best(near, strongTol);
  const light = best(far, tol);
  const useStrong = strong !== null && (light === null || Math.abs(strong - at) <= Math.abs(light - at) + 1e-9);
  const hit = useStrong ? strong : light;
  if (hit === null) return loose;
  return { dt: round(hit - from), at: hit, needle: useStrong && Math.abs(hit - playhead) < 1e-6 };
}

/** As operações de mover o grupo: cada clipe anda o mesmo tanto (um passo só no Ctrl+Z). */
export function groupMoveOps(p: { clips: readonly { id: string; start: number }[] }, ids: ReadonlySet<string>, dt: number): Op[] {
  return p.clips.filter((c) => ids.has(c.id)).map((c) => ({ op: 'updateClip', clipId: c.id, set: { start: round(Math.max(0, c.start + dt)) } }) as Op);
}

/**
 * Os buracos da faixa Vídeo: trechos sem nenhum vídeo entre dois vídeos (ficam pretos no MP4). Ignora sobras menores
 * que meio quadro (arredondamento).
 */
export function videoGaps(p: { clips: readonly { kind: string; trackId: string; start: number; duration: number }[]; tracks: readonly { id: string; kind: string }[]; settings: { fps: number } }): [number, number][] {
  const track = p.tracks.find((t) => t.kind === 'video')?.id;
  const vids = p.clips.filter((c) => c.kind === 'video' && c.trackId === track).sort((a, b) => a.start - b.start);
  const min = 0.5 / Math.max(1, p.settings.fps);
  const out: [number, number][] = [];
  let end = -Infinity;
  for (const v of vids) {
    if (end > -Infinity && v.start - end > min) out.push([Math.round(end * 1000) / 1000, Math.round(v.start * 1000) / 1000]);
    end = Math.max(end, v.start + v.duration);
  }
  return out;
}

/**
 * O espaço vazio de uma faixa no instante `t` (dois cliques nele): do fim do clipe de antes ao começo do de depois.
 * null quando algum clipe passa por `t`, quando falta o de antes ou o de depois (o vazio do começo e o do fim não
 * contam: a legenda que começa junto com a fala não é puxada para o zero) ou quando o vão é menor que meio quadro.
 */
export function laneGapAt(clips: readonly { start: number; duration: number }[], t: number, fps: number): TimeRange | null {
  let a = -Infinity;
  let b = Infinity;
  for (const c of clips) {
    const e = round(c.start + c.duration);
    if (c.start < t - EPS && e > t + EPS) return null;
    if (e <= t + EPS) a = Math.max(a, e);
    else b = Math.min(b, c.start);
  }
  if (!Number.isFinite(a) || !Number.isFinite(b) || b - a <= 0.5 / Math.max(1, fps)) return null;
  return [round(a), round(b)];
}

/** O que os dois cliques no vazio fazem: as operações e o vão fechado, ou o aviso de por que não deu. */
export type CloseGap = { ops: Op[]; gap: TimeRange } | { error: string };

/**
 * Fechar o espaço vazio de uma faixa com dois cliques nele: o que vem depois anda para trás e gruda no de antes.
 * `lane` são os clipes da faixa como aparecem nela (a Gráficos e a Fundo dividem a faixa do projeto); na faixa Vídeo,
 * `row` é a linha do clique.
 * - Linha de baixo da faixa Vídeo: é o buraco preto, e fecha como o buraco vermelho (removeRanges com keepVoice): tudo
 *   o que vem depois anda junto (legendas, títulos, imagens), menos a Música e o áudio separado, que ficam no lugar.
 *   Com um vídeo de uma linha de cima passando pelo vão, nada é cortado: o que começa depois do vão anda para trás e o
 *   que está no vão fica; se um vídeo cairia em cima de outro na mesma linha, não fecha (aviso).
 * - Outras faixas e as linhas de cima da Vídeo: só os clipes daquela faixa (ou linha) que vêm depois andam.
 * null quando não há vão entre dois clipes em `t`.
 */
export function closeGapOps(p: Project, lane: readonly Clip[], t: number, row?: number): CloseGap | null {
  const own = row === undefined ? lane : lane.filter((c) => c.kind === 'video' && videoRow(c) === row);
  const gap = laneGapAt(own, t, p.settings.fps);
  if (!gap) return null;
  const [a, b] = gap;
  const d = round(b - a);
  if (row !== 0) {
    const clipIds = own.filter((c) => c.start >= b - SAME_T).map((c) => c.id);
    return { ops: [{ op: 'shiftClips', clipIds, delta: -d }], gap };
  }
  const passes = (c: Clip) => c.start < b - EPS && c.start + c.duration > a + EPS;
  const vids = p.clips.filter((c) => c.kind === 'video');
  if (!vids.some(passes)) return { ops: [{ op: 'removeRanges', ranges: [gap], keepVoice: true }], gap };
  const moving = p.clips.filter((c) => c.start >= b - SAME_T && !isMusicClip(p, c) && !isVoiceAudio(p, c));
  const ids = new Set(moving.map((c) => c.id));
  const hits = (x: Clip, s: number, y: Clip) => videoRow(x) === videoRow(y) && s < y.start + y.duration - SAME_T && s + x.duration > y.start + SAME_T;
  const stays = vids.filter((c) => !ids.has(c.id));
  if (moving.some((c) => c.kind === 'video' && stays.some((y) => hits(c, c.start - d, y))))
    return { error: 'Não deu para fechar: um vídeo de uma linha de cima ficaria em cima de outro. Mova ele antes.' };
  return { ops: [{ op: 'shiftClips', clipIds: [...ids], delta: -d }, ...tagShiftOps(p, b, -d)], gap };
}
