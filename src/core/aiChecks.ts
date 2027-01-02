// Conferência obrigatória da IA: depois de uma edição em que o erro só aparece com o vídeo andando (texto atrás de uma
// pessoa, montagem com várias camadas), a resposta do propose_edit traz o que falta conferir, com o limite de "bom o
// bastante". Se a IA terminar sem conferir, o chat pede uma vez, sozinho. Aqui ficam as regras, sem interface.

import { isPersonMatte } from './mask';
import type { Clip, Project } from './model';
import { type Op, touchedClipIds } from './operations';

export type CheckTool = 'check_behind_person' | 'render_draft';

export interface AiCheck {
  key: string;
  tool: CheckTool;
  args: Record<string, unknown>;
  why: string;
  /** O limite de bom o bastante, em palavras. */
  enough: string;
}

/** Até quantos quadros com problema (fração) o texto atrás da pessoa passa. */
export const BEHIND_ENOUGH = 0.02;
/** Rodadas de conferir e corrigir: depois disso a IA para e conta o que sobrou. */
export const CHECK_ROUNDS = 3;
/** Camadas visuais novas numa proposta para ela contar como montagem. */
const MANY_LAYERS = 3;

const r2 = (n: number) => Math.round(n * 100) / 100;
/** Operações que não mudam o que se vê. */
const UNSEEN = new Set<string>(['addMedia', 'renameProject', 'setVideoKind', 'setCover', 'setShortPlan', 'addTag', 'updateTag', 'removeTag', 'numberTags']);

/** O que conferir depois destas operações. `p`: o projeto já com elas. */
export function requiredChecks(p: Project, ops: Op[]): AiCheck[] {
  const seen = ops.filter((o) => !UNSEEN.has(o.op));
  if (!seen.length) return [];
  const touched = new Set(touchedClipIds(seen));
  const out: AiCheck[] = [];
  const layers = p.clips.filter((c) => {
    const m = (c as { matte?: { clipId: string; mode: string } }).matte;
    return m && isPersonMatte(m as never) && (touched.has(c.id) || touched.has(m.clipId));
  });
  for (const c of layers.slice(0, 4))
    out.push({
      key: `atras:${c.id}`,
      tool: 'check_behind_person',
      args: { layerId: c.id },
      why: 'A camada passa atrás de uma pessoa: vão no cabelo e letra por cima do rosto só aparecem quadro a quadro.',
      enough: `até ${BEHIND_ENOUGH * 100}% dos quadros com problema (bad ÷ frames)`,
    });
  const added = new Set(seen.flatMap((o) => (o.op === 'addClip' && ['title', 'image', 'shape', 'video'].includes(o.clip.kind) && o.clip.id ? [o.clip.id] : [])));
  const fresh = p.clips.filter((c: Clip) => added.has(c.id));
  if (seen.filter((o) => o.op === 'addClip' && ['title', 'image', 'shape', 'video'].includes(o.clip.kind)).length >= MANY_LAYERS) {
    const span = fresh.length ? { start: r2(Math.min(...fresh.map((c) => c.start))), end: r2(Math.max(...fresh.map((c) => c.start + c.duration))) } : {};
    out.push({
      key: 'quadros',
      tool: 'render_draft',
      args: span,
      why: 'Montagem com várias camadas: piscada e buraco entre elas só aparecem com o vídeo andando.',
      enough: 'nenhuma piscada e nenhum buraco (troca e salto podem ficar, se forem de propósito)',
    });
  }
  return out;
}

/** A nota de uma conferência que terminou. null: ainda não terminou, ou deu erro. */
export function gradeCheck(tool: CheckTool, result: Record<string, unknown>): { key: string; ok: boolean; found: string } | null {
  if (result.error || (result.state !== undefined && result.state !== 'done')) return null;
  if (tool === 'check_behind_person') {
    // "Corrigir a pior mancha" (fixWorst) só testou uma correção: a conferência de verdade vem depois dela.
    if (result.spot) return null;
    const frames = Number(result.frames) || 0;
    const bad = Number(result.bad) || 0;
    if (result.checked === false) return { key: `atras:${String(result.layerId)}`, ok: true, found: 'não deu para conferir: a letra não encosta na pessoa' };
    return { key: `atras:${String(result.layerId)}`, ok: bad <= Math.floor(frames * BEHIND_ENOUGH), found: `${bad} de ${frames} quadros com problema` };
  }
  const issues = Array.isArray(result.issues) ? (result.issues as { kind?: string }[]) : [];
  const hard = issues.filter((i) => i.kind === 'piscada' || i.kind === 'buraco').length;
  return { key: 'quadros', ok: hard === 0, found: hard ? `${hard} piscada${hard > 1 ? 's' : ''} ou buraco${hard > 1 ? 's' : ''}` : 'sem piscada nem buraco' };
}

interface Owed {
  check: AiCheck;
  rounds: number;
  due: boolean;
}

/** O que cada IA ainda deve conferir no pedido atual. */
export class CheckLedger {
  private owed = new Map<string, Owed>();

  /** Pedido novo da pessoa: a conta de rodadas recomeça (o que ficou sem conferir continua devido). */
  begin(): void {
    for (const [k, o] of this.owed) if (o.due) o.rounds = 0;
      else this.owed.delete(k);
  }

  /** A IA mudou o projeto: o que conferir agora. Quem já gastou as rodadas não volta à lista. */
  add(checks: AiCheck[]): AiCheck[] {
    for (const c of checks) {
      const o = this.owed.get(c.key);
      if (!o) this.owed.set(c.key, { check: c, rounds: 0, due: true });
      else {
        o.check = c;
        o.due = o.rounds < CHECK_ROUNDS;
      }
    }
    return checks.filter((c) => this.owed.get(c.key)!.due);
  }

  /** Uma conferência terminou: passou, falta corrigir, ou acabaram as rodadas. null: não era devida. */
  done(tool: CheckTool, result: Record<string, unknown>): { ok: boolean; round: number; next: string } | null {
    const g = gradeCheck(tool, result);
    const o = g && this.owed.get(g.key);
    if (!g || !o) return null;
    o.rounds++;
    const round = o.rounds;
    if (g.ok) {
      o.due = false;
      return { ok: true, round, next: `Bom o bastante (${g.found}). Pode entregar e dizer o que conferiu.` };
    }
    if (round >= CHECK_ROUNDS) {
      o.due = false;
      return { ok: false, round, next: `Ainda ${g.found} depois de ${CHECK_ROUNDS} rodadas. Pare de tentar: entregue o melhor resultado e diga à pessoa, com clareza, em que segundos ficou o defeito.` };
    }
    return { ok: false, round, next: `Ainda não está bom (${g.found}; o limite é ${o.check.enough}). Corrija e confira de novo (rodada ${round + 1} de ${CHECK_ROUNDS}).` };
  }

  /** O que falta, se a camada ainda existe com o recorte (a pessoa pode ter desfeito). */
  due(p: Project): AiCheck[] {
    const out: AiCheck[] = [];
    for (const [k, o] of this.owed) {
      if (!o.due) continue;
      const id = o.check.args.layerId;
      const m = id === undefined ? null : (p.clips.find((c) => c.id === id) as { matte?: unknown } | undefined)?.matte;
      if (id !== undefined && !(m && isPersonMatte(m as never))) this.owed.delete(k);
      else out.push(o.check);
    }
    return out;
  }

  /** Já cobrado: não cobra de novo sem uma mudança nova. */
  drop(): void {
    for (const o of this.owed.values()) o.due = false;
  }
}

/** Como a lista vai na resposta do propose_edit. */
export const checksForAi = (checks: AiCheck[]): Record<string, unknown> => ({
  conferir: checks.map((c) => ({ tool: c.tool, args: c.args, why: c.why, goodEnough: c.enough })),
  conferirNota: `Obrigatório antes de dizer que terminou: rode cada conferência, corrija o que passar do limite e confira de novo, em até ${CHECK_ROUNDS} rodadas. Ao terminar, diga o que conferiu e o que sobrou.`,
});

/** O pedido que o chat manda sozinho quando a IA terminou sem conferir. */
export const checkReminder = (checks: AiCheck[]): string =>
  `[Pedido automático do Diretor] Você terminou sem conferir o resultado. Rode agora: ${checks.map((c) => `${c.tool} ${JSON.stringify(c.args)} (bom o bastante: ${c.enough})`).join('; ')}. Se passar do limite, corrija e confira de novo, em até ${CHECK_ROUNDS} rodadas. Não refaça o resto. Termine com uma frase dizendo o que conferiu e, se sobrou defeito, em que segundos.`;
