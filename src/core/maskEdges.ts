// Ajustes locais da borda de uma máscara por pontos (o "pincel da borda").
//
// Um ajuste empurra um trecho do contorno para fora (a máscara cresce: no recorte da pessoa, esconde mais da letra de
// trás) ou para dentro (encolhe: fecha o vão entre a letra e o cabelo), e/ou deixa só aquele trecho mais suave. Ele
// não mexe nos pontos (nem nos rastreados): fica guardado na máscara e é somado na hora de desenhar, em todos os
// caminhos (prévia, placa de vídeo, 3D e exportação), porque mora no contorno que `pathPolygon` entrega.
//
// O lugar do ajuste é um lugar DO CONTORNO, não da tela: `at` = número do ponto mais a fração do lado até o seguinte
// (5,4 = 40% do lado que vai do ponto 5 ao 6). Na forma animada (rotoscopia, borda seguida quadro a quadro), o ajuste
// anda junto com aquele pedaço da borda quando a pessoa vira a cabeça. Ele vale num trecho do tempo (from/to, em
// segundos do clipe, com entrada e saída suaves) ou no clipe todo.
//
// Puro (sem DOM).

/** Um ajuste local da borda, como fica guardado na máscara. */
export interface EdgeEdit {
  id: string;
  /** Lugar no contorno: o ponto (0 = o 1º) mais a fração do lado até o seguinte. */
  at: number;
  /** Meia largura do trecho com a força cheia, ao longo do contorno (px, ver `px`). */
  span: number;
  /** Faixa (px) em que a força cai até zero, de cada lado do trecho. */
  blend: number;
  /** Quanto a borda anda (px, ver `px`): positivo cresce a máscara, negativo encolhe. */
  push: number;
  /** Borda suave a mais só neste trecho (px), dividida igual para os dois lados da borda. */
  soft: number;
  /** De quando a quando vale (s do clipe). Sem os dois: o clipe todo. */
  from?: number;
  to?: number;
  /** Entrada antes de `from` e saída depois de `to` (s). */
  fade?: number;
  /**
   * 'final' (desde 21/dez/2026): span, blend, push e soft são px do VÍDEO FINAL (o desenho divide pelo Tamanho do
   * clipe, como a borda da pessoa). Sem o campo (traços de antes): px do plano da camada, que o zoom multiplica.
   */
  px?: 'final';
}

/** O ajuste num instante: a força já multiplicada pela entrada/saída no tempo. */
export interface EdgeEditNow {
  at: number;
  span: number;
  blend: number;
  push: number;
  soft: number;
}

export const EDGE_EDIT_MAX = 64;
export const EDGE_PUSH_MAX = 40;
export const EDGE_SOFT_MAX = 20;
export const EDGE_SPAN_MAX = 4000;
export const EDGE_BLEND_MIN = 0.5;
export const EDGE_BLEND_MAX = 400;
/** Lado máximo (px do plano) das retas do contorno onde há ajuste: o empurrão fica liso, sem "dentes". */
const MAX_SEG = 2;

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Lê um ajuste guardado (ou mandado); null: não é um ajuste. `n` é o número de pontos da máscara. */
export function readEdgeEdit(raw: unknown, n: number, fallbackId: string): EdgeEdit | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!fin(r.at) || n < 3) return null;
  const push = fin(r.push) ? clamp(r.push, -EDGE_PUSH_MAX, EDGE_PUSH_MAX) : 0;
  const soft = fin(r.soft) ? clamp(r.soft, 0, EDGE_SOFT_MAX) : 0;
  if (!push && !soft) return null;
  const at = ((r.at % n) + n) % n;
  const out: EdgeEdit = {
    id: typeof r.id === 'string' && r.id ? r.id : fallbackId,
    at: r3(at),
    span: r3(fin(r.span) ? clamp(r.span, 0, EDGE_SPAN_MAX) : 10),
    blend: r3(fin(r.blend) ? clamp(r.blend, EDGE_BLEND_MIN, EDGE_BLEND_MAX) : 8),
    push: r3(push),
    soft: r3(soft),
  };
  if (fin(r.from) && fin(r.to) && r.to >= r.from) {
    out.from = r3(Math.max(0, r.from));
    out.to = r3(Math.max(out.from, r.to));
    if (fin(r.fade) && r.fade > 0) out.fade = r3(Math.min(10, r.fade));
  }
  if (r.px === 'final') out.px = 'final';
  return out;
}

/** O ajuste em px do plano (o que o desenho usa), com `k` = px do vídeo final por px do plano (o Tamanho do clipe). */
export function edgeEditInPlane<E extends Pick<EdgeEdit, 'span' | 'blend' | 'push' | 'soft' | 'px'>>(e: E, k: number): E {
  if (e.px !== 'final' || !(k > 0) || k === 1) return e;
  return { ...e, span: e.span / k, blend: e.blend / k, push: e.push / k, soft: e.soft / k };
}

/** Um ajuste antigo (px do plano) passado para px do vídeo final sem mudar o que aparece com o Tamanho `k`. */
export function edgeEditToFinal(e: EdgeEdit, k: number): EdgeEdit {
  if (e.px === 'final') return e;
  const kk = k > 0 ? k : 1;
  return { ...e, span: r3(e.span * kk), blend: r3(e.blend * kk), push: r3(e.push * kk), soft: r3(e.soft * kk), px: 'final' };
}

/** Os ajustes guardados de uma máscara de `n` pontos (os que não valem saem). */
export function readEdgeEdits(raw: unknown, n: number): EdgeEdit[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: EdgeEdit[] = [];
  raw.forEach((e, i) => {
    const ed = readEdgeEdit(e, n, `borda${i + 1}`);
    if (!ed || seen.has(ed.id) || out.length >= EDGE_EDIT_MAX) return;
    seen.add(ed.id);
    out.push(ed);
  });
  return out;
}

/** Quanto do ajuste vale no instante `local` (s do clipe): 1 dentro do trecho, caindo na entrada e na saída. */
export function edgeEditWeight(e: Pick<EdgeEdit, 'from' | 'to' | 'fade'>, local: number): number {
  if (e.from === undefined || e.to === undefined) return 1;
  // Meio quadro de folga: o quadro que cai em cima do "até" ainda conta.
  const eps = 1e-4;
  if (local >= e.from - eps && local <= e.to + eps) return 1;
  const fade = e.fade ?? 0;
  if (fade <= 0) return 0;
  const d = local < e.from ? e.from - local : local - e.to;
  if (d >= fade) return 0;
  const u = 1 - d / fade;
  return u * u * (3 - 2 * u);
}

/**
 * Os ajustes que valem no instante `local`, com a força do instante, em px do plano. `k` = px do vídeo final por px do
 * plano nesse instante (o Tamanho do clipe): divide os ajustes guardados em px do vídeo final.
 */
export function edgeEditsAt(edits: readonly EdgeEdit[] | undefined, local: number, k = 1): EdgeEditNow[] {
  if (!edits?.length) return [];
  const out: EdgeEditNow[] = [];
  for (const e0 of edits) {
    const w = edgeEditWeight(e0, local);
    if (w <= 0) continue;
    const e = edgeEditInPlane(e0, k);
    out.push({ at: e.at, span: e.span, blend: e.blend, push: e.push * w, soft: e.soft * w });
  }
  return out;
}

/** A força (0 a 1) a `d` px do meio do ajuste, ao longo do contorno. */
export function edgeFalloff(d: number, span: number, blend: number): number {
  if (d <= span) return 1;
  const b = Math.max(EDGE_BLEND_MIN, blend);
  if (d >= span + b) return 0;
  const u = 1 - (d - span) / b;
  return u * u * (3 - 2 * u);
}

/**
 * Aplica os ajustes no contorno já achatado `poly` ([x0, y0, ...], px do plano), em que `params[k]` diz o lugar de
 * cada vértice no contorno (número do ponto + fração, crescendo de 0 até menos que `n`). Devolve o contorno novo (com
 * retas de no máximo MAX_SEG px, para o empurrão ficar liso) e a borda suave a mais de cada vértice (null: nenhuma).
 */
export function applyEdgeEdits(poly: number[], params: number[], n: number, edits: readonly EdgeEditNow[]): { poly: number[]; soft: Float32Array | null } {
  const m0 = poly.length / 2;
  if (!edits.length || m0 < 3 || params.length !== m0) return { poly, soft: null };
  // 1) Retas curtas (com o lugar no contorno interpolado).
  const xs: number[] = [];
  const ys: number[] = [];
  const ps: number[] = [];
  for (let k = 0; k < m0; k++) {
    const ax = poly[k * 2];
    const ay = poly[k * 2 + 1];
    const kn = (k + 1) % m0;
    const bx = poly[kn * 2];
    const by = poly[kn * 2 + 1];
    const pa = params[k];
    // A volta para o 1º vértice termina no lugar n (= 0 de novo).
    const pb = kn === 0 ? n : params[kn];
    const len = Math.hypot(bx - ax, by - ay);
    const steps = Math.max(1, Math.ceil(len / MAX_SEG));
    for (let s = 0; s < steps; s++) {
      const u = s / steps;
      xs.push(ax + (bx - ax) * u);
      ys.push(ay + (by - ay) * u);
      ps.push(pa + (pb - pa) * u);
    }
  }
  const m = xs.length;
  // 2) Comprimento ao longo do contorno até cada vértice.
  const cum = new Float64Array(m + 1);
  for (let k = 0; k < m; k++) {
    const kn = (k + 1) % m;
    cum[k + 1] = cum[k] + Math.hypot(xs[kn] - xs[k], ys[kn] - ys[k]);
  }
  const L = cum[m];
  if (!(L > 0)) return { poly, soft: null };
  /** O comprimento ao longo do contorno até o lugar `at`. */
  const arcOf = (at: number): number => {
    const a = ((at % n) + n) % n;
    // Os lugares crescem com k: busca binária do último vértice com lugar ≤ a.
    let lo = 0;
    let hi = m - 1;
    if (a < ps[0]) return 0;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (ps[mid] <= a) lo = mid;
      else hi = mid - 1;
    }
    const pa = ps[lo];
    const pb = lo + 1 < m ? ps[lo + 1] : n;
    const u = pb > pa ? (a - pa) / (pb - pa) : 0;
    return cum[lo] + (cum[lo + 1] - cum[lo]) * u;
  };
  const centers = edits.map((e) => arcOf(e.at));
  // 3) Normal para fora em cada vértice (a média das duas retas vizinhas), pelo sentido em que o contorno anda.
  let area = 0;
  for (let k = 0; k < m; k++) {
    const kn = (k + 1) % m;
    area += xs[k] * ys[kn] - xs[kn] * ys[k];
  }
  const sign = area >= 0 ? 1 : -1;
  const out: number[] = new Array(m * 2);
  const soft = new Float32Array(m);
  let anySoft = false;
  const EPS = 1e-9;
  for (let k = 0; k < m; k++) {
    let push = 0;
    let sf = 0;
    for (let e = 0; e < edits.length; e++) {
      const ed = edits[e];
      let d = Math.abs(cum[k] - centers[e]);
      d = Math.min(d, L - d);
      const w = edgeFalloff(d, ed.span, ed.blend);
      if (w <= 0) continue;
      push += ed.push * w;
      sf = Math.max(sf, ed.soft * w);
    }
    push = clamp(push, -EDGE_PUSH_MAX, EDGE_PUSH_MAX);
    if (sf > 0) {
      soft[k] = sf;
      anySoft = true;
    }
    if (Math.abs(push) < EPS) {
      out[k * 2] = xs[k];
      out[k * 2 + 1] = ys[k];
      continue;
    }
    const kp = (k + m - 1) % m;
    const kn = (k + 1) % m;
    let nx = 0;
    let ny = 0;
    for (const [a, b] of [
      [kp, k],
      [k, kn],
    ]) {
      const dx = xs[b] - xs[a];
      const dy = ys[b] - ys[a];
      const l = Math.hypot(dx, dy);
      if (l < EPS) continue;
      nx += (sign * dy) / l;
      ny += (-sign * dx) / l;
    }
    const nl = Math.hypot(nx, ny);
    if (nl < EPS) {
      out[k * 2] = xs[k];
      out[k * 2 + 1] = ys[k];
      continue;
    }
    out[k * 2] = xs[k] + (nx / nl) * push;
    out[k * 2 + 1] = ys[k] + (ny / nl) * push;
  }
  return { poly: out, soft: anySoft ? soft : null };
}

// ---------- quando os pontos da máscara mudam ----------

/** O lugar `at` depois de entrar um ponto novo na fração `f` do lado do ponto `after` (numa máscara de `n` pontos). */
export function remapAtInsert(at: number, after: number, f: number, n: number): number {
  const a = ((at % n) + n) % n;
  const side = Math.floor(a);
  const u = a - side;
  if (side < after) return a;
  if (side > after) return a + 1;
  const ff = clamp(f, 1e-3, 1 - 1e-3);
  return u < ff ? after + u / ff : after + 1 + (u - ff) / (1 - ff);
}

/** O lugar `at` depois de sair o ponto `j` (numa máscara de `n` pontos, que fica com n − 1). */
export function remapAtRemove(at: number, j: number, n: number): number {
  const a = ((at % n) + n) % n;
  const n1 = n - 1;
  const prev = (j + n - 1) % n;
  const side = Math.floor(a);
  const u = a - side;
  const idx = (s: number) => (s < j ? s : s - 1);
  // Os dois lados que encostavam no ponto que saiu (prev → j e j → j+1) viram um lado só, cada um com metade dele.
  const out = side === prev ? idx(prev) + u / 2 : side === j ? idx(prev) + 0.5 + u / 2 : idx(side) + u;
  return ((out % n1) + n1) % n1;
}

/** Os ajustes com o lugar trocado por `map` (o que sair do contorno some). */
export function remapEdgeEdits(edits: readonly EdgeEdit[] | undefined, map: (at: number) => number): EdgeEdit[] | undefined {
  if (!edits?.length) return undefined;
  return edits.map((e) => ({ ...e, at: r3(map(e.at)) }));
}

/**
 * Os ajustes depois de o tempo do clipe mudar (aparar, dividir, velocidade, apagar trecho): `map` leva um instante do
 * clipe de antes para o de agora (null: o instante saiu). Os do clipe todo continuam do clipe todo; um trecho que
 * saiu inteiro faz o ajuste sair. `dur` é a duração nova.
 */
export function retimeEdgeEdits(edits: readonly EdgeEdit[] | undefined, dur: number, map: (t: number) => number | null): EdgeEdit[] | undefined {
  if (!edits?.length) return edits ? [] : undefined;
  const out: EdgeEdit[] = [];
  for (const e of edits) {
    if (e.from === undefined || e.to === undefined) {
      out.push(e);
      continue;
    }
    const a = map(e.from);
    const b = map(e.to);
    if (a === null && b === null) continue;
    const from = clamp(a ?? 0, 0, dur);
    const to = clamp(b ?? dur, 0, dur);
    if (to < from || (to === from && (from <= 0 || from >= dur) && !(e.from === e.to))) continue;
    out.push({ ...e, from: r3(from), to: r3(to) });
  }
  return out;
}
