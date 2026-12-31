// A aba Camadas (tela Editar): o que a IA criou ou mudou, por etapa, e o resto do projeto, na ordem das camadas.
// Aqui fica só a conta (sem React): registrar a etapa da IA no projeto e montar os grupos da lista.

import { AI_STEPS_MAX, type AiStepRecord, type Clip, type Project, is3D, isSoundTrack } from './model';
import { comparePaths, levelPath } from './stack';
import { comparePlaces, drawPlaces } from './transitions';
import { type Op, touchedClipIds } from './operations';

/**
 * Os clipes que uma etapa da IA criou ou mudou. "Mover clipes" (o que anda junto quando a etapa corta um trecho)
 * não conta: a etapa não mexeu neles de verdade.
 */
export function aiStepClipIds(ops: Op[]): string[] {
  return touchedClipIds(ops.filter((o) => o.op !== 'shiftClips'));
}

/** Grava no projeto (já com a etapa aplicada) o que a etapa da IA criou ou mudou. Sem clipe nenhum, não grava. */
export function recordAiStep(p: Project, rec: Omit<AiStepRecord, 'clipIds'>, ops: Op[]): void {
  const exists = new Set(p.clips.map((c) => c.id));
  const clipIds = aiStepClipIds(ops).filter((id) => exists.has(id));
  if (!clipIds.length) return;
  const rest = (p.aiSteps ?? []).filter((r) => r.id !== rec.id);
  p.aiSteps = [...rest, { ...rec, clipIds }].slice(-AI_STEPS_MAX);
}

export interface LayerGroup {
  /** draft: o rascunho aberto da IA; ai: uma etapa da IA gravada; rest: o resto do projeto. */
  kind: 'draft' | 'ai' | 'rest';
  id: string;
  label: string;
  /** O pedido de onde veio a etapa (só na IA). */
  title?: string;
  clipIds: string[];
}

/**
 * A ordem das camadas, como na linha do tempo: de cima (o que fica na frente) para baixo; os fundos (atrás do
 * vídeo) depois de todas as faixas de imagem e a música por último. Na mesma faixa, pelo começo.
 */
export function layerOrder(p: Project): (a: Clip, b: Clip) => number {
  const rank = new Map<string, number>();
  const visual = p.tracks.filter((t) => !isSoundTrack(t.kind));
  visual.forEach((t, i) => rank.set(t.id, visual.length - 1 - i));
  p.tracks.filter((t) => isSoundTrack(t.kind)).forEach((t, i) => rank.set(t.id, visual.length + i));
  // Um fundo ("atrás do vídeo") é desenhado embaixo de todas as faixas: fica por último entre as camadas de imagem.
  const of = (c: Clip) => ((c.kind === 'shape' || c.kind === 'image') && c.behind ? visual.length - 0.5 : (rank.get(c.trackId) ?? 99));
  // Quem tem nível na frente vem antes das faixas dos textos e formas, o maior primeiro (as legendas e os efeitos continuam em cima).
  const pathOf = levelPath(p);
  const under = visual.length - 1 - visual.findIndex((t) => t.kind === 'captions');
  const rankOf = (c: Clip) => (pathOf(c) && of(c) > under ? under + 0.5 : of(c));
  const order = (a: Clip, b: Clip) => rankOf(a) - rankOf(b) || (rankOf(a) === under + 0.5 ? comparePaths(pathOf(b)!, pathOf(a)!) : 0) || a.start - b.start || a.id.localeCompare(b.id);
  const places = drawPlaces(p);
  if (!places) return order;
  // As camadas de um grupo de camadas seguidas ficam juntas, no lugar da que está mais embaixo.
  const heads = new Map<number, Clip>();
  for (const c of [...p.clips].sort((a, b) => comparePlaces(places.get(a.id) ?? [], places.get(b.id) ?? []))) {
    const at = places.get(c.id)?.[0];
    if (at !== undefined && !heads.has(at)) heads.set(at, c);
  }
  const headOf = (c: Clip) => heads.get(places.get(c.id)?.[0] ?? -1) ?? c;
  return (a, b) => {
    const [x, y] = [headOf(a), headOf(b)];
    return x === y ? comparePlaces(places.get(b.id) ?? [], places.get(a.id) ?? []) : order(x, y);
  };
}

/**
 * Os grupos da aba Camadas: o rascunho aberto (se houver), as etapas da IA (o pedido mais novo primeiro; dentro do
 * pedido, na ordem das etapas) e "Outras camadas" (o que nenhuma etapa da IA tocou). Um clipe que duas etapas
 * mexeram aparece nas duas. Clipes que saíram do projeto não aparecem, e etapa sem clipe nenhum some.
 */
export function layerGroups(p: Project, draft?: { clipIds: Iterable<string>; label?: string }): LayerGroup[] {
  const order = layerOrder(p);
  const byId = new Map(p.clips.map((c) => [c.id, c]));
  const sorted = (ids: Iterable<string>) =>
    [...new Set(ids)]
      .map((id) => byId.get(id))
      .filter((c): c is Clip => !!c)
      .sort(order)
      .map((c) => c.id);
  const out: LayerGroup[] = [];
  const draftIds = draft ? sorted(draft.clipIds) : [];
  if (draftIds.length) out.push({ kind: 'draft', id: 'draft', label: draft?.label || 'Rascunho da IA', clipIds: draftIds });

  // As etapas de um mesmo pedido juntas; o pedido mais novo (a última etapa dele) primeiro.
  const proposals = new Map<string, AiStepRecord[]>();
  for (const r of p.aiSteps ?? []) {
    const key = r.proposalId || r.id;
    proposals.set(key, [...(proposals.get(key) ?? []), r]);
  }
  const newest = (rs: AiStepRecord[]) => Math.max(...rs.map((r) => r.at));
  const fromAi = new Set<string>();
  for (const rs of [...proposals.values()].sort((a, b) => newest(b) - newest(a))) {
    for (const r of rs) {
      const ids = sorted(r.clipIds);
      if (!ids.length) continue;
      for (const id of ids) fromAi.add(id);
      out.push({ kind: 'ai', id: r.id, label: r.label, title: r.title || undefined, clipIds: ids });
    }
  }
  const rest = sorted(p.clips.filter((c) => !fromAi.has(c.id) && !draftIds.includes(c.id)).map((c) => c.id));
  if (rest.length) out.push({ kind: 'rest', id: 'rest', label: fromAi.size || draftIds.length ? 'Outras camadas' : 'Camadas do projeto', clipIds: rest });
  return out;
}

/** O que o clipe tem e que a aba Camadas mostra como atalho (máscara, recorte, pontos de animação, 3D). */
export interface LayerFeatures {
  mask: boolean;
  /** Recorte por outra camada (track matte). */
  matte: boolean;
  keyframes: number;
  threeD: boolean;
}

export function layerFeatures(c: Clip): LayerFeatures {
  const any = c as Clip & { mask?: unknown; masks?: unknown; matte?: unknown };
  const mask = Array.isArray(any.masks) ? any.masks.length > 0 : !!any.mask;
  const keyframes = Object.values(c.props).reduce((n, ap) => n + ap.keyframes.length, 0);
  return { mask, matte: !!any.matte, keyframes, threeD: c.kind === 'camera' || is3D(c) };
}

/**
 * Onde levar a agulha para ver o clipe: onde ela já está, se o clipe aparece ali; senão, um pouco depois do começo
 * (no começo, ele pode estar entrando, ainda transparente). Num quadro inteiro do projeto.
 */
export function timeToShow(c: Clip, now: number, fps: number): number {
  const end = c.start + c.duration;
  if (now >= c.start && now < end) return now;
  const t = c.start + Math.min(0.5, c.duration / 3);
  return Math.min(Math.max(c.start, Math.round(t * fps) / fps), Math.max(c.start, end - 1 / fps));
}
