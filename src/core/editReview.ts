// Autoavaliação da edição: depois de montar, a IA confere o resultado ANTES de entregar.
// Aqui o Diretor lê o projeto (com o rascunho) e lista os "momentos" em que algo muda na
// tela ou no som (corte, transição, texto entrando, forma ou imagem, zoom, movimento, cor,
// música). Com isso acha trechos parados (nada muda por mais de N s, a regra dos 3 a 5 s do
// "Meu estilo"), momentos seguidos do mesmo tipo e, com uma receita de referência, o que
// ficou diferente dela (ritmo dos cortes, transições, cor). Cada problema vem com o trecho
// e uma sugestão de conserto em operações do Diretor, para a IA corrigir sozinha.
//
// Puro (sem DOM): o renderer junta a folha de quadros dos trechos apontados.

import { propScale } from './frameCheck';
import { type Clip, type Project, type VideoClip } from './model';
import { propDef } from './properties';
import { type CoverageOptions, coverageIssues } from './coverage';

export type MomentKind = 'corte' | 'transicao' | 'texto' | 'grafico' | 'zoom' | 'motion' | 'som' | 'cor';

export interface Moment {
  t: number;
  kinds: MomentKind[];
}

/** `coberto` (vídeo escondido atrás de imagens) e `borda` (faixa preta na borda) vêm de src/core/coverage.ts. */
export type IssueKind = 'parado' | 'repetido' | 'ritmo' | 'transicoes' | 'cor' | 'vazio' | 'coberto' | 'borda';

export interface ReviewIssue {
  kind: IssueKind;
  start?: number;
  end?: number;
  message: string;
  /** Como consertar, em operações do Diretor. */
  fix: string;
  /** Clipes visíveis no trecho (para a IA animar ou dividir). */
  clipIds?: string[];
}

/** O que a autoavaliação usa da receita do vídeo de referência (src/core/referenceAnalysis.ts). */
export interface ReferenceTarget {
  name?: string;
  /** Duração média dos planos (s); 0 quando a referência é um plano só (sem cortes para comparar). */
  avgShot: number;
  /** De quanto em quanto tempo algo muda na tela da referência (s). */
  changeEvery?: number;
  /** Fatia das passagens que são transições (não corte seco), de 0 a 1. */
  transitionShare: number;
  colorSuggestion?: Record<string, number>;
}

export interface ReviewOptions {
  /** Maior trecho sem nada mudando (s). Padrão 5 (a regra de 3 a 5 s). */
  maxStill?: number;
  reference?: ReferenceTarget;
  /** Confere também vídeo coberto e borda preta (src/core/coverage.ts), com esta transparência das imagens. */
  coverage?: CoverageOptions;
  /**
   * A cena é um plano só, de propósito (sem cortes): o ritmo vem do movimento dentro dela. Sem o campo, vale quando
   * não há cortes e algo se move continuamente na maior parte do vídeo. Com true, a comparação de cortes com a
   * referência também sai.
   */
  singleShot?: boolean;
}

export interface ReviewResult {
  ok: boolean;
  /** 0 a 100. */
  score: number;
  duration: number;
  moments: number;
  /** Intervalo médio e maior entre momentos (s). */
  avgGap: number;
  longestGap: number;
  /** "tempo:tipo+tipo" de cada momento (até 60). */
  timeline: string[];
  issues: ReviewIssue[];
  /** Tempos para conferir em quadros (os trechos com problema). */
  checkTimes: number[];
  /** Ritmo dos cortes de vídeo (s por plano), para comparar com a referência. */
  avgShot?: number;
  transitionShare?: number;
  /** Conferido como plano único: sem cortes, o ritmo vem do movimento dentro da cena. */
  singleShot: boolean;
  /** Fração do vídeo em que algo se move continuamente (câmera, camadas andando, luz mudando). */
  motionShare: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number) => String(r2(n)).replace('.', ',');
const EPS = 1e-3;
/** Momentos mais próximos que isto contam como um só. */
const MERGE = 0.3;

const KIND_NAME: Record<MomentKind, string> = {
  corte: 'corte',
  transicao: 'transição',
  texto: 'texto entrando',
  grafico: 'forma ou imagem entrando',
  zoom: 'zoom',
  motion: 'movimento',
  som: 'mudança no som',
  cor: 'mudança de cor',
};

function propKind(name: string): MomentKind | null {
  if (name === 'scale' || name === 'zoom' || name === 'z') return 'zoom';
  if (name === 'volume') return 'som';
  if (name === 'count') return 'texto';
  const g = propDef(name)?.group;
  if (g === 'color') return 'cor';
  return 'motion';
}

function visibleClips(p: Project): Clip[] {
  const hidden = new Set(p.tracks.filter((t) => t.hidden).map((t) => t.id));
  return p.clips.filter((c) => !hidden.has(c.trackId));
}

/** Tudo o que muda na tela ou no som, em ordem, com os que acontecem juntos agrupados. */
export function moments(p: Project): Moment[] {
  const clips = visibleClips(p);
  const end = Math.max(0, ...clips.filter((c) => c.kind !== 'audio' && c.kind !== 'camera' && c.kind !== 'effect').map((c) => c.start + c.duration));
  const events: { t: number; kind: MomentKind }[] = [];
  const push = (t: number, kind: MomentKind) => {
    if (t > EPS && t < end - EPS) events.push({ t, kind });
  };
  const videos = clips.filter((c): c is VideoClip => c.kind === 'video');
  for (const c of clips) {
    if (c.kind === 'video') {
      const before = videos.find((v) => v.id !== c.id && v.trackId === c.trackId && Math.abs(v.start + v.duration - c.start) < 0.02);
      push(c.start, before?.transitionOut ? 'transicao' : 'corte');
    } else if (c.kind === 'title') push(c.start, 'texto');
    else if (c.kind === 'image' || c.kind === 'shape') push(c.start, 'grafico');
    else if (c.kind === 'audio') push(c.start, 'som');
    // Legendas da fala mudam o tempo todo e não contam como "algo diferente na tela".
    for (const [name, prop] of Object.entries(c.props)) {
      if (c.kind === 'caption') continue;
      const kind = propKind(name);
      if (!kind) continue;
      const kfs = prop.keyframes;
      for (let i = 0; i + 1 < kfs.length; i++) {
        if (Math.abs(kfs[i + 1].v - kfs[i].v) < 1e-6) continue;
        const t = c.start + kfs[i].t;
        if (t >= c.start - EPS && t <= c.start + c.duration + EPS) push(t, kind);
      }
    }
  }
  events.sort((a, b) => a.t - b.t);
  const out: Moment[] = [];
  for (const e of events) {
    const last = out[out.length - 1];
    if (last && e.t - last.t < MERGE) {
      if (!last.kinds.includes(e.kind)) last.kinds.push(e.kind);
    } else out.push({ t: r2(e.t), kinds: [e.kind] });
  }
  return out;
}

/** Uma animação só conta como movimento contínuo se andar ao menos isto no trecho (fração do quadro, da escala...)... */
const MOTION_MIN = 0.05;
/** ... e nesta velocidade (por segundo): um deslize imperceptível não segura a atenção. */
const MOTION_RATE = 0.01;

/**
 * Trechos em que algo se move sem parar: câmera andando, camada deslizando, zoom lento, luz mudando. É o que dá ritmo a
 * um plano único. Pontos "hold" (parado e pula) não são movimento; o pulo já conta como momento.
 */
export function motionSpans(p: Project): [number, number][] {
  const hidden = new Set(p.tracks.filter((t) => t.hidden).map((t) => t.id));
  const spans: [number, number][] = [];
  for (const c of p.clips) {
    if (hidden.has(c.trackId) || c.kind === 'audio' || c.kind === 'caption') continue;
    for (const [name, prop] of Object.entries(c.props)) {
      const k = propScale(p, name);
      if (!Number.isFinite(k)) continue;
      const kfs = [...prop.keyframes].sort((a, b) => a.t - b.t);
      for (let i = 0; i + 1 < kfs.length; i++) {
        if (kfs[i].ease === 'hold') continue;
        const len = kfs[i + 1].t - kfs[i].t;
        const moved = Math.abs(kfs[i + 1].v - kfs[i].v) / k;
        if (len <= EPS || moved < MOTION_MIN || moved / len < MOTION_RATE) continue;
        const a = Math.max(c.start, c.start + kfs[i].t);
        const b = Math.min(c.start + c.duration, c.start + kfs[i + 1].t);
        if (b > a + EPS) spans.push([a, b]);
      }
    }
  }
  spans.sort((x, y) => x[0] - y[0]);
  const out: [number, number][] = [];
  for (const sp of spans) {
    const last = out[out.length - 1];
    if (last && sp[0] <= last[1] + EPS) last[1] = Math.max(last[1], sp[1]);
    else out.push([sp[0], sp[1]]);
  }
  return out;
}

/** Os pedaços de [a, b] que nenhum movimento cobre. */
function uncovered(a: number, b: number, spans: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  let cur = a;
  for (const [s, e] of spans) {
    if (e <= cur + EPS) continue;
    if (s >= b - EPS) break;
    if (s > cur + EPS) out.push([cur, s]);
    cur = Math.max(cur, e);
    if (cur >= b - EPS) break;
  }
  if (cur < b - EPS) out.push([cur, b]);
  return out;
}

function clipsAt(p: Project, start: number, end: number): string[] {
  return visibleClips(p)
    .filter((c) => c.kind !== 'audio' && c.kind !== 'camera' && c.kind !== 'caption' && c.kind !== 'effect' && c.start < end - EPS && c.start + c.duration > start + EPS)
    .map((c) => c.id)
    .slice(0, 8);
}

/** Confere o ritmo da edição e, com uma referência, o que ficou diferente dela. */
export function reviewEdit(p: Project, opts: ReviewOptions = {}): ReviewResult {
  const maxStill = opts.maxStill ?? 5;
  const clips = visibleClips(p);
  // Um efeito muda a imagem, mas sozinho não é imagem (efeito sobre nada é tela preta).
  const visual = clips.filter((c) => c.kind !== 'audio' && c.kind !== 'camera' && c.kind !== 'effect');
  const duration = r2(Math.max(0, ...visual.map((c) => c.start + c.duration)));
  const issues: ReviewIssue[] = [];
  if (!visual.length) {
    return {
      ok: false,
      score: 0,
      duration: 0,
      moments: 0,
      avgGap: 0,
      longestGap: 0,
      timeline: [],
      issues: [{ kind: 'vazio', message: 'A linha do tempo está vazia.', fix: 'Monte o vídeo antes de conferir.' }],
      checkTimes: [],
      singleShot: false,
      motionShare: 0,
    };
  }
  const list = moments(p);
  const points = [0, ...list.map((m) => m.t), duration];
  const gaps: { start: number; end: number }[] = [];
  for (let i = 0; i + 1 < points.length; i++) gaps.push({ start: points[i], end: points[i + 1] });
  const longest = gaps.reduce((a, g) => Math.max(a, g.end - g.start), 0);

  // Movimento contínuo (câmera, camadas andando, luz mudando) também é "algo mudando" o tempo todo.
  const motion = motionSpans(p).map(([a, b]): [number, number] => [Math.max(0, a), Math.min(duration, b)]).filter(([a, b]) => b > a + EPS);
  const moving = motion.reduce((a, [s, e]) => a + (e - s), 0);
  const motionShare = duration > 0 ? r2(Math.min(1, moving / duration)) : 0;
  const cutsSeen = list.some((m) => m.kinds.includes('corte') || m.kinds.includes('transicao'));
  // Plano único: sem cortes de vídeo e com movimento na maior parte do tempo (ou a IA disse que é de propósito).
  const singleShot = opts.singleShot ?? (!cutsSeen && duration > maxStill && motionShare >= 0.5);

  // Trechos parados: nada muda nem se move por mais de maxStill segundos.
  const still = gaps.flatMap((g) => uncovered(g.start, g.end, motion).map(([start, end]) => ({ start, end }))).filter((g) => g.end - g.start > maxStill + EPS);
  for (const g of still) {
    const ids = clipsAt(p, g.start, g.end);
    const n = Math.max(1, Math.ceil((g.end - g.start) / 4) - 1);
    issues.push({
      kind: 'parado',
      start: r2(g.start),
      end: r2(g.end),
      clipIds: ids,
      message: `De ${fmt(g.start)} a ${fmt(g.end)} s (${fmt(g.end - g.start)} s) nada muda nem se move na tela ou no som.`,
      fix: singleShot
        ? `É um plano só: mantenha a cena e ponha movimento dentro dela, sem cortes nem transições. Por exemplo: a câmera aproximando ou girando devagar (addClip camera + animate pushIn ou orbit), uma camada deslizando ou crescendo sem parar (animate driftLeft, slowZoom ou kenBurns), a luz ou a opacidade mudando (setKeyframe opacity, exposure), ${n} texto${n > 1 ? 's' : ''} curto${n > 1 ? 's' : ''} entrando (addClip title + animate). Se a pausa é de propósito, passe maxStillSeconds maior.`
        : `Ponha ${n} momento${n > 1 ? 's' : ''} novo${n > 1 ? 's' : ''} aqui, um a cada 3 a 4 s e de tipos diferentes do vizinho: corte (splitClip num vídeo e trocar o trecho, ou removeRanges), zoom (animate punch ou slowZoom no vídeo), texto curto entrando (addClip title + animate), forma ou máscara revelando (addClip shape + setMask + maskRevealRight), ou transição numa emenda. Se a cena é um plano só de propósito, ponha movimento dentro dela em vez de cortes e confira com singleShot.`,
    });
  }

  // Momentos seguidos só do mesmo tipo (o "Meu estilo" pede alternar).
  let i = 0;
  let repeated = 0;
  while (i < list.length) {
    const only = list[i].kinds.length === 1 ? list[i].kinds[0] : null;
    let j = i;
    while (only && j + 1 < list.length && list[j + 1].kinds.length === 1 && list[j + 1].kinds[0] === only) j++;
    if (only && j - i + 1 >= 3 && repeated < 4) {
      repeated++;
      issues.push({
        kind: 'repetido',
        start: list[i].t,
        end: list[j].t,
        clipIds: clipsAt(p, list[i].t, list[j].t + 0.01),
        message: `${j - i + 1} momentos seguidos só de ${KIND_NAME[only]}, de ${fmt(list[i].t)} a ${fmt(list[j].t)} s.`,
        fix: `Troque um momento sim, um não por outro tipo (${((singleShot ? ['texto', 'zoom', 'grafico', 'motion', 'cor'] : ['corte', 'texto', 'zoom', 'grafico', 'transicao']) as MomentKind[]).filter((k) => k !== only).map((k) => KIND_NAME[k]).join(', ')}).`,
      });
    }
    i = j + 1;
  }

  // Ritmo dos cortes de vídeo e transições, para comparar com a referência.
  const videoCuts = list.filter((m) => m.kinds.includes('corte') || m.kinds.includes('transicao'));
  const trans = list.filter((m) => m.kinds.includes('transicao')).length;
  const hasVideo = visual.some((c) => c.kind === 'video');
  const avgShot = hasVideo ? r2(duration / (videoCuts.length + 1)) : undefined;
  const transitionShare = videoCuts.length ? r2(trans / videoCuts.length) : 0;
  const ref = opts.reference;
  const gapsAvg = r2(duration / (list.length + 1));
  const name = ref?.name ? `“${ref.name}”` : 'a referência';
  if (ref?.changeEvery && gapsAvg > ref.changeEvery * 1.5 && duration > ref.changeEvery * 2) {
    const want = Math.max(1, Math.round(duration / ref.changeEvery) - 1 - list.length);
    issues.push({
      kind: 'ritmo',
      message: `Aqui algo muda a cada ${fmt(gapsAvg)} s em média; em ${name}, a cada ${fmt(ref.changeEvery)} s.`,
      fix: `Acrescente ~${want} momentos (texto entrando, punch, forma revelando${singleShot ? ', câmera ou camada se movendo' : ', corte'}), espalhados nos trechos mais longos da timeline abaixo.`,
    });
  }
  // Um plano único de propósito não se compara em cortes e transições.
  if (ref && hasVideo && avgShot !== undefined && ref.avgShot > 0 && opts.singleShot !== true) {
    if (avgShot > ref.avgShot * 1.5) {
      const want = Math.max(1, Math.round(duration / ref.avgShot) - 1 - videoCuts.length);
      issues.push({
        kind: 'ritmo',
        message: `Os planos duram ${fmt(avgShot)} s em média; em ${name}, ${fmt(ref.avgShot)} s.`,
        fix: `Faça ~${want} cortes a mais (splitClip e troque o trecho do arquivo com updateClip "in", ou intercale outro vídeo da Mídia), chegando a um plano a cada ~${fmt(ref.avgShot)} s.`,
      });
    } else if (avgShot < ref.avgShot * 0.5) {
      issues.push({
        kind: 'ritmo',
        message: `Os planos duram ${fmt(avgShot)} s em média, bem mais rápido que ${name} (${fmt(ref.avgShot)} s).`,
        fix: 'Junte planos curtos (removeClip de pedaços e trimClip no vizinho) para ficar mais perto do ritmo da referência.',
      });
    }
    if (videoCuts.length >= 2) {
      if (ref.transitionShare >= 0.3 && transitionShare < ref.transitionShare / 2)
        issues.push({
          kind: 'transicoes',
          message: `${Math.round(ref.transitionShare * 100)}% das passagens de ${name} são transições; aqui, ${Math.round(transitionShare * 100)}%.`,
          fix: 'Ponha setTransition (o tipo que a receita indica) em mais emendas entre cenas.',
        });
      else if (ref.transitionShare < 0.1 && transitionShare > 0.3)
        issues.push({
          kind: 'transicoes',
          message: `${name} usa quase só cortes secos; aqui ${Math.round(transitionShare * 100)}% das emendas têm transição.`,
          fix: 'Tire transições (setTransition type null) das emendas que não são troca de cena importante.',
        });
    }
    const wanted = Object.keys(ref.colorSuggestion ?? {});
    const graded = visual.some((c) => c.kind === 'video' && (c.color?.look || c.color?.curves || Object.entries(c.props).some(([k, v]) => propDef(k)?.group === 'color' && (Math.abs(v.value) > 1e-6 || v.keyframes.length))));
    if (wanted.length && !graded)
      issues.push({
        kind: 'cor',
        message: `A cor dos vídeos está sem tratamento, e ${name} tem uma cara própria.`,
        fix: `setColor clipIds "all" com ${JSON.stringify(ref.colorSuggestion)} (ponto de partida da receita).`,
      });
  }

  // Vídeo escondido atrás de imagens e faixa preta na borda (a cobertura do quadro).
  if (opts.coverage) issues.push(...coverageIssues(p, opts.coverage));

  // Quadros para conferir: o meio dos piores trechos; sem problema, quatro tempos espalhados.
  const spots = issues.filter((x) => x.start !== undefined && x.end !== undefined).map((x) => r2((x.start! + x.end!) / 2));
  const checkTimes = [...new Set(spots.length ? spots : [0.15, 0.4, 0.65, 0.9].map((k) => r2(k * duration)))].slice(0, 4).sort((a, b) => a - b);

  const penalty = issues.reduce((a, x) => a + (x.kind === 'parado' || x.kind === 'coberto' ? 15 : x.kind === 'repetido' || x.kind === 'borda' ? 6 : 10), 0);
  return {
    ok: issues.length === 0,
    score: Math.max(0, 100 - penalty),
    duration,
    moments: list.length,
    avgGap: gapsAvg,
    longestGap: r2(longest),
    timeline: list.slice(0, 60).map((m) => `${m.t}:${m.kinds.join('+')}`),
    issues,
    checkTimes,
    ...(avgShot !== undefined ? { avgShot, transitionShare } : {}),
    singleShot,
    motionShare,
  };
}
