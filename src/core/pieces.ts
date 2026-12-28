// Pedaços de vídeo: trechos da mesma mídia que se continuam na linha do tempo,
// as emendas que um rascunho cria e a agulha entre o Antes e o Depois.

import { type Clip, type Project, type VideoClip, projectDuration } from './model';
import { isActiveAt } from './render';
import { EPS, SAME_T, SAMPLE, round } from './time';
import { hasSpeedCurve, sourceEnd, speedOf, toSource, toTimeline } from './speed';

/**
 * `b` continua `a` sem emenda: os dois são vídeo da mesma mídia e encostam na
 * linha do tempo e no arquivo, com tolerância de 1 amostra de áudio.
 */
export function isContiguous(a: Clip, b: Clip): boolean {
  return (
    a.kind === 'video' &&
    b.kind === 'video' &&
    !a.freeze &&
    !b.freeze &&
    a.mediaId === b.mediaId &&
    Math.abs(speedOf(a) - speedOf(b)) < 1e-9 &&
    // Com curva de velocidade cada pedaço anda no ritmo dele: não é o mesmo vídeo corrido.
    !hasSpeedCurve(a) &&
    !hasSpeedCurve(b) &&
    Math.abs(a.start + a.duration - b.start) <= SAMPLE &&
    Math.abs(sourceEnd(a) - b.in) <= SAMPLE
  );
}

/** Emenda que o rascunho criou: onde ela fica na view e quanto do projeto saiu ali (s). */
export interface Seam {
  at: number;
  removed: number;
}

const isVideo = (c: Clip): c is VideoClip => c.kind === 'video';

type FileEntry = { c: VideoClip; order: number; reach: number };

/**
 * Vídeos por mídia, ordenados por `in`, para achar quem mostra um trecho do
 * arquivo sem varrer todos: a consulta devolve os vídeos da mídia cujo trecho do
 * arquivo encosta em [lo, hi], com tolerância de 1 amostra (com lo = hi, os que
 * mostram aquele instante). `order` é a posição do vídeo na lista de clipes.
 */
function fileIndex(clips: Clip[]): (mediaId: string, lo: number, hi: number) => FileEntry[] {
  const byMedia = new Map<string, FileEntry[]>();
  clips.forEach((c, order) => {
    // Um quadro parado não mostra um trecho do arquivo (só um quadro, o tempo todo): não entra no índice.
    if (!isVideo(c) || c.freeze) return;
    const list = byMedia.get(c.mediaId);
    if (list) list.push({ c, order, reach: 0 });
    else byMedia.set(c.mediaId, [{ c, order, reach: 0 }]);
  });
  for (const list of byMedia.values()) {
    list.sort((x, y) => x.c.in - y.c.in);
    // reach: o maior fim no arquivo até ali. Quando fica abaixo de lo, nenhum vídeo daí para trás encosta.
    let reach = -Infinity;
    for (const e of list) e.reach = reach = Math.max(reach, sourceEnd(e.c));
  }
  return (mediaId, lo, hi) => {
    const list = byMedia.get(mediaId) ?? [];
    // Só os que começam até hi podem encostar: acha o último deles e volta enquanto algum fim alcança lo.
    let a = 0;
    let b = list.length;
    while (a < b) {
      const mid = (a + b) >> 1;
      if (list[mid].c.in - SAMPLE <= hi) a = mid + 1;
      else b = mid;
    }
    const out: FileEntry[] = [];
    for (let i = a - 1; i >= 0 && list[i].reach + SAMPLE >= lo; i--) if (sourceEnd(list[i].c) + SAMPLE >= lo) out.push(list[i]);
    return out;
  };
}

/**
 * Emendas de uma versão: vídeos seguidos que encostam na linha do tempo sem
 * continuar o arquivo. A chave só depende do que os dois lados mostram, então
 * uma emenda que o ripple só empurrou continua com a mesma chave.
 */
function seamPairs(p: Project): { a: VideoClip; b: VideoClip; key: string }[] {
  const vids = p.clips.filter(isVideo).sort((x, y) => x.start - y.start);
  const out: { a: VideoClip; b: VideoClip; key: string }[] = [];
  for (let i = 1; i < vids.length; i++) {
    const a = vids[i - 1];
    const b = vids[i];
    if (Math.abs(a.start + a.duration - b.start) > SAME_T || isContiguous(a, b)) continue;
    out.push({ a, b, key: `${a.mediaId}|${sourceEnd(a).toFixed(4)}|${b.mediaId}|${b.in.toFixed(4)}` });
  }
  return out;
}

/**
 * Onde um instante `src` do arquivo do vídeo `c` fica na linha do tempo do
 * projeto: pelo clipe do projeto com o mesmo id ou, se não houver, pelo primeiro
 * vídeo do projeto (na ordem dele) da mesma mídia que mostra `src`.
 */
function projectPosition(p: Project): (c: VideoClip, src: number) => number | null {
  const byId = new Map(p.clips.filter(isVideo).map((c) => [c.id, c]));
  const showing = fileIndex(p.clips);
  return (c, src) => {
    let q = byId.get(c.id);
    if (!q) {
      let first: FileEntry | undefined;
      for (const e of showing(c.mediaId, src, src)) if (!first || e.order < first.order) first = e;
      q = first?.c;
    }
    return q ? toTimeline(q, src) : null;
  };
}

/**
 * Emendas que o rascunho (`view`) criou em relação ao projeto gravado: pares de
 * vídeos seguidos cuja chave o projeto não tem. `removed` é quanto da linha do
 * tempo do projeto havia entre o fim de A e o começo de B. Sem posição de um
 * dos lados, ou sem nada tirado, não é emenda de corte. Ordenadas por `at`.
 */
export function draftSeams(project: Project, view: Project): Seam[] {
  const known = new Set(seamPairs(project).map((x) => x.key));
  const position = projectPosition(project);
  const out: Seam[] = [];
  for (const { a, b, key } of seamPairs(view)) {
    if (known.has(key)) continue;
    const end = position(a, sourceEnd(a));
    const start = position(b, b.in);
    if (end === null || start === null) continue;
    const removed = round(start - end);
    if (removed > SAME_T) out.push({ at: b.start, removed });
  }
  return out.sort((x, y) => x.at - y.at);
}

/** Folga (s) ao procurar um ponto do arquivo num pedaço: só absorve o ruído do ponto flutuante. */
export const SOURCE_EPS = 1e-9;

/**
 * Agulha do Antes/Depois: leva o instante `t` de `from` para o instante de `to`
 * que mostra o mesmo ponto do arquivo, ou para a borda do corte se esse ponto
 * foi cortado.
 * - Um vídeo Q de `to` vale para o conteúdo de um vídeo V de `from` quando é da
 *   mesma mídia e, além disso, tem o mesmo id, ou é um pedaço novo (id que
 *   `from` não tem), ou V não existe em `to` e o clipe de Q em `from` não é
 *   cópia do trecho de V (tem no máximo 1 amostra em comum com ele).
 * - Se algum que vale para o vídeo sob a agulha mostra aquele ponto, a agulha
 *   vai para a imagem dele: a do de mesmo id ou, senão, a mais perto de `t`
 *   (empate: a do que começa antes). Para todos, o de mesmo id também, mostrar
 *   o ponto é tê-lo no intervalo meio-aberto [in, fim) do arquivo, com a folga
 *   de `SOURCE_EPS` e não a de 1 amostra: o fim de um pedaço
 *   não mostra o ponto. Assim, no ponto de uma divisão, quem mostra é o pedaço
 *   da direita, mesmo que tenha mudado de lugar, e não o fim do da esquerda,
 *   que ficou com o id.
 * - Senão o instante foi cortado. Na sequência de vídeos de `from` sem buraco em
 *   volta da agulha, o último instante até `t` que ainda aparece em `to` dá a
 *   borda do corte; se não há, o primeiro depois de `t`. Aqui o de mesmo id
 *   conta com contato fechado, com 1 amostra de folga (o fim do que ficou
 *   conta), e um de outro id só conta se tem mais de 1 amostra em comum com o
 *   trecho procurado. No mesmo instante, vale o de mesmo id e depois a imagem
 *   mais perto.
 * - Com essas regras, uma cópia do mesmo trecho que já estava em `from` não
 *   puxa a agulha; um pedaço novo com o mesmo conteúdo puxa; e, fora isso, um
 *   vídeo que o rascunho inseriu ou tirou leva a agulha para a borda onde ele
 *   entrou ou saiu (Depois→Antes numa cópia que o rascunho inseriu vai para a
 *   borda da inserção).
 * - Limite aceito: quando o mesmo trecho do arquivo aparece duas vezes e as duas
 *   cópias são divididas, um pedaço novo da outra cópia ainda pode ganhar (nada
 *   diz de que clipe cada pedaço novo veio).
 * - Sem vídeo sob a agulha, ou sem nada disso, `t` só fica dentro de `to`.
 */
export function mapPlayhead(from: Project, to: Project, t: number): number {
  const limited = () => Math.min(Math.max(t, 0), projectDuration(to));
  const p = from.clips.find((c): c is VideoClip => isVideo(c) && isActiveAt(c, t));
  if (!p) return limited();
  // O primeiro quadro do vídeo pode cair até meio milésimo antes do começo guardado (coversFrame): vale o começo dele.
  if (t < p.start) return Math.max(0, mapPlayhead(from, to, p.start) + t - p.start);
  // Sob a agulha, um quadro parado: o mesmo quadro parado do outro lado (pelo id), no mesmo ponto dele.
  if (p.freeze) {
    const q = to.clips.find((c) => c.id === p.id);
    return q ? Math.min(q.start + q.duration, Math.max(q.start, q.start + (t - p.start))) : limited();
  }
  const fromById = new Map(from.clips.map((c) => [c.id, c]));
  const toIds = new Set(to.clips.map((c) => c.id));
  const touching = fileIndex(to.clips);
  /** Quanto os trechos [a0, a1] e [b0, b1] do arquivo têm em comum (≤ 0 se nada). */
  const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0);
  /** Q vale para o conteúdo de V: mesmo id, pedaço novo, ou V saiu de `to` e o clipe de Q em `from` não é cópia do trecho de V. */
  const admitted = (q: VideoClip, v: VideoClip) => {
    if (q.id === v.id) return true;
    const f = fromById.get(q.id);
    if (!f) return true;
    if (toIds.has(v.id)) return false;
    return !(isVideo(f) && f.mediaId === v.mediaId && overlap(f.in, sourceEnd(f), v.in, sourceEnd(v)) > SAMPLE);
  };
  type Hit = { u: number; image: number; same: boolean; start: number };
  // No mesmo instante u: mesmo id primeiro, depois a imagem mais perto de u, depois o que começa antes.
  const beats = (a: Hit, b: Hit, latest: boolean) => {
    if (Math.abs(a.u - b.u) > EPS) return latest ? a.u > b.u : a.u < b.u;
    if (a.same !== b.same) return a.same;
    const da = Math.abs(a.image - a.u);
    const db = Math.abs(b.image - b.u);
    return Math.abs(da - db) > EPS ? da < db : a.start < b.start;
  };
  /**
   * O instante u de [uLo, uHi] mais tarde ('latest') ou mais cedo ('earliest') em que o conteúdo de `v`
   * aparece em `to`; 'exact' procura só o ponto uLo = uHi. No ponto, todos (o de mesmo id também) precisam
   * mostrá-lo no meio-aberto com a folga de SOURCE_EPS (não 1 amostra): o fim de um pedaço não
   * mostra o ponto, seja o do vizinho do arquivo, seja o do pedaço da esquerda de uma divisão. Num trecho, ao de
   * mesmo id basta encostar, com 1 amostra de folga (o fim do que ficou conta), e um de outro id precisa ter mais
   * de 1 amostra dele.
   */
  const search = (v: VideoClip, uLo: number, uHi: number, mode: 'exact' | 'latest' | 'earliest', best?: Hit): Hit | undefined => {
    const latest = mode !== 'earliest';
    const lo = toSource(v, uLo);
    const hi = toSource(v, uHi);
    for (const { c: q } of touching(v.mediaId, lo, hi)) {
      if (!admitted(q, v)) continue;
      const qEnd = sourceEnd(q);
      const shows = mode === 'exact' ? q.in - SOURCE_EPS <= lo && lo < qEnd - SOURCE_EPS : q.id === v.id || overlap(q.in, qEnd, lo, hi) > SAMPLE;
      if (!shows) continue;
      const src = latest ? Math.max(lo, Math.min(qEnd, hi)) : Math.min(hi, Math.max(q.in, lo));
      const hit = { u: toTimeline(v, src), image: toTimeline(q, src), same: q.id === v.id, start: q.start };
      if (!best || beats(hit, best, latest)) best = hit;
    }
    return best;
  };
  const exact = search(p, t, t, 'exact');
  if (exact) return exact.image;
  // Instante cortado: a sequência sem buraco de vídeos de `from` em volta da agulha (i0 a i1).
  const vids = from.clips.filter(isVideo).sort((x, y) => x.start - y.start);
  const end = (c: VideoClip) => c.start + c.duration;
  const at = vids.indexOf(p);
  let i0 = at;
  let i1 = at;
  for (let edge = end(p); i1 + 1 < vids.length && vids[i1 + 1].start <= edge + SAME_T; ) edge = Math.max(edge, end(vids[++i1]));
  for (let edge = p.start; i0 > 0 && end(vids[i0 - 1]) >= edge - SAME_T; ) edge = Math.min(edge, vids[--i0].start);
  // Para trás: maxEnd[i] é o maior fim até i; quando fica antes do achado, nenhum vídeo daí para trás chega lá.
  const maxEnd: number[] = [];
  vids.forEach((v, i) => (maxEnd[i] = Math.max(i ? maxEnd[i - 1] : -Infinity, end(v))));
  let best: Hit | undefined;
  for (let i = at; i >= i0 && !(best && maxEnd[i] < best.u - EPS); i--) best = search(vids[i], vids[i].start, Math.min(end(vids[i]), t), 'latest', best);
  if (best) return best.image;
  // Para a frente: os vídeos começam em ordem, então um que começa depois do achado não melhora.
  for (let i = at; i <= i1 && !(best && vids[i].start > best.u + EPS); i++) {
    if (end(vids[i]) >= t) best = search(vids[i], Math.max(vids[i].start, t), end(vids[i]), 'earliest', best);
  }
  return best ? best.image : limited();
}

/**
 * Onde fica em `to` o instante `t` de `from` para uma etiqueta da régua (a linha do tempo inteira): no mesmo quadro do
 * vídeo sob ela (mapPlayhead; num trecho cortado, no corte). Sem vídeo nesse instante (um buraco, só texto, depois do
 * fim), anda junto com o último vídeo antes dele, como o resto da linha do tempo num corte.
 */
export function mapTagTime(from: Project, to: Project, t: number): number {
  if (from.clips.some((c) => isVideo(c) && isActiveAt(c, t))) return round(mapPlayhead(from, to, t));
  const end = (c: VideoClip) => c.start + c.duration;
  const before = from.clips.filter((c): c is VideoClip => isVideo(c) && end(c) <= t + EPS).sort((a, b) => end(b) - end(a))[0];
  if (!before) return t;
  // O último quadro dele (um quadro antes do fim, para estar dentro do clipe).
  const last = Math.max(before.start, end(before) - 1 / from.settings.fps);
  return round(Math.max(0, t + mapPlayhead(from, to, last) - last));
}
