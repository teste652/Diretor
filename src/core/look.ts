// O visual da camada com animação: largura, altura, cantos, cor, contorno, sombra, desfoque, espaço entre letras, neon...
// O valor parado mora no próprio clipe (shape.width, style.color, blur...), como sempre. Com pontos de animação, a
// propriedade vale no lugar dele: `lookClip` devolve o clipe do instante com os números já trocados, e quem desenha
// (prévia, placa de vídeo, 3D, exportação) lê os campos de sempre.

import type { AnimProp, Clip, Project } from './model';
import { PROPS, colorToNum, evalClipProp, numToColor, propDef } from './properties';
import { centerPoints, pointsNow } from './shapePath';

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
  // O vidro não tem o desfoque da forma: o dele é o glassBlur.
  if (prop === 'shapeBlur') return c.kind === 'shape' && !c.shape.glass;
  if (prop === 'lineBend') return c.kind === 'shape' && c.shape.points?.length === 2;
  if (prop === 'shapeAngle') return c.kind === 'shape' && !!c.shape.color2;
  if (prop === 'shapeRadialX' || prop === 'shapeRadialY' || prop === 'shapeRadialReach') return c.kind === 'shape' && !!c.shape.color2 && !!c.shape.radial;
  if (prop === 'shapeColor3At') return c.kind === 'shape' && !!c.shape.color2 && !!c.shape.color3;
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
  if (prop.startsWith('shadow')) return `{"${/^shadow[23]/.exec(prop)?.[0] ?? 'shadow'}":{}}`;
  if (prop.startsWith('dots')) return '{"shape":{"pattern":{"type":"dots","react":{"to":<id da onda>}}}}';
  if (prop.startsWith('glass')) return '{"shape":{"glass":{}}}';
  if (prop.startsWith('wave')) return 'uma Onda em círculo: addClip kind "shape" com "wave":{"out":<id>,"in":<id>}';
  if (prop.startsWith('neon')) return '{"style":{"neon":{}}}';
  if (prop === 'accentColor') return '{"style":{"accent":"#ffd400"}}';
  if (prop === 'textStroke') return '{"style":{"stroke":"#000000"}}';
  if (prop === 'lineBend') return '{"shape":{"points":[[-200,0],[200,0]]}} (uma linha de 2 pontos)';
  if (prop === 'shapeAngle' || prop === 'shapeColor2') return '{"shape":{"color2":"#rrggbb"}}';
  if (prop.startsWith('shapeRadial')) return '{"shape":{"color2":"#rrggbb","radial":true}}';
  if (prop === 'shapeColor3At') return '{"shape":{"color2":"#rrggbb","color3":"#rrggbb"}}';
  return '{"shape":{"stroke":"#ffffff","strokeWidth":8}}';
}

const moving = (c: Clip): string[] => NAMES.filter((n) => c.props[n]?.keyframes.length && hasLook(c, n));

export const hasLookMotion = (p: Project): boolean => p.clips.some((c) => NAMES.some((n) => c.props[n]?.keyframes.length));

/**
 * A curva da linha mudando com o tempo: as pontas ficam onde estão, e a caixa da forma (e com ela o meio da camada)
 * acompanha a barriga da curva.
 */
function bent<C extends Clip>(c: C, t: number): C {
  if (c.kind !== 'shape' || !c.props.lineBend?.keyframes.length || !hasLook(c, 'lineBend')) return c;
  const bend = evalClipProp(c, 'lineBend', t);
  const box = centerPoints(pointsNow(c.shape), { ...c.shape, bend });
  const k = evalClipProp(c, 'scale', t);
  const a = (evalClipProp(c, 'rotZ', t) * Math.PI) / 180;
  const at = (v: number): AnimProp => ({ value: v, keyframes: [] });
  return {
    ...c,
    shape: { ...c.shape, bend, points: box.points, width: box.width, height: box.height },
    props: { ...c.props, x: at(evalClipProp(c, 'x', t) + (box.x * Math.cos(a) - box.y * Math.sin(a)) * k), y: at(evalClipProp(c, 'y', t) + (box.x * Math.sin(a) + box.y * Math.cos(a)) * k) },
  };
}

/** O clipe no instante `t`, com o visual animado já no valor da hora (o mesmo clipe, se nada anima). */
export function lookClip<C extends Clip>(c: C, t: number): C {
  const list = moving(c);
  if (!list.length) return c;
  const out = { ...bent(c, t) } as C;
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
