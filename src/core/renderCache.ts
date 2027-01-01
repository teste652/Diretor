// Cache de render da prévia: que trechos da linha do tempo são pesados demais
// para a prévia tocar ao vivo, e a chave de cada trecho (o que ele mostra e
// toca). Um trecho renderizado vira um MP4 leve na pasta dos proxies; a prévia
// toca esse arquivo no lugar de compor os quadros. Mudou qualquer coisa que
// aparece no trecho, a chave muda e ele volta a ser composto ao vivo.
//
// Puro (sem DOM nem disco): a interface e o processo principal só executam.

import { fileKey, fileRevs } from './fileRev';
import { levelPath } from './stack';
import { type Clip, type Keyframe, type MediaItem, type Project, type TitleClip, is3D } from './model';
import { DUCK_ATTACK, DUCK_HOLD, DUCK_RELEASE, voiceClips } from './audio/plan';

/** A suavização na chave: a curva própria entra com os números (as outras ficam como eram, sem invalidar o cache). */
const easeKey = (kf: Keyframe): string => (kf.ease === 'custom' && kf.curve ? `custom:${kf.curve.map(r6).join(',')}` : kf.ease) + (kf.even ? '+even' : '');
import { comparePlaces, drawPlaces, type TransitionSpan, transitionSpans, visualExtent } from './transitions';
import { shapeMoves } from './backgrounds';
import { needsBackdrop } from './textFx';
import { hasMorphs, morphStart } from './morph';
import { CUTOUT_VERSION } from './cutout';
import { ERASE_VERSION } from './erase';
import { glueKey } from './glue';
import { groupOf, pinKey } from './attach';
import { hasWaves, waveRoles } from './waves';
import { isKeyboard, keyboardKey } from './keyboard';
import { type FollowIndex, followIndex, followKey, follows } from './follow';
import { isLinked, linkKey } from './link';
import { type EffectSpec, shineOf } from './effects';

/** Brilho de metal: os pixels do quadro são lidos, a cor é escolhida e a faixa pintada na CPU (bem mais pesado). */
const SHINE_COST = 2;
const isShine = (spec: EffectSpec | undefined): boolean => !!spec && !!shineOf(spec);

/** Muda quando o jeito de renderizar muda: os arquivos antigos deixam de valer. */
export const RENDER_CACHE_VERSION = 4;

/** Pedaço máximo (s) para julgar um trecho longo sem mudar de clipe (um tropeço não marca o vídeo inteiro). */
export const PIECE_SECONDS = 4;

/** Trecho leve mais curto que isto (s) entre dois pesados entra no preparo junto (trocar de um para o outro aparecia). */
const LIGHT_GAP = 1;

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
  /** Marca barata do pedaço (as camadas dele e onde cada uma está), para lembrar onde a prévia tropeçou. */
  mark: string;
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
  /** Os mesmos pedaços, com onde cada um fica: o preparo é feito pedaço por pedaço. */
  parts: PiecePart[];
}

/** Um pedaço (até PIECE_SECONDS) de um trecho pesado: um arquivo renderizado. */
export interface PiecePart {
  key: string;
  start: number;
  end: number;
  /** Alguma camada tem Rastro ao andar: sai primeiro a versão rápida (sem ele, até 30 quadros por segundo). */
  trail?: boolean;
}

/** O arquivo da versão rápida de um pedaço, ao lado do completo. */
export const quickKey = (key: string): string => hash64(`rapida ${key}`);
/** Quadros por segundo da versão rápida: metade dos do projeto acima de 30. */
export const quickFps = (fps: number): number => (fps > 30 ? fps / 2 : fps);

const EPS = 1e-6;
const r6 = (n: number) => Math.round(n * 1e6) / 1e6;
const FULL_HD = 1920 * 1080;

/** Guardado por clipe (cada edição gera um novo): os pedaços perguntam isto milhares de vezes. */
const moving = new WeakMap<Clip, boolean>();
function animated(c: Clip): boolean {
  let v = moving.get(c);
  if (v === undefined) moving.set(c, (v = Object.values(c.props).some((p) => p.keyframes.length > 0)));
  return v;
}

/**
 * O que os pedaços e as chaves usam do projeto, montado uma vez por projeto (os projetos não mudam depois de criados:
 * cada edição gera um novo). Antes, cada pedaço refazia isso, e cada chave percorria faixas × clipes: com centenas de
 * legendas, a linha do tempo levava dezenas de milissegundos a cada mudança só para achar os trechos pesados.
 */
interface ProjectIndex {
  /** As marcas dos arquivos trocados no disco quando isto foi montado (elas entram nas chaves). */
  revs: number;
  visible: Set<string>;
  media: Map<string, MediaItem>;
  trackIndex: Map<string, number>;
  hiddenVideo: boolean;
  spans: TransitionSpan[];
  trOut: Map<string, unknown[]>;
  /** Clipes das faixas visíveis na ordem da chave (faixa por faixa, e na ordem do projeto), com onde aparecem. */
  order: { c: Clip; s: number; e: number }[];
  /** O texto de cada clipe na chave, antes e depois do número que diz onde ele começa no trecho (null: depende mais do trecho; ver clipKey). */
  sig: Map<string, readonly [string, string] | null>;
  pathOf: ReturnType<typeof levelPath>;
  waves: boolean;
  morphs: boolean;
  /** Só com uma forma que dobra com a junta de um personagem. */
  bends: FollowIndex | null;
  /** As frases que nascem de cada título (Virar a próxima frase). */
  next: Map<string, TitleClip[]>;
}

const indexes = new WeakMap<Project, ProjectIndex>();

function indexOf(p: Project): ProjectIndex {
  const hit = indexes.get(p);
  if (hit?.revs === fileRevs()) return hit;
  const visible = new Set(p.tracks.filter((t) => !t.hidden).map((t) => t.id));
  const spans = transitionSpans(p);
  const byTrack = new Map<string, Clip[]>();
  for (const c of p.clips) {
    const list = byTrack.get(c.trackId);
    if (list) list.push(c);
    else byTrack.set(c.trackId, [c]);
  }
  const order: ProjectIndex['order'] = [];
  for (const tr of p.tracks) {
    if (!visible.has(tr.id)) continue;
    for (const c of byTrack.get(tr.id) ?? []) {
      const [s, e] = spans.length > 0 && c.kind === 'video' ? visualExtent(p, c) : [c.start, c.start + c.duration];
      order.push({ c, s, e });
    }
  }
  // A faixa Efeitos veio depois dos trechos já renderizados: ela fica entre as vizinhas (meio número) sem mudar o
  // número das outras, e as chaves de antes continuam valendo.
  const trackIndex = new Map<string, number>();
  let n = 0;
  // A faixa Áudio (som separado dos vídeos) e a Efeitos de som também vieram depois: o mesmo meio número. A Sons, um
  // número só dela: o mesmo som ali não abaixa na fala nem passa pela limpeza da voz.
  for (const t of p.tracks) trackIndex.set(t.id, t.kind === 'effects' || t.kind === 'voice' || t.kind === 'sfx' ? n - 0.5 : t.kind === 'sounds' ? n - 0.25 : n++);
  const ix: ProjectIndex = {
    revs: fileRevs(),
    visible,
    media: new Map(p.media.map((m) => [m.id, m])),
    trackIndex,
    hiddenVideo: !!p.tracks.find((t) => t.kind === 'video')?.hidden,
    spans,
    trOut: new Map(spans.map((sp) => [sp.a.id, [sp.type, r6(sp.duration), sp.direction]])),
    order,
    sig: new Map(),
    pathOf: levelPath(p),
    waves: hasWaves(p),
    morphs: hasMorphs(p),
    bends: p.clips.some(follows) ? followIndex(p) : null,
    next: new Map(),
  };
  if (ix.morphs)
    for (const x of p.clips) {
      if (x.kind !== 'title' || !x.morph?.from) continue;
      const list = ix.next.get(x.morph.from);
      if (list) list.push(x);
      else ix.next.set(x.morph.from, [x]);
    }
  indexes.set(p, ix);
  return ix;
}

/** Clipes visíveis que aparecem em algum instante de [a, b) (um vídeo de transição aparece também na metade dela fora dele). */
function clipsIn(ix: ProjectIndex, a: number, b: number): Clip[] {
  const out: Clip[] = [];
  for (const o of ix.order) if (o.s < b - EPS && o.e > a + EPS) out.push(o.c);
  return out;
}

/**
 * Custo de mostrar os clipes de um instante. O que pesa na prévia: decodificar
 * vídeo (proporcional aos pixels do quadro decodificado), mais de um vídeo ao
 * mesmo tempo, e texto com sombra (o desfoque da sombra é refeito a cada quadro).
 */
export function costOf(p: Project, clips: Clip[], decode: DecodeSize): { cost: number; reasons: string[] } {
  const ix = indexOf(p);
  const media = ix.media;
  let cost = 0;
  let videos = 0;
  let bigVideo = false;
  let shadows = 0;
  let layers3d = 0;
  let backdrop = 0;
  let effects = 0;
  let shines = 0;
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
      if (c.videoFx) {
        cost += 0.3;
        effects++;
        if (isShine(c.videoFx)) (cost += SHINE_COST), shines++;
      }
    } else if (c.kind === 'title' || c.kind === 'caption') {
      cost += 0.05;
      // Efeitos de texto: a imagem do texto é refeita a cada quadro; vidro, vazado e negativo desenham o quadro sem a placa.
      if (c.textFx) cost += 0.1;
      // Neon: os halos só pesam quando a imagem do texto é refeita a cada quadro.
      if (c.style.neon) cost += c.textFx || (c.props.scale?.keyframes.length ?? 0) > 0 ? 0.4 : 0.1;
      if (needsBackdrop(c.textFx)) {
        cost += 1;
        backdrop++;
      }
      if (c.style.shadow) {
        cost += 0.15;
        shadows++;
      }
      if (animated(c)) cost += 0.05;
    } else if (c.kind === 'effect') {
      // Efeito de vídeo: o quadro inteiro vai para a placa e volta (na prévia parada e na exportação).
      cost += 0.3;
      effects++;
      if (isShine(c.effect)) (cost += SHINE_COST), shines++;
    } else if (c.kind === 'image' || c.kind === 'shape') {
      cost += c.kind === 'image' ? 0.08 : 0.03;
      if (c.videoFx) {
        // Efeito dentro da camada: ela vai para um quadro à parte, passa pelo efeito e volta.
        cost += 0.3;
        effects++;
        if (isShine(c.videoFx)) (cost += SHINE_COST), shines++;
      }
      // Fundo que se mexe: a imagem da forma é refeita a cada quadro (do tamanho do quadro).
      if (c.kind === 'shape' && shapeMoves(c.shape)) cost += 0.15;
      if (c.kind === 'shape' && c.shape.glass) cost += 0.25;
      if (animated(c)) cost += 0.05;
    }
    // Máscara: a camada passa por um quadro à parte (e a imagem da máscara é refeita a cada quadro quando anda).
    if ('mask' in c && c.mask) cost += 0.1 + (Object.entries(c.props).some(([k, v]) => k.startsWith('mask') && v.keyframes.length) ? 0.1 : 0);
    // Recorte por outra camada: a outra é desenhada num quadro à parte (no recorte por luz, lida pixel a pixel).
    // Luz da cena: o fundo desfocado e os pixels da camada, sem a placa de vídeo. O desfoque só passa por um quadro à parte.
    if ('sceneLight' in c && c.sceneLight) cost += 0.5;
    if ('blur' in c && c.blur) cost += 0.2;
    if ('shadow' in c && c.shadow) cost += 0.2;
    // Desfoque de movimento: a camada é desenhada várias vezes por quadro enquanto anda. As cópias, uma vez cada.
    if ('motionBlur' in c && c.motionBlur && animated(c)) cost += 0.8;
    if ('repeat' in c && c.repeat) cost += Math.min(1, c.repeat.count * 0.02);
    if ('matte' in c && c.matte) cost += c.matte.mode === 'luma' ? 0.3 : 0.15;
    // Espaço 3D: a cena é desenhada pela placa de vídeo à parte e volta como imagem; volume (texto, forma e imagem 3D) pesa mais.
    if (is3D(c)) {
      layers3d++;
      if ((c.kind === 'title' || c.kind === 'shape' || c.kind === 'image') && (c.solid?.depth ?? 0) > 0) cost += 0.15;
    }
  }
  if (layers3d) cost += 0.3;
  // Transição com os dois lados no trecho: dois quadros fora da tela e o shader da mistura.
  const ids = new Set(clips.map((c) => c.id));
  const trans = ix.spans.filter((sp) => ids.has(sp.a.id) && ids.has(sp.b.id)).length;
  cost += 0.3 * trans;
  cost *= p.settings.fps / 30;
  const reasons: string[] = [];
  if (bigVideo) reasons.push('vídeo maior que Full HD sem cópia leve');
  if (trans) reasons.push(trans > 1 ? `${trans} transições` : 'transição');
  if (videos > 1) reasons.push(`${videos} vídeos ao mesmo tempo`);
  if (shadows > 2) reasons.push(`${shadows} textos com sombra`);
  if (layers3d) reasons.push(layers3d > 1 ? `${layers3d} camadas 3D` : 'camada 3D');
  if (effects) reasons.push(effects > 1 ? `${effects} efeitos de vídeo` : 'efeito de vídeo');
  if (shines) reasons.push('brilho de metal');
  if (backdrop) reasons.push(backdrop > 1 ? `${backdrop} textos que mostram o vídeo de trás` : 'texto que mostra o vídeo de trás');
  return { cost: r6(cost), reasons };
}

/**
 * Pedaços da linha do tempo em que os clipes à vista não mudam, cortados em no
 * máximo PIECE_SECONDS. Cada um com custo e chave. A chave é feita só quando alguém
 * a lê (a régua só precisa das dos trechos pesados).
 */
export function pieces(p: Project, decode: DecodeSize, end = projectEnd(p)): Piece[] {
  if (end <= EPS) return [];
  const ix = indexOf(p);
  const visible = ix.visible;
  const cuts = new Set<number>([0, r6(end)]);
  for (const c of p.clips) {
    if (!visible.has(c.trackId)) continue;
    for (const t of [c.start, c.start + c.duration]) if (t > EPS && t < end - EPS) cuts.add(r6(t));
  }
  // A janela de cada transição é um pedaço à parte (os dois vídeos aparecem só nela).
  for (const sp of ix.spans) for (const t of [sp.t0, sp.t1]) if (t > EPS && t < end - EPS) cuts.add(r6(t));
  const sorted = [...cuts].sort((a, b) => a - b);
  const out: Piece[] = [];
  for (let i = 0; i + 1 < sorted.length; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (b - a < EPS) continue;
    const clips = clipsIn(ix, a, b);
    const { cost, reasons } = costOf(p, clips, decode);
    const n = Math.max(1, Math.ceil((b - a) / PIECE_SECONDS - EPS));
    for (let k = 0; k < n; k++) {
      const s = r6(a + ((b - a) * k) / n);
      const e = r6(a + ((b - a) * (k + 1)) / n);
      out.push(lazyKey({ start: s, end: e, cost, reasons }, p, clips));
    }
  }
  return out;
}

/** Um pedaço com a chave e a marca feitas na primeira leitura (e guardadas). */
function lazyKey(pc: Omit<Piece, 'key' | 'mark'>, p: Project, clips: readonly Clip[]): Piece {
  let key: string | undefined;
  let mark: string | undefined;
  return Object.defineProperties(pc, {
    key: { enumerable: true, get: () => (key ??= rangeKey(p, pc.start, pc.end)) },
    mark: { enumerable: false, get: () => (mark ??= hash64(clips.map((c) => `${c.id}@${r6(c.start - pc.start)}`).join('|') + `|${r6(pc.end - pc.start)}`)) },
  }) as Piece;
}

function projectEnd(p: Project): number {
  return p.clips.reduce((m, c) => Math.max(m, c.start + c.duration), 0);
}

/**
 * Trechos pesados: pedaços seguidos acima de HEAVY_COST ou em que a prévia
 * tocando não acompanhou (`slow`, marcas de pedaço medidas nesta sessão).
 */
export function heavyRanges(p: Project, decode: DecodeSize, slow: ReadonlySet<string> = new Set()): HeavyRange[] {
  const runs: Piece[][] = [];
  const why = new Map<Piece, string[]>();
  // Os trechos onde a prévia tropeçou ficam à parte: juntá-los ao pesado vizinho mudaria os cortes (e as chaves) dele, e
  // um tropeço no meio do play jogaria fora o que já estava pronto adiante.
  const tripped: Piece[][] = [];
  let run: Piece[] | null = null;
  // Pedaços leves depois de um pesado: entram no trecho se logo vier outro pesado.
  let gap: Piece[] = [];
  const settleGap = () => {
    let cur: Piece[] | null = null;
    for (const pc of gap) {
      // Sem tropeço medido, a marca de um pedaço leve nem é feita.
      if (!slow.size || !slow.has(pc.mark)) cur = null;
      else {
        why.set(pc, pc.reasons.length ? pc.reasons : ['a prévia não acompanhou aqui']);
        if (cur) cur.push(pc);
        else tripped.push((cur = [pc]));
      }
    }
    gap = [];
  };
  for (const pc of pieces(p, decode)) {
    if (pc.cost <= HEAVY_COST) {
      gap.push(pc);
      continue;
    }
    why.set(pc, pc.reasons);
    if (run && (!gap.length || pc.start - gap[0].start < LIGHT_GAP - EPS)) {
      run.push(...gap, pc);
      gap = [];
    } else {
      settleGap();
      runs.push((run = [pc]));
    }
  }
  settleGap();
  runs.push(...tripped);
  runs.sort((x, y) => x[0].start - y[0].start);
  const marks = cutMarks(p);
  const ix = indexOf(p);
  const trails = ix.order.filter((o) => 'motionBlur' in o.c && o.c.motionBlur);
  return runs.map((list) => {
    const parts = joinPieces(list, marks).map((x): PiecePart => {
      const only = x.length === 1 ? x[0] : null;
      const [start, end] = [x[0].start, x[x.length - 1].end];
      const trail = trails.some((o) => o.s < end - EPS && o.e > start + EPS);
      return { start, end, key: only ? only.key : rangeKey(p, start, end), ...(trail ? { trail } : {}) };
    });
    const reasons: string[] = [];
    for (const pc of list) for (const r of why.get(pc) ?? []) if (!reasons.includes(r)) reasons.push(r);
    const [start, end] = [list[0].start, list[list.length - 1].end];
    return { start, end, cost: list.reduce((m, x) => Math.max(m, x.cost), 0), reasons, key: hash64(parts.map((x) => x.key).join()), pieces: parts.map((x) => x.key), parts };
  });
}

/** Uma marca para cada instante em que alguma camada começa ou acaba: sai das camadas, não da hora. */
function cutMarks(p: Project): Map<number, string> {
  const at = new Map<number, string>();
  for (const c of p.clips)
    for (const [t, side] of [[c.start, '<'], [c.start + c.duration, '>']] as const) at.set(r6(t), `${at.get(r6(t)) ?? ''}${side}${c.id}`);
  return at;
}

/** Pedaço preparado mais curto que se aceita quando há onde cortar depois (s). */
const JOIN_MIN = 1.5;

/**
 * Junta pedaços curtos num arquivo só, de até PIECE_SECONDS. Num projeto com centenas de camadas, algo começa ou acaba a
 * cada poucos quadros: um arquivo para cada pedaço dava centenas deles, muitos com um quadro só, e a prévia passava o
 * tempo abrindo arquivo em vez de tocar.
 *
 * O corte é escolhido pelas camadas que começam ou acabam nele (a menor marca entre os cortes possíveis), e não pela
 * conta desde o começo do trecho: assim, uma edição no começo não muda de lugar todos os cortes seguintes, e o que já
 * estava pronto adiante continua valendo.
 */
function joinPieces(list: readonly Piece[], marks: ReadonlyMap<number, string>): Piece[][] {
  const out: Piece[][] = [];
  for (let i = 0; i < list.length; ) {
    const from = list[i].start;
    let last = i;
    while (last + 1 < list.length && list[last + 1].end - from <= PIECE_SECONDS + EPS) last++;
    let cut = last;
    if (last + 1 < list.length) {
      let best: string | undefined;
      for (let j = i; j <= last; j++) {
        const mark = marks.get(r6(list[j].end));
        if (!mark || list[j].end - from < JOIN_MIN) continue;
        const h = hash64(mark);
        if (best === undefined || h < best) (best = h), (cut = j);
      }
    }
    out.push(list.slice(i, cut + 1));
    i = cut + 1;
  }
  return out;
}

/** O pedaço que contém o instante `t` (para marcar onde a prévia tropeçou). */
export function pieceAt(list: readonly Piece[], t: number): Piece | undefined {
  return list.find((pc) => t >= pc.start - EPS && t < pc.end - EPS);
}

/** Os números de uma camada (o valor parado e os pontos de animação), para a chave do trecho. */
const propsKey = (c: Clip) =>
  Object.fromEntries(
    Object.entries(c.props)
      .sort(([x], [y]) => (x < y ? -1 : 1))
      // A forma animada usa `pts` para desenhar. Arquivos antigos podem conservar `v` mesmo após um ajuste dos
      // pontos; nesse caso o cache em MP4 ficava com a máscara velha enquanto o quadro parado mostrava a nova.
      .map(([k, v]) => [k, [r6(v.value), v.keyframes.map((kf) => [r6(kf.t), kf.pts ?? r6(kf.v), easeKey(kf)])]]),
  );

/**
 * Tudo o que aparece e toca em [a, b), com os tempos contados a partir de `a`:
 * dois trechos iguais em lugares diferentes da linha do tempo têm a mesma chave
 * (empurrar o trecho com um corte antes dele não obriga a renderizar de novo).
 */
export function rangeSignature(p: Project, a: number, b: number): string {
  const ix = indexOf(p);
  const { media, trackIndex, hiddenVideo } = ix;
  const shown = clipsIn(ix, a, b);
  const clips = shown.map((c) => clipKey(p, ix, c, a));
  // Música abaixando: depende da fala um pouco antes e depois do trecho.
  let dk: unknown = null;
  const duck = p.audio?.duck;
  if (duck?.on && shown.some((c) => c.kind === 'audio' && trackIndex.get(c.trackId) !== trackIndex.get(p.tracks.find((t) => t.kind === 'voice')?.id ?? ''))) {
    const pad = DUCK_HOLD + DUCK_ATTACK + DUCK_RELEASE;
    dk = [
      r6(duck.depthDb),
      voiceClips(p)
        .filter((c) => c.start < b + pad && c.start + c.duration > a - pad)
        .map((c) => [fileKey(media.get(c.mediaId)?.path ?? ''), r6(c.start - a), r6(c.in), r6(c.duration), c.speed ?? 1]),
    ];
  }
  const { width, height, fps } = p.settings;
  // Os grupos de camadas seguidas mudam a ordem de desenho: a chave leva a ordem do que aparece no trecho.
  const places = drawPlaces(p);
  const tg = places && shown.some((c) => (places.get(c.id)?.length ?? 1) > 1) ? shown.map((_, i) => i).sort((x, y) => comparePlaces(places.get(shown[x].id) ?? [], places.get(shown[y].id) ?? []) || x - y) : null;
  const head = JSON.stringify({ v: RENDER_CACHE_VERSION, w: width, h: height, fps: r6(fps), len: r6(b - a), hv: hiddenVideo, ...(staleFrameSize(width, height) ? { qs: 1 } : {}), ...(tg ? { tg } : {}) });
  return `${head.slice(0, -1)},"clips":[${clips.join(',')}]${dk ? `,"dk":${JSON.stringify(dk)}` : ''}}`;
}

/**
 * O texto de um clipe na chave. Só o começo dele (`s`) e a passagem de uma onda ou de uma frase dependem do trecho: o
 * resto é feito uma vez por projeto. Refazer tudo a cada trecho custava mais de um segundo num projeto de mil camadas, e
 * isso acontecia no meio do play.
 */
function clipKey(p: Project, ix: ProjectIndex, c: Clip, a: number): string {
  let hit = ix.sig.get(c.id);
  if (hit === undefined) {
    const { k, tr, s: _, ...rest } = clipSignature(p, ix, c, c.start);
    const head = JSON.stringify({ k, tr });
    // Com uma onda ou uma frase passando, o texto depende do trecho em mais lugares: é feito de novo em cada um.
    hit = 'wt' in rest || 'mf' in rest || 'mg' in rest ? null : [`${head.slice(0, -1)},"s":`, `,${JSON.stringify(rest).slice(1)}`];
    ix.sig.set(c.id, hit);
  }
  return hit ? hit[0] + JSON.stringify(r6(c.start - a)) + hit[1] : JSON.stringify(clipSignature(p, ix, c, a));
}

/** O que um clipe mostra e toca, com os tempos contados a partir de `a`. */
function clipSignature(p: Project, ix: ProjectIndex, c: Clip, a: number): { k: string; tr: number | undefined; s: number } & Record<string, unknown> {
  const { media, trackIndex, trOut, pathOf, waves, morphs } = ix;
  const props = propsKey(c);
  // Tela Motion 3D: o 3D ligado, a camada seguida (com as propriedades dela, que movem esta) e o volume.
  const par = parentChain(p, c);
  const base = {
    k: c.kind,
    tr: trackIndex.get(c.trackId),
    s: r6(c.start - a),
    d: r6(c.duration),
    props,
    // 2: um trecho preparado com o 3D parado (antes de 24/dez/2026) ficou com as letras chapadas, e precisa ser refeito.
    ...('threeD' in c && c.threeD ? { d3: 3 } : {}),
    ...(par.length ? { par } : {}),
    // A máscara: a forma e o inverter (os números dela já estão nas props).
    ...('mask' in c && c.mask ? { mk: c.mask } : {}),
    // O recorte por outra camada (a outra entra no trecho como uma camada comum).
    ...('matte' in c && c.matte ? { mt: c.matte } : {}),
    // Presa no 3D do vídeo: o lugar dela em cada quadro.
    ...('glue' in c && c.glue ? { gl: glueKey(c.glue) } : {}),
    ...('pin' in c && c.pin ? { pn: pinKey(c.pin) } : {}),
    // Fundo (atrás do vídeo): muda a ordem de desenho.
    ...('behind' in c && c.behind ? { bh: 1 } : {}),
    // Modo de mistura (Clarear, Somar...) e Selecionar por cor.
    ...('blend' in c && c.blend ? { bl: c.blend } : {}),
    // Desfoque da camada e luz da cena (o que está atrás já entra como camada).
    ...('blur' in c && c.blur ? { bu: c.blur } : {}),
    ...('sceneLight' in c && c.sceneLight ? { sl: c.sceneLight } : {}),
    ...('colorKey' in c && c.colorKey ? { ck: c.colorKey } : {}),
    // Sombra, cópias e desfoque de movimento.
    ...('shadow' in c && c.shadow ? { sh: c.shadow } : {}),
    ...('shadow2' in c && c.shadow2 ? { sh2: c.shadow2 } : {}),
    ...('shadow3' in c && c.shadow3 ? { sh3: c.shadow3 } : {}),
    ...('repeat' in c && c.repeat ? { rp: c.repeat } : {}),
    ...('motionBlur' in c && c.motionBlur ? { mb: c.motionBlur } : {}),
    // Efeitos de texto (entrada, o tempo todo, saída e estilo).
    ...('textFx' in c && c.textFx ? { fx: c.textFx } : {}),
    // Efeito de vídeo dentro do clipe (o modelo, a força e o trecho).
    ...('videoFx' in c && c.videoFx ? { vfx: c.videoFx } : {}),
  };
  // O desenho destes mudou (dez/2026): o grupo some como uma peça só, e o ponto fixo do título vale no 3D.
  if (c.kind === 'title' && c.anchor && is3D(c)) Object.assign(base, { v2: 1 });
  // 2: o grupo vale como uma peça só também na máscara, na sombra e no resto do visual, e a ordem dele no 3D mudou.
  if (c.kind === 'shape' && c.group) Object.assign(base, { v2: 2, ...(c.group.clipBy ? { cb: c.group.clipBy } : {}) });
  // A forma que dobra com uma junta: o giro da junta muda o desenho dela.
  if (ix.bends && follows(c)) Object.assign(base, { fw: followKey(ix.bends, c, a, propsKey) });
  // Onda em círculo: a onda em si, e nas cenas dela (a camada ou os grupos em que está) quando cada onda passa.
  if (c.kind === 'shape' && c.wave) Object.assign(base, { wv: c.wave });
  if (waves) {
    const wt: unknown[] = [];
    const seen = new Set<string>();
    for (let x: Clip | undefined = c; x && !seen.has(x.id); x = groupOf(p, x)) {
      seen.add(x.id);
      for (const r of waveRoles(p, x.id)) wt.push([r.role, r6(r.wave.start - a), r6(r.wave.duration), r.wave.wave.close ? 1 : 0]);
    }
    if (wt.length) Object.assign(base, { wt });
  }
  // Uma frase virando a outra: a passagem e a frase de antes (o texto, a letra e o lugar dela) na frase que nasce; e na
  // de antes, a hora em que ela some.
  if (c.kind === 'title' && morphs) {
    if (c.morph) {
      const from = p.clips.find((x) => x.id === c.morph!.from);
      Object.assign(base, { mf: [c.morph, from && from.kind === 'title' ? [from.text, from.style, from.words ?? 0, from.emphasis ?? 0, r6(from.start - a), r6(from.duration), propsKey(from), parentChain(p, from)] : 0] });
    }
    const gone = (ix.next.get(c.id) ?? []).map((x) => r6(morphStart(x) - a));
    if (gone.length) Object.assign(base, { mg: gone });
  }
  if (c.kind === 'image') {
    const m = media.get(c.mediaId);
    // O encaixe (Preencher, Ajustar) muda o tamanho da imagem no quadro.
    return { ...base, m: m ? [fileKey(m.path), m.width, m.height] : null, ...(c.fit ? { fit: c.fit } : {}), ...(c.solid ? { solid: c.solid } : {}) };
  }
  if (c.kind === 'shape') return { ...base, shape: c.shape, ...(c.anchor ? { an: c.anchor } : {}), ...(c.solid ? { solid: c.solid } : {}), ...(isKeyboard(c) ? { kb: keyboardKey(p, c) } : {}), ...(isLinked(c) ? { lk: linkKey(p, c) } : {}) };
  if (c.kind === 'camera') return { ...base, ...(c.fogColor ? { fc: c.fogColor } : {}) };
  // Efeito de vídeo: o modelo, a semente e os letreiros (a força está nas props). O desenho depende do tempo
  // dentro do bloco, que já entra pelo começo (s).
  if (c.kind === 'effect') return { ...base, ef: c.effect };
  // Efeito de som por fora: muda o som de tudo o que toca no trecho.
  if (c.kind === 'sfx') return { ...base, sfx: c.soundFx };
  if (c.kind === 'video' || c.kind === 'audio') {
    const m = media.get(c.mediaId);
    // A cor que não é número animável (curvas e look) também muda o trecho; o id de uma LUT importada nunca muda de conteúdo.
    const col = c.kind === 'video' && c.color ? { col: c.color } : {};
    // A transição da emenda do fim (o tipo, a duração que vale e a direção) muda o trecho em volta do corte.
    const tr = trOut.get(c.id);
    if (tr) Object.assign(col, { tr });
    // O quadro parado mostra sempre o mesmo quadro (e não tem som).
    if (c.kind === 'video' && c.freeze) Object.assign(col, { fz: 1 });
    // Na frente das imagens: muda a ordem de desenho.
    if (c.kind === 'video' && c.front) Object.assign(col, { fr: 1 });
    // Recorte automático da pessoa: muda quem fica na frente das camadas "Atrás da pessoa".
    if (c.kind === 'video' && c.cutout) Object.assign(col, { ct: CUTOUT_VERSION, ...(c.cutoutTune ? { ctt: c.cutoutTune } : {}), ...(c.cutoutPaint ? { cpt: c.cutoutPaint } : {}) });
    // Riscos e manchas apagados.
    const er = c.kind === 'video' ? c.erase?.filter((x) => !x.off).map(({ from, to, area, soft }) => [from, to, area, soft ?? 0]) : undefined;
    if (er?.length) Object.assign(col, { er: [ERASE_VERSION, er] });
    // A linha na faixa Vídeo (por cima ou por baixo de outro vídeo): muda a ordem de desenho.
    if (c.kind === 'video' && c.row) Object.assign(col, { rw: c.row });
    // O nível na frente (o dela e o dos grupos em que está): muda a ordem de desenho.
    const lv = pathOf(c);
    if (lv) Object.assign(col, { lv });
    // A velocidade muda que quadro (e que som) aparece em cada instante do trecho.
    if (c.speed && c.speed !== 1) Object.assign(col, { sp: c.speed });
    // O efeito de som muda o som do trecho.
    if (c.soundFx) Object.assign(col, { sfx: c.soundFx });
    if (c.tone) Object.assign(col, { eq: c.tone });
    if (c.echo) Object.assign(col, { ec: c.echo });
    return { ...base, in: r6(c.in), m: m ? [fileKey(m.path), r6(m.duration), m.width, m.height, m.hasAudio] : null, fd: [r6(c.fadeIn), r6(c.fadeOut)], mute: c.muted, ...col };
  }
  // O contador (o número está nas props) e a âncora mudam o desenho do título.
  const extra = c.kind === 'title' ? { ...(c.solid ? { solid: c.solid } : {}), ...(c.counter ? { ct: c.counter } : {}), ...(c.anchor ? { an: c.anchor } : {}), ...(c.words ? { wd: c.words } : {}) } : {};
  // As palavras em destaque (cor e fundo delas).
  if ('emphasis' in c && c.emphasis?.length) Object.assign(extra, { em: c.emphasis });
  return { ...base, text: c.text, style: c.style, ...extra };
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
      // Contado a partir da camada: empurrar as duas juntas não muda o trecho.
      r6(par.start - c.start),
      ...('glue' in par && par.glue ? [glueKey(par.glue)] : []),
      ...('pin' in par && par.pin ? [pinKey(par.pin)] : []),
      ...('group' in par && par.group ? [[par.group.x, par.group.y]] : []),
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

/**
 * Trecho preparado em tamanho com os dois lados múltiplos de 16 (4:3, 1:1, 4:5): até a 0.1.604, o Quick Sync podia pôr
 * quadros antigos no meio dele (ver `copy` em buildFfmpegArgs). A chave desses muda, para serem refeitos; os outros
 * tamanhos (16:9 e 9:16) nunca tiveram o defeito e continuam valendo.
 */
const staleFrameSize = (width: number, height: number): boolean => {
  const r = renderSize(width, height);
  return r.width % 16 === 0 && r.height % 16 === 0;
};

/** Taxa de bits do vídeo renderizado: leve para tocar, sem artefato visível na prévia. */
export const RENDER_BITRATE = 4_000_000;

/**
 * Quanto tempo (ms) a pessoa precisa estar parada para o preparo da prévia seguir. Cada quadro dele prende a tela
 * enquanto desenha: com quadro leve, o sossego de sempre (`base`); com quadro pesado, oito vezes o que ele demora (até
 * 20 s), para a tela não prender a cada pausa curta de quem está editando.
 */
export const calmFor = (lastFrameMs: number, base: number): number => Math.max(base, Math.min(20_000, lastFrameMs * 8));

/** Trecho pronto que contém `t` (o arquivo dele existe). */
export function readyRangeAt<T extends { start: number; end: number }>(ranges: readonly T[], t: number): T | undefined {
  return ranges.find((r) => t >= r.start - EPS && t < r.end - EPS);
}


/**
 * O próximo pedaço a preparar: o da agulha, depois os que vêm adiante (é para onde o play vai) e, por último, os que
 * ficaram para trás, do mais perto ao mais longe.
 */
export function nextPart<T extends PiecePart>(missing: readonly T[], time: number): T | undefined {
  const cost = (x: T) => (x.end <= time + EPS ? BEHIND + (time - x.end) : Math.max(0, x.start - time));
  let best: T | undefined;
  for (const x of missing) if (!best || cost(x) < cost(best) - EPS) best = x;
  return best;
}
/** Qualquer pedaço adiante vem antes dos que ficaram para trás. */
const BEHIND = 1e9;

export type BarState = 'heavy' | 'rendering' | 'ready';

export interface Bar {
  start: number;
  end: number;
  state: BarState;
  parts: PiecePart[];
}

/**
 * As barras de um trecho pesado: cada pedaço pronto é uma (é um arquivo) e os que faltam, seguidos, viram uma só,
 * com o andamento do que está sendo feito. Assim o trecho vai ficando verde aos poucos, até sumir o laranja.
 */
export function rangeBars(parts: readonly PiecePart[], isReady: (key: string) => boolean, rendering: string | null): Bar[] {
  const out: Bar[] = [];
  for (const x of parts) {
    const ready = isReady(x.key);
    const last = out[out.length - 1];
    if (!ready && last && last.state !== 'ready') {
      last.end = x.end;
      last.parts.push(x);
      if (x.key === rendering) last.state = 'rendering';
    } else out.push({ start: x.start, end: x.end, state: ready ? 'ready' : x.key === rendering ? 'rendering' : 'heavy', parts: [x] });
  }
  return out;
}
