// Operação addShine: o Brilho de metal num passo só (src/core/shine.ts). Com clipId, o brilho vai DENTRO do clipe
// (videoFx: a área é o que o clipe desenha, ou só a cor escolhida nele); sem clipId, vira um bloco na faixa Efeitos e a
// área é tudo o que está no quadro (ou a cor escolhida nele). O trecho vem de at/duration ou de duas etiquetas.

import { effectPreset, EFFECT_PRESETS } from './effects';
import { canHaveVideoFx, findClip, type Project } from './model';
import type { Op, OpError } from './operations';
import { SHINE_LIMITS, SHINE_NUM_KEYS, shineErrors } from './shine';
import { tagTime } from './tags';
import { MIN_DURATION, round } from './time';

/** O tempo padrão para a faixa atravessar a área (s), sem duração nem etiquetas. */
export const SHINE_DEFAULT_DURATION = 1;

export const SHINE_PRESET_IDS = EFFECT_PRESETS.filter((e) => e.type === 'shine').map((e) => e.id);

export type AddShineSpec = {
  /** Com: o brilho vai dentro deste clipe (vídeo, imagem ou forma). Sem: um bloco na faixa Efeitos (o quadro todo). */
  clipId?: string;
  /** Onde a faixa começa a entrar (s da linha do tempo). Sem: o começo do clipe (ou 0). */
  at?: number;
  /** Quanto leva para atravessar (s). Sem: até a etiqueta toTag, ou 1 s (sem passar do fim do clipe). */
  duration?: number;
  /** As etiquetas do começo e do fim (id ou número): valem no lugar de at/duration. */
  fromTag?: string | number;
  toTag?: string | number;
  /** O modelo (brilho-metal, brilho-vidro, brilho-fino). Sem: brilho-metal. */
  preset?: string;
  /** Força (0 a 100). Sem: 100. */
  strength?: number;
  area?: 'all' | 'key';
  key?: Record<string, unknown>;
  angle?: number;
  /** "down" (de cima para baixo, o padrão) ou "up". */
  direction?: 'down' | 'up';
  width?: number;
  halo?: number;
  haloWidth?: number;
  streak?: number;
  streakGap?: number;
  streakWidth?: number;
  texture?: number;
  relief?: number;
  color?: string;
  fadeIn?: number;
  fadeOut?: number;
  /** Aparecer e sumir em quadros [entrada, saída] (no lugar de fadeIn/fadeOut). */
  fadeFrames?: [number, number];
  /** Sem clipId: o id do bloco novo. */
  id?: string;
};

export const ADD_SHINE_KEYS = [
  'clipId',
  'at',
  'duration',
  'fromTag',
  'toTag',
  'preset',
  'strength',
  'area',
  'key',
  'angle',
  'direction',
  'width',
  'halo',
  'haloWidth',
  'streak',
  'streakGap',
  'streakWidth',
  'texture',
  'relief',
  'color',
  'fadeIn',
  'fadeOut',
  'fadeFrames',
  'id',
];

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function tagOf(p: Project, ref: string | number) {
  return (p.tags ?? []).find((t) => t.id === ref || t.n === ref || (typeof ref === 'string' && String(t.n) === ref.trim()));
}

/** O trecho pedido, na linha do tempo (s). null: alguma etiqueta não existe (os erros dizem qual). */
function spanOf(p: Project, s: AddShineSpec): { start: number; end: number } | null {
  const c = s.clipId !== undefined ? findClip(p, s.clipId) : undefined;
  const at = (ref: string | number | undefined) => {
    if (ref === undefined) return undefined;
    const t = tagOf(p, ref);
    return t ? tagTime(p, t) : null;
  };
  const a = at(s.fromTag);
  const b = at(s.toTag);
  if (a === null || b === null) return null;
  const start = a ?? s.at ?? c?.start ?? 0;
  const clipEnd = c ? c.start + c.duration : Infinity;
  const end = b ?? (s.duration !== undefined ? start + s.duration : Math.min(start + SHINE_DEFAULT_DURATION, clipEnd));
  return { start: round(start), end: round(end) };
}

/** Os erros da operação (o que não dá para fazer e por quê). */
export function addShineErrors(p: Project, s: AddShineSpec): { code: OpError['code']; message: string }[] {
  const out: { code: OpError['code']; message: string }[] = [];
  const bad = (message: string) => out.push({ code: 'invalid_param', message });
  const range = (message: string) => out.push({ code: 'out_of_range', message });
  const c = s.clipId !== undefined ? findClip(p, s.clipId) : undefined;
  if (s.clipId !== undefined && !c) out.push({ code: 'target_not_found', message: `Clipe "${String(s.clipId)}" não existe nesta revisão.` });
  else if (c && !canHaveVideoFx(c)) bad('clipId: o brilho dentro do clipe vale para vídeo, imagem e forma (para um título, use o bloco por fora, sem clipId).');
  else if (c?.videoFx && effectPreset(c.videoFx.preset)?.type !== 'shine')
    bad(
      `O clipe já tem o efeito "${effectPreset(c.videoFx.preset)?.label ?? c.videoFx.preset}" dentro dele (é um por clipe): tire-o antes (updateClip videoFx null) ou use o brilho por fora (sem clipId).`,
    );
  if (s.preset !== undefined && !SHINE_PRESET_IDS.includes(s.preset)) bad(`preset: ${SHINE_PRESET_IDS.join(', ')}.`);
  if (s.at !== undefined && (!isNum(s.at) || s.at < 0)) range('at deve ser um número ≥ 0 (segundos da linha do tempo).');
  if (s.duration !== undefined && (!isNum(s.duration) || s.duration < MIN_DURATION || s.duration > 600))
    range(`duration (o tempo para atravessar) vai de ${MIN_DURATION} a 600 s.`);
  for (const k of ['fromTag', 'toTag'] as const) {
    const v = s[k];
    if (v === undefined) continue;
    if (typeof v !== 'string' && !isNum(v)) bad(`${k} deve ser o id ou o número de uma etiqueta.`);
    else if (!tagOf(p, v)) out.push({ code: 'target_not_found', message: `${k}: a etiqueta "${v}" não existe.` });
    else if (tagTime(p, tagOf(p, v)!) === null) bad(`${k}: a etiqueta "${v}" está presa num clipe que não existe mais.`);
  }
  if (s.toTag !== undefined && s.duration !== undefined) bad('Use toTag ou duration, não os dois.');
  if (s.fromTag !== undefined && s.at !== undefined) bad('Use fromTag ou at, não os dois.');
  if (s.strength !== undefined && (!isNum(s.strength) || s.strength < 0 || s.strength > 100)) range('strength (força) vai de 0 a 100.');
  if (s.direction !== undefined && s.direction !== 'down' && s.direction !== 'up') bad('direction: "down" (de cima para baixo) ou "up" (de baixo para cima).');
  if (s.fadeFrames !== undefined) {
    if (!Array.isArray(s.fadeFrames) || s.fadeFrames.length !== 2 || !s.fadeFrames.every((n) => isNum(n) && n >= 0 && n <= 300))
      bad('fadeFrames deve ser [entrada, saída], em quadros (0 a 300).');
    if (s.fadeIn !== undefined || s.fadeOut !== undefined) bad('Use fadeFrames ou fadeIn/fadeOut, não os dois.');
  }
  for (const m of shineErrors(shinePatch(p, s, false), '', false)) bad(m.replace(/^\./, ''));
  if (out.length) return out;
  const sp = spanOf(p, s);
  if (!sp) return out;
  if (sp.end - sp.start < MIN_DURATION - 1e-9)
    range(`O trecho do brilho precisa de pelo menos ${MIN_DURATION} s (de ${sp.start} a ${sp.end} s). Confira a ordem das etiquetas.`);
  if (c && (sp.start < c.start - 1e-6 || sp.end > c.start + c.duration + 1e-6))
    range(
      `O trecho (${sp.start} a ${sp.end} s) sai do clipe (${round(c.start)} a ${round(c.start + c.duration)} s): o brilho dentro do clipe fica dentro dele.`,
    );
  return out;
}

/** Os campos do brilho pedidos (no formato do ShineSettings), sem os que ficam com o modelo. */
function shinePatch(p: Project, s: AddShineSpec, fps = true): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (s.area !== undefined) out.area = s.area;
  if (s.key !== undefined) out.key = s.key;
  for (const k of SHINE_NUM_KEYS) if (s[k] !== undefined) out[k] = s[k];
  if (s.direction === 'up') out.reverse = true;
  if (s.color !== undefined) out.color = s.color;
  if (fps && Array.isArray(s.fadeFrames)) {
    const f = p.settings.fps || 30;
    const [lo, hi] = SHINE_LIMITS.fadeIn;
    out.fadeIn = Math.min(hi, Math.max(lo, round(s.fadeFrames[0] / f)));
    out.fadeOut = Math.min(hi, Math.max(lo, round(s.fadeFrames[1] / f)));
  }
  return out;
}

/** As operações comuns do brilho: updateClip com videoFx (dentro do clipe) ou addEffect (bloco na faixa Efeitos). */
export function addShineOps(p: Project, s: AddShineSpec): Op[] {
  const sp = spanOf(p, s)!;
  const preset = s.preset ?? 'brilho-metal';
  const amount = s.strength !== undefined ? Math.round(s.strength) : 100;
  const shine = shinePatch(p, s);
  const c = s.clipId !== undefined ? findClip(p, s.clipId) : undefined;
  if (c) {
    const from = round(sp.start - c.start);
    const to = round(sp.end - c.start);
    // Um brilho novo no lugar do que havia (sem herdar o que foi mexido no outro).
    const ops: Op[] = canHaveVideoFx(c) && c.videoFx ? [{ op: 'updateClip', clipId: c.id, set: { videoFx: null } }] : [];
    ops.push({ op: 'updateClip', clipId: c.id, set: { videoFx: { preset, amount, from: Math.max(0, from), to: Math.min(round(c.duration), to), shine } } });
    return ops;
  }
  return [{ op: 'addEffect', effect: preset, at: sp.start, duration: round(sp.end - sp.start), amount, shine, ...(s.id !== undefined ? { id: s.id } : {}) }];
}
