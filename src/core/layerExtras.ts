// O que qualquer camada de imagem (vídeo, título, imagem, forma) pode ganhar por cima do desenho dela:
// - sombra (`shadow`, e mais duas: `shadow2` e `shadow3`), com cor, distância, maciez, tamanho e força;
// - cópias (`repeat`), em fila, em grade, girando ou espalhadas, cada uma podendo entrar um pouco depois;
// - desfoque de movimento (`motionBlur`), o rastro que uma câmera de verdade deixa no que anda rápido;
// - o nível na frente (`level`, src/core/stack.ts), que passa por cima da ordem das faixas.

export interface LayerShadow {
  color: string;
  /** Para o lado e para baixo (px do projeto). */
  x: number;
  y: number;
  /** Maciez (px). */
  blur: number;
  /** Tamanho: quanto a sombra é maior (ou menor, negativo) que a camada, para cada lado (px). Com maciez 0, vira um anel. */
  spread: number;
  /** Força (0 a 100 %). */
  power: number;
}
export const DEFAULT_SHADOW: LayerShadow = { color: '#000000', x: 0, y: 16, blur: 32, spread: 0, power: 45 };
export const SHADOW_LIMITS = { x: [-500, 500], y: [-500, 500], blur: [0, 400], spread: [-100, 200], power: [0, 100] } as const;
/** As sombras da camada, da de cima para a de baixo (a 1ª aparece por cima das outras, como no CSS). */
export const SHADOW_KEYS = ['shadow', 'shadow2', 'shadow3'] as const;
export type ShadowKey = (typeof SHADOW_KEYS)[number];
/** As sombras ligadas e com força, da de cima para a de baixo. */
export const shadowsOf = (c: object): LayerShadow[] => SHADOW_KEYS.flatMap((k) => ((c as LayerExtras)[k]?.power ? [(c as LayerExtras)[k]!] : []));

/** Cópias da camada: a 1ª é ela mesma, e cada uma soma mais um passo. */
export interface LayerRepeat {
  /** Quantas ao todo (com a original). */
  count: number;
  /** Quantas por linha (0: todas numa fila só). */
  cols: number;
  /** De uma cópia para a seguinte (px). Na grade, x é entre colunas e y entre linhas. */
  x: number;
  y: number;
  /** Giro de uma para a seguinte (graus) em volta do meio da camada. */
  turn: number;
  /** Raio do círculo em que as cópias ficam (px): com `turn`, elas se espalham em volta do meio. */
  radius: number;
  /** Tamanho e opacidade de cada cópia em relação à de antes (%; 100 = igual). */
  size: number;
  fade: number;
  /** Cada cópia repete a animação da camada este tanto depois da de antes (s). */
  delay: number;
  /** Espalha: cada cópia sai do lugar até tantos px, gira até tantos graus e muda de tamanho até tantos %. */
  scatter: number;
  spin: number;
  vary: number;
  /** O sorteio: o mesmo número dá sempre o mesmo resultado. */
  seed: number;
}
export const DEFAULT_REPEAT: LayerRepeat = { count: 5, cols: 0, x: 120, y: 0, turn: 0, radius: 0, size: 100, fade: 100, delay: 0, scatter: 0, spin: 0, vary: 0, seed: 1 };
export const REPEAT_LIMITS: Record<keyof LayerRepeat, readonly [number, number]> = {
  count: [2, 200],
  cols: [0, 100],
  x: [-4000, 4000],
  y: [-4000, 4000],
  turn: [-360, 360],
  radius: [0, 4000],
  size: [1, 200],
  fade: [0, 100],
  delay: [0, 10],
  scatter: [0, 4000],
  spin: [0, 360],
  vary: [0, 100],
  seed: [0, 999_999],
};

export interface LayerExtras {
  shadow?: LayerShadow;
  shadow2?: LayerShadow;
  shadow3?: LayerShadow;
  repeat?: LayerRepeat;
  /** Desfoque de movimento (1 a 100): a parte do quadro em que a câmera fica aberta (50 = cinema). */
  motionBlur?: number;
  /** Quanto maior, mais na frente (0 ou sem: a ordem da faixa). Num grupo, leva as camadas dele. */
  level?: number;
  /** Espelhada: o desenho da camada virado na horizontal (`flipX`) ou de cabeça para baixo (`flipY`), no lugar dela. */
  flipX?: boolean;
  flipY?: boolean;
}
export const LEVEL_MAX = 50;

const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
/** Sempre "#rrggbb". */
const hex6 = (v: string) => (v.length === 4 ? `#${[...v.slice(1)].map((x) => x + x).join('')}` : v).toLowerCase();
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const r2 = (v: number) => Math.round(v * 100) / 100;
const within = (v: number, [a, b]: readonly [number, number]) => r2(Math.min(b, Math.max(a, v)));

export const canHaveExtras = (kind: string): boolean => kind === 'video' || kind === 'title' || kind === 'image' || kind === 'shape';
/** As cópias não valem para vídeo (cada uma pediria um vídeo tocando). */
export const canRepeat = (kind: string): boolean => kind === 'title' || kind === 'image' || kind === 'shape';

export function normalizeShadow(raw: unknown, base: LayerShadow = DEFAULT_SHADOW): LayerShadow | undefined {
  if (!isObj(raw)) return undefined;
  const out = { ...base };
  if (typeof raw.color === 'string' && COLOR.test(raw.color.trim())) out.color = hex6(raw.color.trim());
  for (const k of ['x', 'y', 'blur', 'spread', 'power'] as const) if (isNum(raw[k])) out[k] = within(raw[k], SHADOW_LIMITS[k]);
  return out;
}

export function normalizeRepeat(raw: unknown, base: LayerRepeat = DEFAULT_REPEAT): LayerRepeat | undefined {
  if (!isObj(raw)) return undefined;
  const out = { ...base };
  for (const k of Object.keys(REPEAT_LIMITS) as (keyof LayerRepeat)[])
    if (isNum(raw[k])) out[k] = k === 'count' || k === 'cols' || k === 'seed' ? Math.round(within(raw[k], REPEAT_LIMITS[k])) : within(raw[k], REPEAT_LIMITS[k]);
  return out;
}

/** A ordem por nível não vale para vídeo (ele tem as linhas dele e "na frente das imagens"). */
export const canHaveLevel = canRepeat;
/** Espelhar vale para vídeo, imagem e forma (num texto, as letras sairiam ao contrário). */
export const canFlip = (kind: string): boolean => kind === 'video' || kind === 'image' || kind === 'shape';
const normalizeLevel = (raw: unknown): number => (isNum(raw) ? Math.min(LEVEL_MAX, Math.max(0, Math.round(raw))) : 0);

export const normalizeMotionBlur = (raw: unknown): number => (isNum(raw) && raw > 0 ? Math.max(1, Math.round(Math.min(100, raw))) : 0);

/** Os campos que valem, lidos do projeto ou de uma camada nova. */
export function readExtras(kind: string, raw: unknown): LayerExtras {
  if (!canHaveExtras(kind) || !isObj(raw)) return {};
  const shadows = Object.fromEntries(SHADOW_KEYS.flatMap((k) => (normalizeShadow(raw[k]) ? [[k, normalizeShadow(raw[k])!]] : []))) as Pick<LayerExtras, ShadowKey>;
  const repeat = canRepeat(kind) ? normalizeRepeat(raw.repeat) : undefined;
  const blur = normalizeMotionBlur(raw.motionBlur);
  const level = canHaveLevel(kind) ? normalizeLevel(raw.level) : 0;
  const flip = canFlip(kind) ? { ...(raw.flipX === true ? { flipX: true } : {}), ...(raw.flipY === true ? { flipY: true } : {}) } : {};
  return { ...shadows, ...(repeat ? { repeat } : {}), ...(blur ? { motionBlur: blur } : {}), ...(level ? { level } : {}), ...flip };
}

export interface ExtrasChange {
  /** Muda só o que veio; null tira. */
  shadow?: Partial<LayerShadow> | null;
  shadow2?: Partial<LayerShadow> | null;
  shadow3?: Partial<LayerShadow> | null;
  repeat?: Partial<LayerRepeat> | null;
  motionBlur?: number | null;
  level?: number | null;
  flipX?: boolean | null;
  flipY?: boolean | null;
}

/** Aplica a mudança na camada (no lugar). */
export function changeExtras(c: { kind: string } & LayerExtras, s: ExtrasChange): void {
  if (!canHaveExtras(c.kind)) return;
  for (const k of SHADOW_KEYS) {
    if (s[k] === null) delete c[k];
    else if (s[k]) c[k] = normalizeShadow(s[k], c[k]);
  }
  if (s.repeat === null) delete c.repeat;
  else if (s.repeat && canRepeat(c.kind)) c.repeat = normalizeRepeat(s.repeat, c.repeat);
  if (s.motionBlur !== undefined) {
    const n = normalizeMotionBlur(s.motionBlur);
    if (n) c.motionBlur = n;
    else delete c.motionBlur;
  }
  if (s.level !== undefined && canHaveLevel(c.kind)) {
    const n = normalizeLevel(s.level);
    if (n) c.level = n;
    else delete c.level;
  }
  for (const k of ['flipX', 'flipY'] as const) {
    if (s[k] === undefined || !canFlip(c.kind)) continue;
    if (s[k]) c[k] = true;
    else delete c[k];
  }
}

/** O que está errado numa mudança (vazio: nada). */
export function extrasErrors(kind: string, s: { shadow?: unknown; shadow2?: unknown; shadow3?: unknown; repeat?: unknown; motionBlur?: unknown; level?: unknown; flipX?: unknown; flipY?: unknown }): string[] {
  const out: string[] = [];
  const given = (['shadow', 'shadow2', 'shadow3', 'repeat', 'motionBlur', 'level'] as const).filter((k) => s[k] !== undefined && s[k] !== null);
  if (given.length && !canHaveExtras(kind)) return [`${given.join(', ')} vale para vídeo, título, imagem e forma.`];
  const check = (name: string, v: unknown, limits: Record<string, readonly [number, number]>, color: boolean) => {
    if (!isObj(v)) return out.push(`${name} deve ser um objeto {${color ? 'color, ' : ''}${Object.keys(limits).join(', ')}} ou null (tira).`);
    for (const [k, x] of Object.entries(v)) {
      if (color && k === 'color') {
        if (typeof x !== 'string' || !COLOR.test(x.trim())) out.push(`${name}.color deve ser uma cor #rrggbb (a transparência é power).`);
      } else if (!(k in limits)) out.push(`${name}.${k} não existe (use ${[...(color ? ['color'] : []), ...Object.keys(limits)].join(', ')}).`);
      else if (!isNum(x) || x < limits[k][0] || x > limits[k][1]) out.push(`${name}.${k} vai de ${limits[k][0]} a ${limits[k][1]}.`);
    }
  };
  for (const k of SHADOW_KEYS) if (given.includes(k)) check(k, s[k], SHADOW_LIMITS, true);
  if (given.includes('repeat') && !canRepeat(kind)) out.push('repeat (cópias) vale para título, imagem, forma e grupo.');
  else if (given.includes('repeat')) check('repeat', s.repeat, REPEAT_LIMITS, false);
  if (given.includes('motionBlur') && (!isNum(s.motionBlur) || s.motionBlur < 0 || s.motionBlur > 100)) out.push('motionBlur (desfoque de movimento) vai de 0 a 100.');
  if (given.includes('level')) {
    if (!canHaveLevel(kind)) out.push('level (nível na frente) vale para título, imagem, forma e grupo.');
    else if (!Number.isInteger(s.level) || (s.level as number) < 0 || (s.level as number) > LEVEL_MAX) out.push(`level deve ser um inteiro de 0 (a ordem da faixa) a ${LEVEL_MAX} (o maior fica na frente).`);
  }
  for (const k of ['flipX', 'flipY'] as const) {
    if (s[k] === undefined || s[k] === null) continue;
    if (typeof s[k] !== 'boolean') out.push(`${k} (espelhar) deve ser true ou false.`);
    else if (!canFlip(kind)) out.push(`${k} (espelhar) vale para vídeo, imagem e forma.`);
  }
  return out;
}

/** Um número de 0 a 1 que é sempre o mesmo para o mesmo sorteio, a mesma cópia e o mesmo assunto. */
function chance(seed: number, i: number, what: number): number {
  let h = (seed * 374761393 + i * 668265263 + what * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export interface Copy {
  /** Deslocamento (px), giro (graus) e tamanho em volta do meio da camada. */
  x: number;
  y: number;
  turn: number;
  scale: number;
  opacity: number;
  /** Quanto a animação desta cópia começa depois (s). */
  delay: number;
}

/** Onde fica cada cópia. A primeira é a própria camada. */
export function repeatCopies(r: LayerRepeat): Copy[] {
  const out: Copy[] = [];
  for (let i = 0; i < r.count; i++) {
    const [col, row] = r.cols > 0 ? [i % r.cols, Math.floor(i / r.cols)] : [i, i];
    const turn = r.turn * i;
    const a = (turn * Math.PI) / 180;
    const rnd = (what: number) => (i ? chance(r.seed, i, what) * 2 - 1 : 0);
    out.push({
      x: r.x * col + (r.radius ? Math.sin(a) * r.radius : 0) + rnd(1) * r.scatter,
      y: r.y * row - (r.radius ? Math.cos(a) * r.radius : 0) + rnd(2) * r.scatter,
      turn: turn + rnd(3) * r.spin,
      scale: Math.max(0, (r.size / 100) ** i * (1 + (rnd(4) * r.vary) / 100)),
      opacity: (r.fade / 100) ** i,
      delay: r.delay * i,
    });
  }
  return out;
}

/** As cópias são camadas do instante (não existem no projeto): o id delas é o da camada com o número da cópia. */
export const copyId = (id: string, i: number): string => `${id}~${i}`;
export const originalId = (id: string): string => id.replace(/(~\d+)+$/, '');

/** Quantas vezes desenhar a camada dentro do quadro para o rastro sair liso, pelo tanto que ela anda nele (px do canvas). */
export const blurSamples = (px: number, max = 32): number => (px < 0.75 ? 1 : Math.min(max, Math.max(3, Math.ceil(px / 1.5))));
