// Ações dos atalhos da linha do tempo (e dos botões que fazem o mesmo): copiar, recortar e colar clipes e pontos,
// colar efeitos, escolher tudo, aparar até a agulha (Q e W, Ctrl+Q e Ctrl+P), congelar quadro (F), andar entre os cortes
// e os keyframes ([ e ]) e o zoom.
// Inspirados no Premiere, no DaVinci Resolve e no CapCut. A tabela do cartão de atalhos fica em shortcuts.ts.

import { groupMembers, isGroup, withMembers } from '../core/attach';
import { groupBlock } from '../core/attachOps';
import type { Clip, MediaItem, Project } from '../core/model';
import { layerQuad, visibleClipsAt } from '../core/render';
import { clipsSpan, type KeyframeCopy, keyframesAt, pasteProp, snapshotClips, snapshotMedia } from '../core/clipboard';
import { hasLook } from '../core/look';
import { type ClipMask, isMaskKind, maskCount, maskIndexOfProp, maskItems, maskPathIndex } from '../core/mask';
import type { Op } from '../core/operations';
import { isSpaceProp, propDef } from '../core/properties';
import { FREEZE_DEFAULT } from '../core/freeze';
import { newId, projectDuration, VIDEO_ROW_MAX, videoRow } from '../core/model';
import { freeVideoRow, insertUnder } from '../core/videoRows';
import { snapToFrame } from '../core/time';
import { keyNeighbors } from '../core/keyframeJump';
import { draftTime, marks, playback, seamSelection, session, setCompare } from './store';
import { clipAtPlayhead, deleteOps, editPoints, nextEdit, prevEdit, trimToPlayheadPlan } from './timelineLogic';
import { tagSelection } from './tags';
import { timelineCursor } from './timelineCursor';
import { goToKeyStop } from './KeyframeNav';
import { run, showToast } from './ui';

/** Área de transferência da linha do tempo (só dentro do Diretor): clipes inteiros ou os valores de um ponto. */
type Board = { kind: 'clips'; clips: Clip[]; media: MediaItem[] } | { kind: 'keyframe'; values: KeyframeCopy } | null;
let board: Board = null;
export const timelineClipboard = {
  get: () => board,
  clear: () => (board = null),
};

const view = () => session.view;
const fps = () => session.view.settings.fps;
const now = () => snapToFrame(playback.get().time, fps());

/** Ctrl+C: o ponto escolhido (os valores de todas as propriedades naquele instante) ou os clipes escolhidos. */
export function copySelection(): boolean {
  const sel = session.selection;
  const kf = sel.keyframe;
  if (kf) {
    const c = view().clips.find((x) => x.id === kf.clipId);
    const k = c?.props[kf.prop]?.keyframes.find((x) => x.id === kf.keyframeId);
    if (c && k) {
      board = { kind: 'keyframe', values: keyframesAt(c, k.t) };
      showToast('Ponto copiado. Ctrl+V cola na agulha.');
      return true;
    }
  }
  const clips = snapshotClips(view(), withMembers(view(), sel.clipIds));
  if (!clips.length) {
    showToast('Escolha um clipe (ou um ponto) para copiar.');
    return false;
  }
  board = { kind: 'clips', clips, media: snapshotMedia(view(), clips) };
  showToast(clips.length === 1 ? 'Copiado. Ctrl+V cola na agulha.' : `${clips.length} clipes copiados. Ctrl+V cola na agulha.`);
  return true;
}

/** Ctrl+G: as camadas escolhidas viram um grupo, com posição, tamanho, giro e opacidade próprios. */
export function groupSelection(): void {
  const ids = session.selection.clipIds;
  const inside = new Set(ids.flatMap((id) => groupMembers(view(), id).map((m) => m.id)));
  const list = ids.filter((id) => !inside.has(id));
  if (list.length < 2) return void showToast('Escolha duas camadas ou mais (Ctrl + clique) para agrupar.');
  const why = groupBlock(view(), list);
  if (why) return void showToast(why, true);
  const id = newId('grp');
  const before = view();
  if (!run([{ op: 'group', clipIds: list, id }], `Agrupar ${list.length} camadas`)) return;
  session.setSelection({ clipIds: [id] });
  if (nowCovered(before, view(), list, playback.get().time)) showToast('As camadas do grupo ficaram juntas na ordem, e uma passou para trás de outra. Para voltar: Propriedades → Juntas na ordem.');
}

/** Ctrl+Shift+G: desfaz os grupos escolhidos; cada camada fica onde está. */
export function ungroupSelection(): void {
  const groups = session.selection.clipIds.filter((id) => view().clips.some((c) => c.id === id && isGroup(c)));
  if (!groups.length) return void showToast('Escolha um grupo para desagrupar.');
  const kids = groups.flatMap((id) => view().clips.filter((c) => (c as { parentId?: string }).parentId === id).map((c) => c.id));
  if (run(groups.map((clipId): Op => ({ op: 'ungroup', clipId })), 'Desagrupar')) session.setSelection({ clipIds: kids });
}

/** Ctrl+X: copia os clipes escolhidos e tira (o vídeo sai sem deixar buraco, como o Delete). */
export function cutSelection(): void {
  const ids = session.selection.clipIds;
  if (!ids.length) return void showToast('Escolha um clipe para recortar.');
  const clips = snapshotClips(view(), withMembers(view(), ids));
  const media = snapshotMedia(view(), clips);
  const ops = deleteOps(view(), ids);
  if (!ops.length || !run(ops, 'Recortar')) return;
  board = { kind: 'clips', clips, media };
  session.setSelection({ clipIds: [] });
}

/** Ctrl+V: cola na agulha. Clipes: com vídeo, abre espaço (inserir); textos e gráficos ficam por cima. Ponto: no clipe escolhido. */
export function pasteAtPlayhead(): void {
  if (!board) return void showToast('Nada copiado ainda: escolha um clipe e aperte Ctrl+C.');
  setCompare(false);
  const t = now();
  if (board.kind === 'keyframe') return pasteKeyframe(board.values, t);
  const before = new Set(view().clips.map((c) => c.id));
  if (!run([{ op: 'pasteClips', clips: board.clips, media: board.media, at: t }], board.clips.length === 1 ? 'Colar' : `Colar ${board.clips.length} clipes`)) return;
  // Os colados ficam escolhidos (prontos para mover, copiar de novo ou apagar). Eles entram no fim da lista de clipes;
  // o pedaço da direita de um vídeo dividido para abrir espaço entra logo depois do original.
  const fresh = view()
    .clips.filter((c) => !before.has(c.id))
    .map((c) => c.id);
  session.setSelection({ clipIds: fresh.slice(-board.clips.length) });
}

/**
 * Ctrl+J: duplica o que está escolhido sem passar pelo copiar e colar (o que foi copiado antes continua guardado).
 * Título, imagem, forma e desenho: a cópia fica por cima, no mesmo tempo e no mesmo lugar, com as mesmas animações.
 * O resto (vídeo, som, legenda, efeito, câmera), onde dois no mesmo tempo não fazem sentido: a cópia entra logo
 * depois (o vídeo abre espaço, como ao colar).
 */
export function duplicateSelection(): void {
  const clips = snapshotClips(view(), withMembers(view(), session.selection.clipIds));
  if (!clips.length) return void showToast('Escolha um clipe para duplicar.');
  setCompare(false);
  const { origin, span } = clipsSpan(clips);
  const after = clips.some((c) => c.kind !== 'title' && c.kind !== 'image' && c.kind !== 'shape');
  const before = new Set(view().clips.map((c) => c.id));
  if (!run([{ op: 'pasteClips', clips, at: after ? origin + span : origin }], clips.length === 1 ? 'Duplicar' : `Duplicar ${clips.length} clipes`)) return;
  const fresh = view()
    .clips.filter((c) => !before.has(c.id))
    .map((c) => c.id);
  session.setSelection({ clipIds: fresh.slice(-clips.length) });
  showToast(after ? 'Duplicado: a cópia entrou logo depois.' : 'Duplicado: a cópia está por cima, no mesmo lugar e já escolhida.');
}

/** Os valores do ponto copiado viram pontos no clipe escolhido (ou no de onde ele veio), no instante da agulha. */
function pasteKeyframe(values: KeyframeCopy, t: number): void {
  const id = session.selection.clipIds[0] ?? session.selection.keyframe?.clipId;
  const c = view().clips.find((x) => x.id === id);
  if (!c) return void showToast('Escolha o clipe onde colar o ponto.');
  const rel = Math.round((t - c.start) * 1000) / 1000;
  if (rel < -1e-6 || rel > c.duration + 1e-6) return void showToast('Ponha a agulha em cima do clipe para colar o ponto.');
  const ops: Op[] = [];
  const off: string[] = [];
  for (const [from, k] of Object.entries(values)) {
    const prop = pasteProp(c, from);
    const d = prop ? propDef(prop) : undefined;
    if (!prop || !d) continue;
    // Uma parte do visual desligada aqui (o contorno, a sombra): o resto do ponto cola, e o aviso diz o que faltou.
    if (d.look && !hasLook(c, prop)) {
      off.push(d.label);
      continue;
    }
    if (isSpaceProp(prop) && c.kind !== 'camera' && !(c as { threeD?: boolean }).threeD) continue;
    if (d.group === 'mask' && !(isMaskKind(c.kind) && maskIndexOfProp(prop) < maskCount(c))) continue;
    // A forma da máscara por pontos só cola numa máscara por pontos com o mesmo número de pontos.
    if (d.shape) {
      const it = maskItems((c as { mask?: ClipMask }).mask)[maskPathIndex(prop)];
      if (!k.pts || it?.shape !== 'path' || it.points?.length !== k.pts.length) continue;
    }
    ops.push({
      op: 'setKeyframe',
      clipId: c.id,
      prop,
      t: Math.max(0, Math.min(c.duration, rel)),
      v: Math.min(d.max, Math.max(d.min, k.v)),
      ...(k.curve ? { curve: k.curve } : { ease: k.ease }),
      ...(k.group ? { group: k.group } : {}),
      ...(d.shape && k.pts ? { pts: k.pts } : {}),
    });
  }
  const need = off.length ? `Ligue antes nesta camada: ${off.join(', ')}.` : '';
  if (!ops.length) return void showToast(need || 'Esse ponto não serve para este clipe.');
  if (run(ops, 'Colar ponto') && need) showToast(`Ponto colado. Ficou de fora: ${off.join(', ')} (desligado nesta camada).`);
}

/** Ctrl+Alt+V: os efeitos do primeiro clipe copiado (animação, máscara, 3D e cor) nos clipes escolhidos. */
export function pasteEffects(): void {
  if (board?.kind !== 'clips') return void showToast('Copie antes (Ctrl+C) o clipe com os efeitos.');
  const from = board.clips[0];
  const targets = session.selection.clipIds.filter((id) => {
    const c = view().clips.find((x) => x.id === id);
    return !!c && c.kind !== 'audio' && c.kind !== 'camera' && c.kind !== 'effect' && c.kind !== 'sfx';
  });
  if (!targets.length) return void showToast('Escolha onde colar os efeitos.');
  if (from.kind === 'audio' || from.kind === 'camera' || from.kind === 'effect' || from.kind === 'sfx') return void showToast('O clipe copiado não tem efeitos para colar.');
  run(
    targets.map((clipId): Op => ({ op: 'pasteEffects', clipId, from })),
    'Colar efeitos',
  );
}

/** Ctrl+A: escolhe todos os clipes à vista (faixas visíveis). */
export function selectAll(): void {
  const hidden = new Set(
    view()
      .tracks.filter((t) => t.hidden)
      .map((t) => t.id),
  );
  seamSelection.set(null);
  session.setSelection({
    clipIds: view()
      .clips.filter((c) => !hidden.has(c.trackId))
      .map((c) => c.id),
  });
}

/**
 * O lado que o botão Apagar antes/depois (ou o item do menu do clipe, com o clipe clicado) mostra com o mouse em cima:
 * a linha do tempo pinta o pedaço que vai sair (trimToPlayheadSpan).
 */
export interface TrimHint {
  side: 'start' | 'end';
  clipId?: string;
}
let hint: TrimHint | null = null;
const hintListeners = new Set<() => void>();
export const trimHint = {
  get: () => hint,
  set(side: 'start' | 'end' | null, clipId?: string) {
    if (side === (hint?.side ?? null) && clipId === hint?.clipId) return;
    hint = side ? { side, clipId } : null;
    for (const fn of hintListeners) fn();
  },
  subscribe(fn: () => void) {
    hintListeners.add(fn);
    return () => void hintListeners.delete(fn);
  },
};

/**
 * Os botões Apagar antes (start) e Apagar depois (end) e o menu do botão direito (`clipId` = o clipe clicado): apaga do
 * começo do vídeo até a agulha, ou da agulha até o fim dele, com todos os pedaços daquele lado (trimToPlayheadPlan).
 * A Música fica inteira e no lugar (ver ripple.ts).
 */
export function trimToPlayhead(side: 'start' | 'end', clipId?: string): void {
  trimAt(side, null, null, clipId);
}

/**
 * Q e Ctrl+Q (start), W e Ctrl+P (end): o mesmo, na linha que segue o mouse (com ele na linha do tempo); senão, na
 * agulha. Com o mouse na faixa Áudio e nada escolhido ali, apara o áudio separado debaixo dele (o vídeo fica inteiro).
 */
export function trimAtCursor(side: 'start' | 'end'): void {
  trimAt(side, timelineCursor.time(), timelineCursor.lane());
}

function trimAt(side: 'start' | 'end', cursor: number | null, lane: string | null = null, clipId?: string): void {
  setCompare(false);
  const t = cursor ?? now();
  const mouse = cursor !== null;
  const where = mouse ? 'do mouse' : 'da agulha';
  const c = (clipId && view().clips.find((x) => x.id === clipId)) || clipAtPlayhead(view(), session.selection.clipIds, t, false, lane);
  if (!c) return void showToast(mouse ? 'Pare o mouse em cima de um clipe.' : 'Ponha a agulha em cima de um clipe.');
  const plan = trimToPlayheadPlan(view(), c, t, side);
  if (!plan) return void showToast(`Não há nada ${side === 'start' ? 'antes' : 'depois'} ${where} para apagar.`);
  if (!run(plan.ops, `Apagar ${side === 'start' ? 'antes' : 'depois'} ${where}`)) return;
  // Q na agulha: ela vai para onde passa a começar o que vinha depois dela. Pelo mouse, a agulha fica.
  if (side === 'start' && !mouse && plan.seek !== null) playback.seek(plan.seek);
}

/**
 * F e o botão Congelar: 3 s do quadro da agulha, no vídeo escolhido ou no de cima. `push` falso: no lugar, por cima
 * do próprio vídeo (até 3 s, ou o que resta dele), sem empurrar nada na linha do tempo.
 */
export function freezeAtPlayhead(push = true): void {
  setCompare(false);
  const t = now();
  const v = view();
  const c = clipAtPlayhead(v, session.selection.clipIds, t, true) ?? v.clips.find((x) => x.kind === 'video' && Math.abs(x.start + x.duration - t) < 0.5 / fps());
  if (!c) return void showToast('Ponha a agulha em cima de um vídeo para congelar o quadro.');
  const before = new Set(v.clips.map((x) => x.id));
  if (!push) {
    const left = Math.round((c.start + c.duration - t) * 1000) / 1000;
    if (left < 0.1) return void showToast('Sem empurrar, o quadro parado fica por cima do vídeo: ponha a agulha antes do fim dele.');
    if (!run([{ op: 'freezeFrame', clipId: c.id, at: t, duration: Math.min(FREEZE_DEFAULT, left), push: false }], 'Congelar quadro no lugar')) return;
  } else if (!run([{ op: 'freezeFrame', clipId: c.id, at: t, duration: FREEZE_DEFAULT }], 'Congelar quadro')) return;
  const f = view().clips.find((x) => !before.has(x.id) && x.kind === 'video' && x.freeze);
  if (f) {
    session.setSelection({ clipIds: [f.id] });
    playback.seek(f.start);
  }
}

/** ↑ e ↓: o corte anterior ou o seguinte. */
export function jumpEdit(dir: -1 | 1): void {
  const pts = editPoints(view());
  const t = playback.get().time;
  const to = dir < 0 ? prevEdit(pts, t, fps()) : nextEdit(pts, t, fps());
  if (to !== null) playback.seek(Math.min(to, lastFrame()));
}

/**
 * [ e ]: o keyframe anterior ou o próximo do clipe escolhido, de qualquer propriedade (sem nada escolhido, de todos os
 * clipes). As setinhas ◀ ▶ ao lado de cada ◆ fazem o mesmo só com os pontos daquela propriedade (KeyframeNav.tsx).
 */
export function jumpKeyframe(dir: -1 | 1): void {
  const sel = session.selection.clipIds;
  const clips = sel.length ? view().clips.filter((c) => sel.includes(c.id)) : view().clips;
  // A agulha no tempo do "Depois" (no "Antes" de um rascunho que corta, ela anda em outro tempo).
  const n = keyNeighbors(clips, draftTime(playback.get().time));
  const to = dir < 0 ? n.prev : n.next;
  if (to !== undefined) return goToKeyStop(to);
  const any = clips.some((c) => Object.values(c.props).some((ap) => ap.keyframes.length));
  showToast(!any ? (sel.length ? 'Este clipe não tem keyframes.' : 'Nenhum clipe tem keyframes.') : `Nenhum keyframe ${dir < 0 ? 'antes' : 'depois'} da agulha.`);
}

/** O último quadro do projeto (o fim exato já é preto). */
export const lastFrame = () => Math.max(0, projectDuration(view()) - 1 / fps());

/** Anda `s` segundos (no quadro), sem sair do projeto. */
export function nudge(s: number): void {
  playback.seek(Math.min(lastFrame(), Math.max(0, snapToFrame(playback.get().time + s, fps()))));
}

/** Esc: solta a escolha e as marcas I e O. */
export function clearSelectionAndMarks(): void {
  marks.set({ in: null, out: null });
  seamSelection.set(null);
  tagSelection.set(null);
  if (session.selection.clipIds.length || session.selection.keyframe) session.setSelection({ clipIds: [] });
}

/** Zoom da linha do tempo pelo teclado (+, − e Shift+Z): a linha do tempo ouve o evento. */
export function zoomTimeline(how: 'in' | 'out' | 'fit'): void {
  window.dispatchEvent(new CustomEvent('diretor:zoom', { detail: how }));
}

/**
 * Põe o vídeo na frente das imagens e formas (ou de volta atrás delas): o clicado e, se ele está entre os escolhidos,
 * os outros vídeos escolhidos também. Um passo de desfazer.
 */
export function setVideosFront(clipId: string, front: boolean): boolean {
  const ids = session.selection.clipIds.includes(clipId) ? session.selection.clipIds : [clipId];
  const ops: Op[] = [];
  for (const id of ids) {
    const c = view().clips.find((x) => x.id === id);
    if (c?.kind === 'video' && !!c.front !== front) ops.push({ op: 'updateClip', clipId: id, set: { front } });
  }
  if (!ops.length) return false;
  const ok = run(ops, front ? 'Vídeo na frente das imagens' : 'Vídeo atrás das imagens');
  if (ok && front) showToast('O vídeo agora fica na frente das imagens e formas (os títulos e as legendas continuam por cima).');
  return ok;
}

/**
 * Vídeo por cima de vídeo: sobe o vídeo para a linha de cima da faixa Vídeo (a primeira livre naquele pedaço, criando
 * uma linha nova se preciso) ou desce para a primeira livre abaixo; sem nenhuma livre, ele entra por baixo do vídeo da
 * linha de baixo (que sobe uma linha). Quem está numa linha mais alta aparece por cima.
 */
export function moveVideoRow(clipId: string, dir: 1 | -1): boolean {
  const v = view();
  const c = v.clips.find((x) => x.id === clipId);
  if (!c || c.kind !== 'video') return false;
  if (v.tracks.find((tr) => tr.id === c.trackId)?.locked) return showToast('A faixa Vídeo está travada.'), false;
  const cur = videoRow(c);
  const skip = new Set([c.id]);
  let row = -1;
  // A linha r está livre naquele pedaço quando a procura começando nela fica nela.
  const free = (r: number) => freeVideoRow(v.clips, c.start, c.duration, r, skip) === r;
  if (dir > 0) {
    for (let r = cur + 1; r <= VIDEO_ROW_MAX && row < 0; r++) if (free(r)) row = r;
    if (row < 0) return showToast('Não cabe mais nenhuma linha por cima.'), false;
  } else {
    if (!cur) return showToast('Este vídeo já está na linha de baixo.'), false;
    for (let r = cur - 1; r >= 0 && row < 0; r--) if (free(r)) row = r;
    // Tudo ocupado embaixo: ele entra por baixo do vídeo da linha de baixo, e esse sobe uma linha.
    if (row < 0) {
      const lift = insertUnder(v.clips, c.id, c.start, c.duration, cur - 1, skip);
      if (!lift) return showToast('Não cabe mais nenhuma linha por cima.'), false;
      const ops: Op[] = [...lift].map(([id, r]) => ({ op: 'updateClip', clipId: id, set: { row: r } }));
      return run(ops, 'Pôr o vídeo por baixo');
    }
  }
  return run([{ op: 'updateClip', clipId, set: { row } }], dir > 0 ? 'Pôr o vídeo por cima' : 'Descer o vídeo uma linha');
}

/** O vídeo tem som que dá para separar: com som, não parado e ainda não separado. */
export function canDetachAudio(c: Clip | undefined): boolean {
  return !!c && c.kind === 'video' && !c.freeze && !c.detachedAudio && !!view().media.find((m) => m.id === c.mediaId)?.hasAudio;
}

/**
 * Separar áudio: o som do vídeo (ou dos vídeos escolhidos junto com ele) vira um clipe na faixa Áudio, logo abaixo,
 * que se move, corta e apara sozinho; o vídeo fica mudo. O áudio novo fica escolhido. Ctrl+Z junta de novo.
 */
/** Rola a linha do tempo (de cima para baixo) até a faixa aparecer inteira: a faixa nova não fica escondida embaixo. */
function revealLane(kind: string): void {
  const lane = document.querySelector<HTMLElement>(`.lane[data-lane=${kind}]`);
  const body = lane?.closest<HTMLElement>('.tl-body');
  if (!lane || !body) return;
  const l = lane.getBoundingClientRect();
  const b = body.getBoundingClientRect();
  if (l.bottom > b.bottom) body.scrollTop += l.bottom - b.bottom;
  else if (l.top < b.top) body.scrollTop -= b.top - l.top;
}

/**
 * Legenda em títulos (botão direito na legenda): as legendas escolhidas (ou só esta) viram títulos comuns, por palavra
 * ou inteiras, num passo de desfazer; os títulos novos ficam escolhidos.
 */
export function captionToTitles(clipId: string, by: 'word' | 'whole'): boolean {
  const sel = session.selection.clipIds;
  const ids = (sel.includes(clipId) ? sel : [clipId]).filter((id) => view().clips.find((c) => c.id === id)?.kind === 'caption');
  if (!ids.length) return false;
  const firsts = ids.map(() => newId('ttl'));
  const label = by === 'whole' ? (ids.length > 1 ? `${ids.length} legendas em títulos` : 'Legenda em título') : ids.length > 1 ? `${ids.length} legendas em títulos (por palavra)` : 'Legenda em títulos (por palavra)';
  const before = new Set(view().clips.map((c) => c.id));
  if (!run(ids.map((id, i): Op => ({ op: 'captionToTitles', clipId: id, by, id: firsts[i] })), label)) return false;
  session.setSelection({ clipIds: view().clips.filter((c) => !before.has(c.id) && c.kind === 'title').map((c) => c.id) });
  setTimeout(() => revealLane('text'), 60);
  showToast(by === 'whole' ? 'A legenda virou um título (faixa Texto). Ctrl+Z volta.' : 'Cada palavra virou um título no tempo dela (faixa Texto). Ctrl+Z volta.', false, { ms: 5000, tip: true });
  return true;
}

export function detachAudio(clipId: string): boolean {
  const sel = session.selection.clipIds;
  const ids = (sel.includes(clipId) ? sel : [clipId]).filter((id) => canDetachAudio(view().clips.find((c) => c.id === id)));
  if (!ids.length) return false;
  const pairs = ids.map((id) => ({ id, newId: newId('aud') }));
  if (!run(pairs.map((x): Op => ({ op: 'detachAudio', clipId: x.id, newId: x.newId })), ids.length > 1 ? `Separar o áudio de ${ids.length} vídeos` : 'Separar o áudio')) return false;
  session.setSelection({ clipIds: pairs.map((x) => x.newId) });
  setTimeout(() => revealLane('voice'), 60);
  showToast('Áudio separado: ele está na faixa Áudio, embaixo do vídeo, e se edita sozinho. Ctrl+Z junta de novo.', false, { ms: 6000, tip: true });
  return true;
}

/** Agrupar pôs alguma destas camadas atrás de uma de fora do grupo que ela cobria na tela, neste instante? */
function nowCovered(before: Project, after: Project, ids: readonly string[], t: number): boolean {
  const all = new Set(ids.flatMap((id) => [id, ...groupMembers(before, id).map((m) => m.id)]));
  const [was, now] = [visibleClipsAt(before, t), visibleClipsAt(after, t).map((c) => c.id)];
  const box = (c: Clip) => {
    const q = layerQuad(before, c, t);
    return q && [Math.min(...q.map((v) => v[0])), Math.max(...q.map((v) => v[0])), Math.min(...q.map((v) => v[1])), Math.max(...q.map((v) => v[1]))];
  };
  return was.some((c, i) =>
    all.has(c.id) &&
    was.slice(0, i).some((o) => {
      if (all.has(o.id) || now.indexOf(o.id) < now.indexOf(c.id)) return false;
      const [a, b] = [box(c), box(o)];
      return !!a && !!b && a[0] < b[1] && b[0] < a[1] && a[2] < b[3] && b[2] < a[3];
    }),
  );
}
