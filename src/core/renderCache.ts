// Cache de render da prévia: que trechos da linha do tempo são pesados demais
// para a prévia tocar ao vivo, e a chave de cada trecho (o que ele mostra e
// toca). Um trecho renderizado vira um MP4 leve na pasta dos proxies; a prévia
// toca esse arquivo no lugar de compor os quadros. Mudou qualquer coisa que
// aparece no trecho, a chave muda e ele volta a ser composto ao vivo.
//
// Puro (sem DOM nem disco): a interface e o processo principal só executam.

import { type Clip, type Keyframe, type MediaItem, type Project, is3D } from './model';
import { DUCK_ATTACK, DUCK_HOLD, DUCK_RELEASE, voiceClips } from './audio/plan';

/** A suavização na chave: a curva própria entra com os números (as outras ficam como eram, sem invalidar o cache). */
const easeKey = (kf: Keyframe): string => (kf.ease === 'custom' && kf.curve ? `custom:${kf.curve.map(r6).join(',')}` : kf.ease);
import { transitionSpans, visualExtent } from './transitions';

/** Muda quando o jeito de renderizar muda: os arquivos antigos deixam de valer. */
export const RENDER_CACHE_VERSION = 1;

/** Pedaço máximo (s) para julgar um trecho longo sem mudar de clipe (um tropeço não marca o vídeo inteiro). */
export const PIECE_SECONDS = 4;

/**
 * Acima disto, o trecho é pesado. A unidade é "um vídeo 1080p a 30 fps" no
 * notebook de referência (Core i5-1235U, Iris Xe): até ~2 a prévia acompanha.
 */
export const HEAVY_COST = 2.2;

/** Tamanho do quadro que o decodificador entrega para a prévia (o proxy, quando há). */
export type DecodeSize = (m: MediaItem) => { width: number; height: number };

export interface Piece {
  start: number;
  end: number;
  cost: number;
  /** Por que pesa (em português, para a dica do trecho). */
  reasons: string[];
  key: string;
}

export interface HeavyRange {
  start: number;
  end: number;
  /** O maior custo entre os pedaços do trecho. */
  cost: number;
  reasons: string[];
  /** Chave do trecho inteiro: nome do arquivo renderizado. */
  key: string;
  /** Pedaços (chaves) que formam o trecho. */
  pieces: string[];
}

const EPS = 1e-6;
const r6 = (n: number) => Math.round(n * 1e6) / 1e6;
const FULL_HD = 1920 * 1080;

function animated(c: Clip): boolean {
  return Object.values(c.props).some((p) => p.keyframes.length > 0);
}

function visibleTracks(p: Project): Set<string> {
  return new Set(p.tracks.filter((t) => !t.hidden).map((t) => t.id));
}

/** Clipes visíveis que aparecem em algum instante de [a, b) (um vídeo de transição aparece também na metade dela fora dele). */
function clipsIn(p: Project, a: number, b: number, visible = visibleTracks(p)): Clip[] {
  const out: Clip[] = [];
  const spans = transitionSpans(p).length > 0;
  for (const tr of p.tracks) {
    if (!visible.has(tr.id)) continue;
    for (const c of p.clips) {
      if (c.trackId !== tr.id) continue;
      const [s, e] = spans && c.kind === 'video' ? visualExtent(p, c) : [c.start, c.start + c.duration];
      if (s < b - EPS && e > a + EPS) out.push(c);
    }
  }
  return out;
}

/**
 * Custo de mostrar os clipes de um instante. O que pesa na prévia: decodificar
 * vídeo (proporcional aos pixels do quadro decodificado), mais de um vídeo ao
 * mesmo tempo, e texto com sombra (o desfoque da sombra é refeito a cada quadro).
 */
export function costOf(p: Project, clips: Clip[], decode: DecodeSize): { cost: number; reasons: string[] } {
  const media = new Map(p.media.map((m) => [m.id, m]));
  let cost = 0;
  let videos = 0;
  let bigVideo = false;
  let shadows = 0;
  let layers3d = 0;
  for (const c of clips) {
    if (c.kind === 'video') {
      const m = media.get(c.mediaId);
      if (!m) continue;
      videos++;
      const f = decode(m);
      const px = Math.max(1, f.width * f.height);
      cost += Math.max(0.25, px / FULL_HD);
      if (px > FULL_HD * 1.5) bigVideo = true;
      if (videos > 1) cost += 0.3;
      if (animated(c) || c.props.scale?.value !== 1 || (c.props.opacity?.value ?? 1) < 1) cost += 0.1;
    } else if (c.kind === 'title' || c.kind === 'caption') {
      cost += 0.05;
      if (c.style.shadow) {
        cost += 0.15;
        shadows++;
      }
      if (animated(c)) cost += 0.05;
    } else if (c.kind === 'image' || c.kind === 'shape') {
      cost += c.kind === 'image' ? 0.08 : 0.03;
      if (animated(c)) cost += 0.05;
    }
    // Máscara: a camada passa por um quadro à parte (e a imagem da máscara é refeita a cada quadro quando anda).
    if ('mask' in c && c.mask) cost += 0.1 + (Object.entries(c.props).some(([k, v]) => k.startsWith('mask') && v.keyframes.length) ? 0.1 : 0);
    // Espaço 3D: a cena é desenhada pela placa de vídeo à parte e volta como imagem; volume (texto e forma 3D) pesa mais.
    if (is3D(c)) {
      layers3d++;
      if ((c.kind === 'title' || c.kind === 'shape') && (c.solid?.depth ?? 0) > 0) cost += 0.15;
    }
  }
  if (layers3d) cost += 0.3;
  // Transição com os dois lados no trecho: dois quadros fora da tela e o shader da mistura.
  const ids = new Set(clips.map((c) => c.id));
  const trans = transitionSpans(p).filter((sp) => ids.has(sp.a.id) && ids.has(sp.b.id)).length;
  cost += 0.3 * trans;
  cost *= p.settings.fps / 30;
  const reasons: string[] = [];
  if (bigVideo) reasons.push('vídeo maior que Full HD sem cópia leve');
  if (trans) reasons.push(trans > 1 ? `${trans} transições` : 'transição');
  if (videos > 1) reasons.push(`${videos} vídeos ao mesmo tempo`);
  if (shadows > 2) reasons.push(`${shadows} textos com sombra`);
  if (layers3d) reasons.push(layers3d > 1 ? `${layers3d} camadas 3D` : 'camada 3D');
  return { cost: r6(cost), reasons };
}

/**
 * Pedaços da linha do tempo em que os clipes à vista não mudam, cortados em no
 * máximo PIECE_SECONDS. Cada um com custo e chave.
 */
export function pieces(p: Project, decode: DecodeSize, end = projectEnd(p)): Piece[] {
  if (end <= EPS) return [];
  const visible = visibleTracks(p);
  const cuts = new Set<number>([0, r6(end)]);
  for (const c of p.clips) {
    if (!visible.has(c.trackId)) continue;
    for (const t of [c.start, c.start + c.duration]) if (t > EPS && t < end - EPS) cuts.add(r6(t));
  }
  // A janela de cada transição é um pedaço à parte (os dois vídeos aparecem só nela).
  for (const sp of transitionSpans(p)) for (const t of [sp.t0, sp.t1]) if (t > EPS && t < end - EPS) cuts.add(r6(t));
  const sorted = [...cuts].sort((a, b) => a - b);
  const out: Piece[] = [];
  for (let i = 0; i + 1 < sorted.length; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (b - a < EPS) continue;
    const clips = clipsIn(p, a, b, visible);
    const { cost, reasons } = costOf(p, clips, decode);
    const n = Math.max(1, Math.ceil((b - a) / PIECE_SECONDS - EPS));
    for (let k = 0; k < n; k++) {
      const s = r6(a + ((b - a) * k) / n);
      const e = r6(a + ((b - a) * (k + 1)) / n);
      out.push({ start: s, end: e, cost, reasons, key: rangeKey(p, s, e) });
    }
  }
  return out;
}

function projectEnd(p: Project): number {
  return p.clips.reduce((m, c) => Math.max(m, c.start + c.duration), 0);
}

/**
 * Trechos pesados: pedaços seguidos acima de HEAVY_COST ou em que a prévia
 * tocando não acompanhou (`slow`, chaves de pedaço medidas nesta sessão).
 */
export function heavyRanges(p: Project, decode: DecodeSize, slow: ReadonlySet<string> = new Set()): HeavyRange[] {
  const out: HeavyRange[] = [];
  let cur: HeavyRange | null = null;
  for (const pc of pieces(p, decode)) {
    const measured = slow.has(pc.key);
    if (pc.cost <= HEAVY_COST && !measured) {
      cur = null;
      continue;
    }
    const reasons = measured && !pc.reasons.length ? ['a prévia não acompanhou aqui'] : pc.reasons;
    if (cur && Math.abs(cur.end - pc.start) < EPS) {
      cur.end = pc.end;
      cur.cost = Math.max(cur.cost, pc.cost);
      for (const r of reasons) if (!cur.reasons.includes(r)) cur.reasons.push(r);
      cur.pieces.push(pc.key);
    } else {
      cur = { start: pc.start, end: pc.end, cost: pc.cost, reasons: [...reasons], key: '', pieces: [pc.key] };
      out.push(cur);
    }
  }
  for (const r of out) r.key = rangeKey(p, r.start, r.end);
  return out;
}

/** O pedaço que contém o instante `t` (para marcar onde a prévia tropeçou). */
export function pieceAt(list: readonly Piece[], t: number): Piece | undefined {
  return list.find((pc) => t >= pc.start - EPS && t < pc.end - EPS);
}

/**
 * Tudo o que aparece e toca em [a, b), com os tempos contados a partir de `a`:
 * dois trechos iguais em lugares diferentes da linha do tempo têm a mesma chave
 * (empurrar o trecho com um corte antes dele não obriga a renderizar de novo).
 */
export function rangeSignature(p: Project, a: number, b: number): string {
  const media = new Map(p.media.map((m) => [m.id, m]));
  const trackIndex = new Map(p.tracks.map((t, i) => [t.id, i]));
  const hiddenVideo = !!p.tracks.find((t) => t.kind === 'video')?.hidden;
  const visible = visibleTracks(p);
  const trOut = new Map(transitionSpans(p).map((sp) => [sp.a.id, [sp.type, r6(sp.duration), sp.direction]]));
  // Vídeo de faixa oculta não aparece, mas o som segue as regras da exportação: entra só se a faixa de vídeo está visível.
  const clips = clipsIn(p, a, b, visible).map((c) => {
    const props = Object.fromEntries(
      Object.entries(c.props)
        .sort(([x], [y]) => (x < y ? -1 : 1))
        .map(([k, v]) => [k, [r6(v.value), v.keyframes.map((kf) => [r6(kf.t), r6(kf.v), easeKey(kf)])]]),
    );
    // Tela Motion 3D: o 3D ligado, a camada seguida (com as propriedades dela, que movem esta) e o volume.
    const par = parentChain(p, c);
    const base = {
      k: c.kind,
      tr: trackIndex.get(c.trackId),
      s: r6(c.start - a),
      d: r6(c.duration),
      props,
      ...('threeD' in c && c.threeD ? { d3: 1 } : {}),
      ...(par.length ? { par } : {}),
      // A máscara: a forma e o inverter (os números dela já estão nas props).
      ...('mask' in c && c.mask ? { mk: c.mask } : {}),
    };
    if (c.kind === 'image') {
      const m = media.get(c.mediaId);
      return { ...base, m: m ? [m.path, m.width, m.height] : null };
    }
    if (c.kind === 'shape') return { ...base, shape: c.shape, ...(c.solid ? { solid: c.solid } : {}) };
    if (c.kind === 'camera') return base;
    if (c.kind === 'video' || c.kind === 'audio') {
      const m = media.get(c.mediaId);
      // A cor que não é número animável (curvas e look) também muda o trecho; o id de uma LUT importada nunca muda de conteúdo.
      const col = c.kind === 'video' && c.color ? { col: c.color } : {};
      // A transição da emenda do fim (o tipo, a duração que vale e a direção) muda o trecho em volta do corte.
      const tr = trOut.get(c.id);
      if (tr) Object.assign(col, { tr });
      // O quadro parado mostra sempre o mesmo quadro (e não tem som).
      if (c.kind === 'video' && c.freeze) Object.assign(col, { fz: 1 });
      // A velocidade muda que quadro (e que som) aparece em cada instante do trecho.
      if (c.speed && c.speed !== 1) Object.assign(col, { sp: c.speed });
      return { ...base, in: r6(c.in), m: m ? [m.path, r6(m.duration), m.width, m.height, m.hasAudio] : null, fd: [r6(c.fadeIn), r6(c.fadeOut)], mute: c.muted, ...col };
    }
    // O contador (o número está nas props) e a âncora mudam o desenho do título.
    const extra = c.kind === 'title' ? { ...(c.solid ? { solid: c.solid } : {}), ...(c.counter ? { ct: c.counter } : {}), ...(c.anchor ? { an: c.anchor } : {}) } : {};
    return { ...base, text: c.text, style: c.style, ...extra };
  });
  // Música abaixando: depende da fala um pouco antes e depois do trecho.
  let dk: unknown = null;
  const duck = p.audio?.duck;
  if (duck?.on && clips.some((c) => c.k === 'audio')) {
    const pad = DUCK_HOLD + DUCK_ATTACK + DUCK_RELEASE;
    dk = [
      r6(duck.depthDb),
      voiceClips(p)
        .filter((c) => c.start < b + pad && c.start + c.duration > a - pad)
        .map((c) => [media.get(c.mediaId)?.path, r6(c.start - a), r6(c.in), r6(c.duration), c.speed ?? 1]),
    ];
  }
  const { width, height, fps } = p.settings;
  return JSON.stringify({ v: RENDER_CACHE_VERSION, w: width, h: height, fps: r6(fps), len: r6(b - a), hv: hiddenVideo, clips, ...(dk ? { dk } : {}) });
}

/** As propriedades das camadas que `c` segue (a corrente toda): mexer na seguida muda esta, mesmo fora do trecho. */
function parentChain(p: Project, c: Clip): unknown[] {
  const out: unknown[] = [];
  const seen = new Set([c.id]);
  let id = (c as { parentId?: string }).parentId;
  while (id && !seen.has(id)) {
    seen.add(id);
    const par = p.clips.find((x) => x.id === id);
    if (!par) break;
    out.push([
      par.kind,
      'threeD' in par && par.threeD ? 1 : 0,
      r6(par.start),
      Object.entries(par.props)
        .sort(([x], [y]) => (x < y ? -1 : 1))
        .map(([k, v]) => [k, r6(v.value), v.keyframes.map((kf) => [r6(kf.t), r6(kf.v), easeKey(kf)])]),
    ]);
    id = (par as { parentId?: string }).parentId;
  }
  return out;
}

/** Hash de 64 bits (cyrb53 duas vezes, com sementes diferentes), em hexadecimal: nome de arquivo estável. */
export function hash64(s: string): string {
  const h = (seed: number) => {
    let h1 = 0xdeadbeef ^ seed;
    let h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < s.length; i++) {
      const ch = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
  };
  return h(1) + h(2);
}

export function rangeKey(p: Project, a: number, b: number): string {
  return hash64(rangeSignature(p, a, b));
}

/** Nome do arquivo de um trecho renderizado (na pasta dos proxies, junto do teto de 10 GB). */
export const renderFileName = (key: string) => `render-${key}.mp4`;
export const isRenderKey = (k: unknown): k is string => typeof k === 'string' && /^[0-9a-f]{32}$/.test(k);

/**
 * Tamanho do vídeo renderizado: o do projeto reduzido até o lado maior caber em
 * 960 (a prévia tocando mostra no máximo isso no notebook), par, para o H.264.
 */
export function renderSize(width: number, height: number): { width: number; height: number } {
  const k = Math.min(1, 960 / Math.max(width, height));
  const even = (n: number) => Math.max(2, Math.round((n * k) / 2) * 2);
  return { width: even(width), height: even(height) };
}

/** Taxa de bits do vídeo renderizado: leve para tocar, sem artefato visível na prévia. */
export const RENDER_BITRATE = 4_000_000;

/** Trecho pronto que contém `t` (o arquivo dele existe). */
export function readyRangeAt<T extends { start: number; end: number }>(ranges: readonly T[], t: number): T | undefined {
  return ranges.find((r) => t >= r.start - EPS && t < r.end - EPS);
}

