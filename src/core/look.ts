// O visual da camada com animação: largura, altura, cantos, cor, contorno, sombra, desfoque, espaço entre letras, neon...
// O valor parado mora no próprio clipe (shape.width, style.color, blur...), como sempre. Com pontos de animação, a
// propriedade vale no lugar dele: `lookClip` devolve o clipe do instante com os números já trocados, e quem desenha
// (prévia, placa de vídeo, 3D, exportação) lê os campos de sempre.

import type { Clip, Project } from './model';
import { PROPS, colorToNum, evalClipProp, numToColor, propDef } from './properties';

export const LOOK_PROPS = PROPS.filter((d) => !!d.look);
const NAMES = LOOK_PROPS.map((d) => d.name);

const get = (o: unknown, path: readonly string[]): unknown => path.reduce<unknown>((x, k) => (x && typeof x === 'object' ? (x as Record<string, unknown>)[k] : undefined), o);

/** O valor parado da propriedade no clipe (número; nas cores, o texto da cor). undefined: o clipe não tem (contorno desligado). */
export function stillLook(c: Clip, prop: string): number | string | undefined {
  const d = propDef(prop);
  if (!d?.look) return undefined;
  const v = get(c, d.look);
  if (d.rgb) return typeof v === 'string' && v ? v : undefined;
  if (typeof v === 'number') return v;
  // Um campo opcional sem valor é o padrão dele, se a parte do visual a que ele pertence está ligada.
  return hasLook(c, prop) ? d.default : undefined;
}

/** A parte do visual a que a propriedade pertence está ligada nesta camada? (o contorno, a sombra, o neon) */
export function hasLook(c: Clip, prop: string): boolean {
  const d = propDef(prop);
  if (!d?.look || !d.kinds.includes(c.kind)) return false;
  if (d.look.length > 1 && !get(c, d.look.slice(0, -1))) return false;
  if (prop === 'shapeStroke' || prop === 'drawFrom' || prop === 'drawTo') return c.kind === 'shape' && !!c.shape.stroke;
  if (prop === 'shapeAngle') return c.kind === 'shape' && !!c.shape.color2;
  if (prop === 'textStroke') return c.kind === 'title' && !!c.style.stroke;
  return d.rgb ? !!get(c, d.look) : true;
}

/** O pedaço de `updateClip` que muda o valor parado: { shape: { width: 300 } }. */
export function lookPatch(prop: string, value: number | string): Record<string, unknown> {
  return propDef(prop)!.look!.reduceRight<unknown>((v, k) => ({ [k]: v }), value) as Record<string, unknown>;
}

/** O valor da propriedade agora (número, também nas cores): o da animação, ou o parado. undefined: a parte está desligada. */
export function lookNow(c: Clip, prop: string, t: number): number | undefined {
  if (c.props[prop]?.keyframes.length) return evalClipProp(c, prop, t);
  const v = stillLook(c, prop);
  return typeof v === 'string' ? (colorToNum(v) ?? undefined) : v;
}

/** Como ligar a parte do visual a que a propriedade pertence (para o aviso de quem tenta animar sem ela). */
export function lookHint(prop: string): string {
  if (prop.startsWith('shadow')) return '{"shadow":{}}';
  if (prop.startsWith('neon')) return '{"style":{"neon":{}}}';
  if (prop === 'textStroke') return '{"style":{"stroke":"#000000"}}';
  if (prop === 'shapeAngle' || prop === 'shapeColor2') return '{"shape":{"color2":"#rrggbb"}}';
  return '{"shape":{"stroke":"#ffffff","strokeWidth":8}}';
}

const moving = (c: Clip): string[] => NAMES.filter((n) => c.props[n]?.keyframes.length && hasLook(c, n));

export const hasLookMotion = (p: Project): boolean => p.clips.some((c) => NAMES.some((n) => c.props[n]?.keyframes.length));

/** O clipe no instante `t`, com o visual animado já no valor da hora (o mesmo clipe, se nada anima). */
export function lookClip<C extends Clip>(c: C, t: number): C {
  const list = moving(c);
  if (!list.length) return c;
  const out = { ...c } as C;
  const own = new Set<string>();
  for (const name of list) {
    const d = propDef(name)!;
    const raw = evalClipProp(c, name, t);
    let at = out as unknown as Record<string, unknown>;
    const path = d.look!;
    for (let i = 0; i < path.length - 1; i++) {
      const key = path.slice(0, i + 1).join('.');
      if (!own.has(key)) (at[path[i]] = { ...(at[path[i]] as object) }), own.add(key);
      at = at[path[i]] as Record<string, unknown>;
    }
    // A curva pode passar do ponto (mola): os limites da propriedade seguram.
    at[path[path.length - 1]] = d.rgb ? numToColor(raw) : Math.min(d.max, Math.max(d.min, raw));
  }
  if (out.kind === 'shape') out.shape.radius = Math.min(out.shape.radius, out.shape.width / 2, out.shape.height / 2);
  return out;
}
