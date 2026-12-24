/**
 * Luz da cena: a camada (título, imagem ou forma) pega a luz e a cor do que está atrás dela, como tinta escrita num
 * vidro. Por pixel, com o fundo desfocado: cor da camada × (ambiente + força × brilho do fundo) + cor do fundo × `tint`.
 * E o Desfoque da camada, para a borda ter a mesma maciez do vídeo.
 */
export interface SceneLight {
  /** A luz que a camada tem mesmo no escuro (1 = a cor dela). */
  ambient: number;
  /** Quanto o brilho do fundo ilumina a camada. */
  gain: number;
  /** Quanto da cor do fundo entra por cima. */
  tint: number;
  /** Desfoque do fundo ao medir a luz (px do projeto): pequeno segue cada reflexo, grande só a luz geral. */
  radius: number;
}

export const DEFAULT_SCENE_LIGHT: SceneLight = { ambient: 0.43, gain: 0.84, tint: 0.66, radius: 9 };
export const SCENE_LIGHT_LIMITS: Record<keyof SceneLight, [number, number]> = { ambient: [0, 2], gain: [0, 3], tint: [0, 2], radius: [0, 200] };
export const LAYER_BLUR_MAX = 100;

const KEYS = Object.keys(DEFAULT_SCENE_LIGHT) as (keyof SceneLight)[];
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Título, imagem e forma: as camadas que pegam a luz da cena. */
export const canHaveSceneLight = (kind: string): boolean => kind === 'title' || kind === 'image' || kind === 'shape';
/** Vídeo, título e imagem: o Desfoque da camada (a forma já tem o dela, shape.blur). */
export const canHaveLayerBlur = (kind: string): boolean => kind === 'video' || kind === 'title' || kind === 'image';

/** Os números que faltam vêm de `base` (os de agora) ou do padrão, dentro dos limites. null: não é uma luz. */
export function normalizeSceneLight(raw: unknown, base: SceneLight = DEFAULT_SCENE_LIGHT): SceneLight | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const out = { ...base };
  for (const k of KEYS) if (isNum(r[k])) out[k] = r3(Math.min(SCENE_LIGHT_LIMITS[k][1], Math.max(SCENE_LIGHT_LIMITS[k][0], r[k] as number)));
  return out;
}

export const normalizeLayerBlur = (raw: unknown): number => (isNum(raw) && raw > 0 ? r3(Math.min(LAYER_BLUR_MAX, raw)) : 0);

/** O que está errado numa mudança de sceneLight (vazio: nada). */
export function sceneLightErrors(v: unknown): string[] {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return ['sceneLight (luz da cena) deve ser {"ambient"?,"gain"?,"tint"?,"radius"?} ou null.'];
  const out: string[] = [];
  for (const [k, x] of Object.entries(v)) {
    const lim = SCENE_LIGHT_LIMITS[k as keyof SceneLight];
    if (!lim) out.push(`sceneLight.${k} não existe (use ${KEYS.join(', ')}).`);
    else if (!isNum(x) || x < lim[0] || x > lim[1]) out.push(`sceneLight.${k} vai de ${lim[0]} a ${lim[1]}.`);
  }
  return out;
}

/** Ilumina os pixels da camada `px` com o fundo já desfocado `back` (os dois RGBA, sem multiplicar pelo alfa). */
export function applySceneLight(px: Uint8ClampedArray, back: Uint8ClampedArray, s: SceneLight): void {
  for (let i = 0; i < px.length; i += 4) {
    // Sem nada atrás (a camada desenhada sozinha, como molde): fica como é.
    if (px[i + 3] === 0 || back[i + 3] === 0) continue;
    const [r, g, b] = [back[i], back[i + 1], back[i + 2]];
    const m = s.ambient + (s.gain * (0.2126 * r + 0.7152 * g + 0.0722 * b)) / 255;
    px[i] = px[i] * m + s.tint * r;
    px[i + 1] = px[i + 1] * m + s.tint * g;
    px[i + 2] = px[i + 2] * m + s.tint * b;
  }
}
