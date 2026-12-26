// Cortar os vídeos na batida: cada cena escolhida passa a durar um número de batidas da música, uma atrás da outra.
// Só o fim de cada vídeo anda (o começo da cena é o que a pessoa escolheu); o que vem depois acompanha, como em
// qualquer aparo, e a música fica onde está.

import { beatsOnTimeline } from './beats';
import { type Clip, type Project, type VideoClip, findClip, videoRow } from './model';
import type { Op } from './operations';
import { sourceEnd, speedOf } from './speed';
import { round } from './time';

/** Quantas batidas dura cada cena, ou "strong": cada cena vai até a próxima batida forte. */
export type BeatCutEvery = number | 'strong';

export interface BeatCutPlan {
  /** Um trimClip por vídeo que mudou, na ordem do tempo (cada um conta com os anteriores já feitos). */
  ops: Op[];
  /** Quantos vídeos ficaram com o corte na batida. */
  cut: number;
  /** Os que ficaram mais curtos que o pedido porque o arquivo acabou antes. */
  short: string[];
  /** Os que não mudaram: o arquivo não chega nem a uma batida, ou a música acabou. */
  skipped: string[];
  /** Por que não deu para fazer nada. */
  error?: string;
}

/** Uma cena nunca fica menor que isto (s): menos que isso é um piscar, não um corte. */
const MIN_SCENE = 0.2;

/** Os vídeos da fileira principal entre os escolhidos, na ordem do tempo. */
export function beatCutClips(p: Project, clipIds: readonly string[]): VideoClip[] {
  return clipIds
    .flatMap((id) => findClip(p, id) ?? [])
    .filter((c: Clip): c is VideoClip => c.kind === 'video' && !videoRow(c) && !c.freeze)
    .sort((a, b) => a.start - b.start);
}

/** As batidas que servem de régua: as da música e de qualquer som que não seja o dos próprios vídeos escolhidos. */
function ruler(p: Project, chosen: ReadonlySet<string>): { t: number; strong: boolean }[] {
  const out: { t: number; strong: boolean }[] = [];
  for (const b of beatsOnTimeline(p)) {
    if (chosen.has(b.clipId)) continue;
    const last = out[out.length - 1];
    if (last && b.t - last.t < 0.02) last.strong ||= !!b.strong;
    else out.push({ t: b.t, strong: !!b.strong });
  }
  return out;
}

export function planBeatCuts(p: Project, clipIds: readonly string[], every: BeatCutEvery): BeatCutPlan {
  const plan: BeatCutPlan = { ops: [], cut: 0, short: [], skipped: [] };
  const ids = beatCutClips(p, clipIds).map((c) => c.id);
  if (!ids.length) return { ...plan, error: 'Escolha os vídeos da faixa de vídeo que vão ser cortados na batida.' };
  if (every !== 'strong' && (!Number.isInteger(every) || every < 1 || every > 64)) return { ...plan, error: 'Quantas batidas cada cena dura: de 1 a 64.' };
  const beats = ruler(p, new Set(ids));
  if (!beats.length) return { ...plan, error: 'Ainda não há batidas marcadas na música: selecione a música e use "Achar batidas".' };
  if (every === 'strong' && !beats.some((b) => b.strong)) return { ...plan, error: 'Esta música não tem batidas fortes marcadas (todas soam parecidas): escolha um número de batidas.' };
  // Cada aparo empurra o que vem depois (o trimClip de um vídeo da fileira principal faz isso): `moved` é o quanto
  // os vídeos seguintes já andaram.
  let moved = 0;
  for (const id of ids) {
    const c = findClip(p, id) as VideoClip;
    const start = c.start + moved;
    // A batida em que a cena começa: a mais perto do começo dela.
    let k = 0;
    for (let i = 1; i < beats.length; i++) if (Math.abs(beats[i].t - start) < Math.abs(beats[k].t - start)) k = i;
    let j = every === 'strong' ? beats.findIndex((b, i) => i > k && b.strong && b.t - start >= MIN_SCENE) : k + every;
    if (j < 0 || j >= beats.length) {
      plan.skipped.push(id);
      continue;
    }
    // O arquivo acaba antes: fica com a última batida que cabe.
    const media = p.media.find((m) => m.id === c.mediaId);
    const room = Math.max(0, ((media?.duration ?? sourceEnd(c)) - sourceEnd(c)) / speedOf(c));
    const wanted = j;
    while (j > k && beats[j].t > start + c.duration + room + 1e-6) j--;
    if (beats[j].t - start < MIN_SCENE) {
      plan.skipped.push(id);
      continue;
    }
    if (j < wanted) plan.short.push(id);
    plan.cut++;
    // Para dentro do que o arquivo tem (o arredondamento nunca pede mais do que há).
    const delta = Math.min(Math.floor(room * 1000) / 1000, round(beats[j].t - (start + c.duration)));
    if (Math.abs(delta) < 1e-6) continue;
    plan.ops.push({ op: 'trimClip', clipId: id, edge: 'end', delta });
    moved = round(moved + delta);
  }
  return plan;
}
