// A ordem das camadas de imagem (título, imagem, forma e grupo): de fábrica vale a da faixa (textos por cima das
// formas). O `level` passa por cima disso: quem tem o número maior fica na frente, e um grupo leva as camadas dele
// juntas (o número de dentro só ordena dentro do grupo). As legendas e os efeitos continuam por cima de tudo.

import { isGroup, rootProject } from './attach';
import { LEVEL_MAX, originalId } from './layerExtras';
import { type Clip, type Layer3DFields, type Project, type ShapeClip, isLayer3DKind } from './model';

const levelOf = (c: Clip): number => (c as Layer3DFields).level ?? 0;

/** O caminho de níveis de cada camada (o do grupo de fora primeiro). null: ninguém mudou a ordem. */
function pathsOf(clips: readonly Clip[]): Map<string, number[]> | null {
  let out: Map<string, number[]> | null = null;
  if (clips.some(levelOf)) {
    const byId = new Map(clips.map((c) => [c.id, c]));
    out = new Map();
    for (const c of clips) {
      const path = [levelOf(c)];
      let up = (c as Layer3DFields).parentId;
      for (let i = 0; up && i < 50; i++) {
        const g = byId.get(up);
        if (!g) break;
        if (isGroup(g)) path.unshift(levelOf(g));
        up = (g as Layer3DFields).parentId;
      }
      if (path.some(Boolean)) out.set(c.id, path);
    }
  }
  return out;
}
/** Guardado por lista de clipes: a prévia pede isto a cada quadro. */
const cache = new WeakMap<readonly Clip[], Map<string, number[]> | null>();

export const comparePaths = (a: number[], b: number[]): number => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0);
  return 0;
};

/** O nível da camada no instante (undefined: a ordem da faixa). */
export function levelPath(p: Project): (c: Clip) => number[] | undefined {
  const { clips } = rootProject(p);
  let m = cache.get(clips);
  if (m === undefined) cache.set(clips, (m = pathsOf(clips)));
  return m ? (c) => m.get(c.id) ?? m.get(originalId(c.id)) : () => undefined;
}

/** Põe em ordem de nível o que tem nível (na mesma altura, fica a ordem em que veio). */
export const byLevel = <T extends { path: number[] }>(list: T[]): T[] => list.map((x, i) => ({ x, i })).sort((a, b) => comparePaths(a.x.path, b.x.path) || a.i - b.i).map((v) => v.x);

/** Os grupos da camada cujas camadas ficam seguidas na ordem (`group.together`), do de fora para o de dentro. */
function togetherOf(c: Clip, byId: ReadonlyMap<string, Clip>): string[] {
  const out: string[] = [];
  let up = (c as Layer3DFields).parentId;
  for (let i = 0; up && i < 50; i++) {
    const g = byId.get(up);
    if (!g) break;
    if (isGroup(g) && (g as ShapeClip).group?.together) out.unshift(g.id);
    up = (g as Layer3DFields).parentId;
  }
  return out;
}

/** O projeto tem um grupo de camadas seguidas? Sem nenhum, a ordem de desenho é a de sempre. */
export const hasTogether = (clips: readonly Clip[]): boolean => clips.some((c) => isGroup(c) && !!(c as ShapeClip).group?.together);

/**
 * O lugar de cada camada com as dos grupos `together` seguidas. `order`: todas as camadas de imagem do projeto, do fundo
 * para a frente, com os níveis e sem juntar; `plain`: a mesma lista só pela ordem das faixas. O grupo entra no lugar da
 * camada dele que está mais embaixo, e as de dentro guardam a ordem entre elas. A conta é a do projeto inteiro: a ordem
 * não pula quando uma camada do grupo começa ou acaba.
 */
export function gatheredPlaces(clips: readonly Clip[], order: readonly Clip[], plain: readonly Clip[]): Map<string, number[]> {
  const byId = new Map(clips.map((c) => [c.id, c]));
  const at = new Map(order.map((c, i) => [c.id, i]));
  const paths = pathsOf(clips);
  // Só título, imagem e forma mudam de lugar (como no `level`): o vídeo e o que fica atrás dele não.
  const moves = (c: Clip) => c.kind !== 'video' && isLayer3DKind(c.kind) && !(c as { behind?: boolean }).behind;
  const inside = new Map(order.map((c) => [c.id, moves(c) ? togetherOf(c, byId) : []]));
  const head = new Map<string, number>();
  const raised = (id: string): boolean => {
    for (let g = byId.get(id), i = 0; g && i < 50; g = byId.get((g as Layer3DFields).parentId ?? ''), i++) if (isGroup(g) && levelOf(g)) return true;
    return false;
  };
  // Grupo com nível (dele ou de um de fora): o lugar mais embaixo entre as camadas que o nível levou.
  for (const c of order) for (const g of inside.get(c.id)!) if (!head.has(g) && raised(g)) head.set(g, at.get(c.id)!);
  // Sem nível, o lugar na faixa: o nível de uma camada de dentro só vale dentro do grupo. (A fração separa dois grupos
  // que caem entre as mesmas duas camadas.)
  let under = -1;
  plain.forEach((c, i) => {
    for (const g of inside.get(c.id) ?? []) if (!head.has(g)) head.set(g, under + (i + 1) / (plain.length + 1));
    if (!paths?.has(c.id)) under = Math.max(under, at.get(c.id) ?? -1);
  });
  return new Map(order.map((c) => [c.id, [...inside.get(c.id)!.map((g) => head.get(g)!), at.get(c.id)!]]));
}

/** O nível que deixa a camada na frente do que aparece junto com ela (0: já não há nada por cima). */
export function frontLevel(p: Project, ids: ReadonlySet<string>): number {
  const mine = p.clips.filter((c) => ids.has(c.id));
  if (!mine.length) return 0;
  const start = Math.min(...mine.map((c) => c.start));
  const end = Math.max(...mine.map((c) => c.start + c.duration));
  return frontLevelAt(p, start, end, ids);
}

export function frontLevelAt(p: Project, start: number, end: number, except?: ReadonlySet<string>): number {
  const top = topLevelAt(p, start, end, except);
  return top < 0 ? 0 : Math.min(LEVEL_MAX, top + 1);
}

/** O maior nível do que aparece entre `start` e `end` (−1: não há camada ali). */
export function topLevelAt(p: Project, start: number, end: number, except?: ReadonlySet<string>): number {
  const inside = (c: Clip): boolean => {
    let up = (c as Layer3DFields).parentId;
    for (let i = 0; up && i < 50; i++) {
      if (except?.has(up)) return true;
      up = (p.clips.find((x) => x.id === up) as Layer3DFields | undefined)?.parentId;
    }
    return false;
  };
  // Sem guardar: no meio de uma edição os clipes mudam na mesma lista.
  const root = pathsOf(p.clips);
  let top = -1;
  for (const c of p.clips) {
    if (!isLayer3DKind(c.kind) || c.kind === 'video' || isGroup(c) || except?.has(c.id) || c.start >= end || c.start + c.duration <= start || inside(c)) continue;
    if ((c as { behind?: boolean }).behind) continue;
    top = Math.max(top, root?.get(c.id)?.[0] ?? 0);
  }
  return top;
}
