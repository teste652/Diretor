// Separar do fundo: a foto vira duas camadas, o objeto (com o fundo transparente) e o fundo (sem o buraco atrás dele).
// A IA e a conta rodam num processo à parte (src/main/separateRun.ts) e gravam dois arquivos; o original não muda. O
// pedido fica guardado nas duas mídias novas (`MediaItem.cut`), para abrir de novo, acertar a borda ou pintar um pedaço.

import { groupOf } from './attach';
import { freshKeyframeIds } from './clipboard';
import { SHADOW_KEYS } from './layerExtras';
import { type AnimProp, type ImageClip, type MediaItem, newId, type Project } from './model';
import type { Op } from './operations';
import { imageFit } from './render';
import type { MediaCut, SeparateSpec } from './separateSpec';
import { frontLevelAt } from './stack';
import { round } from './time';

/** Um recorte pronto, à espera de entrar no projeto. */
export interface Separated {
  id: string;
  /** A foto recortada (mídia do projeto) e o arquivo dela. */
  mediaId: string;
  src: string;
  spec: SeparateSpec;
  /** O que a IA separou no Automático. */
  found: 'sky' | 'object' | 'click';
  width: number;
  height: number;
  object: string;
  /** null: o fundo é a foto inteira (sem completar). */
  back: string | null;
}
/** Os recortes desta sessão (a interface põe aqui; a operação separateImage lê daqui). */
export const separatedStore = new Map<string, Separated>();

export type SeparateLayers = 'both' | 'object';
export type SeparateImageOp = {
  clipId: string;
  cutId: string;
  /** As duas camadas (de fábrica) ou só o objeto. */
  layers?: SeparateLayers;
  /** Um título entre o objeto e o fundo. */
  text?: string;
  /** Quanto o objeto anda e cresce mais que o fundo (%). */
  depth?: number;
};
export const SEPARATE_IMAGE_KEYS = ['clipId', 'cutId', 'layers', 'text', 'depth'];
export const DEPTH_MAX = 100;

const mediaOf = (p: Project, id: string) => p.media.find((m) => m.id === id);
/** A foto de onde esta camada saiu (ela mesma, se ainda não foi separada). */
export const cutSource = (p: Project, c: ImageClip): MediaItem | undefined => {
  const m = mediaOf(p, c.mediaId);
  return m?.cut ? mediaOf(p, m.cut.from) : m;
};

const stem = (name: string) => name.replace(/\.[a-z0-9]{2,5}$/i, '');
const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** Os valores vezes `by`, criando a propriedade se o padrão muda. */
function times(props: Record<string, AnimProp>, prop: string, by: number, base: number, mid = 0): void {
  const ap = props[prop] ?? { value: base, keyframes: [] };
  const f = (v: number) => Math.round((mid + (v - mid) * by) * 1e4) / 1e4;
  props[prop] = { value: f(ap.value), keyframes: ap.keyframes.map((k) => ({ ...k, v: f(k.v) })) };
}

export function separateProblem(p: Project, o: SeparateImageOp): string | null {
  const c = p.clips.find((x) => x.id === o.clipId);
  if (c?.kind !== 'image') return 'Separar do fundo vale para uma imagem.';
  const r = separatedStore.get(o.cutId);
  if (!r) return `Recorte "${String(o.cutId)}" não encontrado: chame separate_photo de novo.`;
  if (cutSource(p, c)?.id !== r.mediaId) return 'Este recorte é de outra foto.';
  return null;
}

/** As operações que põem o recorte no projeto: na primeira vez cria as camadas; numa já separada, troca os arquivos. */
export function separateOps(p: Project, o: SeparateImageOp): Op[] {
  const c = p.clips.find((x) => x.id === o.clipId) as ImageClip;
  const r = separatedStore.get(o.cutId)!;
  const now = mediaOf(p, c.mediaId)!;
  const size = { duration: 0, width: r.width, height: r.height, hasAudio: false };
  const cut = (part: MediaCut['part'], id = r.id): MediaCut => ({ id, from: r.mediaId, src: r.src, part, spec: r.spec });
  if (now.cut) {
    const ops: Op[] = [];
    for (const m of p.media) {
      if (m.cut?.id !== now.cut.id) continue;
      // O fundo sem completar volta a ser a foto inteira.
      const path = m.cut.part === 'object' ? r.object : (r.back ?? r.src);
      ops.push({ op: 'relinkMedia', mediaId: m.id, file: { path, name: fileName(path), ...size }, cut: cut(m.cut.part, m.cut.id) });
    }
    return ops;
  }
  const src = mediaOf(p, r.mediaId)!;
  const name = stem(c.name || src.name);
  const make = (part: MediaCut['part'], path: string): MediaItem => ({ id: newId('med'), path, name: `${name} (${part === 'object' ? 'objeto' : 'fundo'})`, ...size, still: true, cut: cut(part) });
  // Uma foto maior que o limite do recorte sai menor: a camada cresce para ficar do mesmo tamanho na tela.
  const [was, will] = [imageFit(p, src, c.fit), imageFit(p, size, c.fit)];
  const same = was.w / will.w;
  const fit = (props: ImageClip['props']) => {
    if (Math.abs(same - 1) > 1e-3) times(props, 'scale', same, 1);
    return props;
  };
  const object = make('object', r.object);
  const ops: Op[] = [{ op: 'addMedia', media: object }];
  if (o.layers === 'object') return [...ops, { op: 'writeClip', clip: { ...c, mediaId: object.id, name: object.name, props: fit(structuredClone(c.props)) } }];
  const back = make('back', r.back ?? r.src);
  ops.push({ op: 'addMedia', media: back });
  const front: ImageClip = { ...structuredClone(c), id: newId('img'), mediaId: object.id, name: object.name, props: fit(freshKeyframeIds(structuredClone(c.props))) };
  // A sombra da foto continua sendo só da foto: o objeto não ganha outra.
  for (const k of SHADOW_KEYS) delete (front as unknown as Record<string, unknown>)[k];
  if (o.depth) {
    const more = 1 + o.depth / 100;
    const moves = (['x', 'y', 'scale'] as const).filter((k) => (front.props[k]?.keyframes.length ?? 0) > 1);
    // Foto parada: o objeto vem devagar para a frente. Foto que já anda: ele anda mais que o fundo.
    if (!moves.length) {
      const at = front.props.scale?.value ?? 1;
      front.props.scale = { value: at, keyframes: [{ id: newId('kf'), t: 0, v: at, ease: 'easeInOut' }, { id: newId('kf'), t: round(c.duration), v: Math.round(at * (1 + o.depth / 200) * 1e4) / 1e4, ease: 'linear' }] };
    }
    for (const k of moves) times(front.props, k, more, k === 'scale' ? 1 : 0, front.props[k]!.keyframes[0].v);
  }
  ops.push({ op: 'writeClip', clip: { ...c, mediaId: back.id, name: back.name, props: fit(structuredClone(c.props)) } }, { op: 'insertClip', clip: front, after: c.id });
  if (o.text?.trim()) ops.push(...behindText(p, c, front.id, o.text.trim()));
  return ops;
}

/** Um título novo entre as duas camadas: na frente do fundo, atrás do objeto. */
export function behindText(p: Project, c: ImageClip, frontId: string, text: string): Op[] {
  const id = newId('txt');
  const parent = groupOf(p, c)?.id;
  const level = Math.max(c.level ?? 0, 0);
  const size = Math.max(40, Math.min(400, Math.round((p.settings.width * 0.86) / (Math.max(3, [...text].length) * 0.62))));
  return [
    { op: 'addClip', clip: { kind: 'title', id, text, start: c.start, duration: c.duration, style: { fontSize: size, fontWeight: 800, color: '#ffffff', background: '' }, ...(level ? { level } : {}), ...(parent ? { parentId: parent } : {}) } },
    { op: 'setProperty', clipId: id, prop: 'y', value: -Math.round(p.settings.height * 0.22) },
    { op: 'updateClip', clipId: frontId, set: { level: Math.max(level + 1, parent ? 0 : frontLevelAt(p, c.start, c.start + c.duration, new Set([c.id]))) } },
  ];
}
