// Roteiros em quadros que a IA mostrou no chat (o último de cada conversa) e a escolha
// "Roteiro antes de montar". Ficam no computador, como a conversa.
import { useSyncExternalStore } from 'react';
import { aiFpsChange, applyOps, OpValidationError, USER_ONLY_OPS, type Op } from '../core/operations';
import { MAX_SHOTS, normalizeScenes, type PreviewStep, previewSig, type Storyboard, type StoryScene, sceneWarnings, storyDuration } from '../core/storyboard';
import { session } from './store';

type Owner = 'claude' | 'codex' | 'desktop';

const KEY = 'diretor.chat.roteiros';
const ON_KEY = 'diretor.chat.roteiro-antes';
/** Os prints dos momentos ficam à parte: são grandes e só mudam quando a IA manda outro roteiro. */
const SHOTS_KEY = 'diretor.chat.roteiros.prints';

/** Print de um trecho: a imagem (JPEG em data URL) ou '' quando não saiu. */
type Shots = Record<string, string>;
/**
 * Os mesmos prints no tamanho do vídeo, para o zoom do print grande. Ficam só na memória: são grandes demais para o
 * localStorage, que também guarda a conversa. Depois de reiniciar, o zoom usa o print guardado.
 */
const sharpShots: Record<string, Shots> = {};

const state: { boards: Partial<Record<Owner, Storyboard>>; shots: Record<string, Shots>; rendering: Set<string>; on: boolean; version: number } = {
  boards: {},
  shots: {},
  rendering: new Set(),
  on: true,
  version: 0,
};
const listeners = new Set<() => void>();

function save(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(state.boards));
    localStorage.setItem(ON_KEY, state.on ? 'on' : 'off');
  } catch {
    /* sem armazenamento */
  }
}
/** Só os prints dos roteiros que ainda estão na tela. Sem espaço, ficam só na memória (a conversa não perde nada). */
function saveShots(): void {
  const live = new Set(Object.values(state.boards).map((b) => b?.id));
  for (const id of Object.keys(state.shots)) if (!live.has(id)) delete state.shots[id];
  for (const id of Object.keys(sharpShots)) if (!live.has(id)) delete sharpShots[id];
  try {
    localStorage.setItem(SHOTS_KEY, JSON.stringify(state.shots));
  } catch {
    try {
      localStorage.removeItem(SHOTS_KEY);
    } catch {
      /* sem armazenamento */
    }
  }
}
try {
  state.on = localStorage.getItem(ON_KEY) !== 'off';
  const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null');
  if (saved && typeof saved === 'object')
    for (const k of ['claude', 'codex', 'desktop'] as Owner[]) {
      const b = saved[k];
      if (b && typeof b.id === 'string' && Array.isArray(b.scenes)) state.boards[k] = b;
    }
  const shots = JSON.parse(localStorage.getItem(SHOTS_KEY) ?? 'null');
  if (shots && typeof shots === 'object') state.shots = shots;
} catch {
  /* começa vazio */
}

/** As etapas que a IA mandou com o roteiro, conferidas como no propose_edit (sem mudar o projeto). */
function readSteps(params: Record<string, unknown>): { steps: PreviewStep[]; baseRevision: number } | { error: string; message: string } | null {
  if (params.steps === undefined || params.steps === null) return null;
  if (!Array.isArray(params.steps) || !params.steps.length) return { error: 'invalid_param', message: 'steps: mande as etapas da edição (como no propose_edit), pelo menos uma.' };
  const baseRevision = params.baseRevision;
  if (typeof baseRevision !== 'number') return { error: 'invalid_param', message: 'Com steps, mande também baseRevision (a revisão do get_context).' };
  if (baseRevision !== session.project.revision)
    return { error: 'stale_revision', message: `A revisão do projeto agora é ${session.project.revision} (você usou ${baseRevision}). Leia get_context de novo.` };
  const steps: PreviewStep[] = [];
  let sim = session.project;
  for (const [i, raw] of params.steps.entries()) {
    const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const ops = Array.isArray(o.ops) ? (o.ops as Record<string, unknown>[]) : [];
    if (!ops.length) return { error: 'invalid_param', message: `Etapa ${i + 1} sem ops.` };
    const blocked = ops.find((op) => USER_ONLY_OPS.includes(op?.op as Op['op']));
    if (blocked) return { error: 'invalid_ops', message: `Etapa ${i + 1}: "${String(blocked.op)}" é só da interface. Peça ao usuário para fazer isso no editor.` };
    const fps = aiFpsChange(ops, session.project);
    if (fps) return { error: 'invalid_ops', message: `Etapa ${i + 1}: ${fps}` };
    try {
      sim = applyOps(sim, ops as unknown as Op[]).project;
    } catch (e) {
      const why = e instanceof OpValidationError || e instanceof Error ? e.message : String(e);
      return { error: 'invalid_ops', message: `Etapa ${i + 1}: ${why}` };
    }
    const label = typeof o.label === 'string' && o.label.trim() ? o.label.trim().slice(0, 80) : `Etapa ${i + 1}`;
    steps.push({ label, ...(typeof o.summary === 'string' && o.summary.trim() ? { summary: o.summary.trim() } : {}), ops });
  }
  return { steps, baseRevision };
}

/** Para o Claude de fora: as decisões que a pessoa toma no cartão do roteiro chegam pela caixa dele. */
const OUTSIDE_WAIT =
  `O que ele decidir no cartão (aprovar, escrever um ajuste embaixo de um print, pedir outro roteiro, descartar) chega a você por get_user_messages, com o pedido completo: espere com waitSeconds (ou chame no começo da sua próxima resposta). Não peça para ele copiar nada`;

function changed(): void {
  state.version++;
  save();
  for (const fn of listeners) fn();
}

const ownerKey = (o: Storyboard['owner']): Owner => o ?? 'desktop';

export const storyboards = {
  get: () => state,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  /** O roteiro da conversa (o do Claude Desktop aparece na aba do Claude). */
  forTab(kind: 'claude' | 'codex'): Storyboard | undefined {
    const own = state.boards[kind];
    const desk = kind === 'claude' ? state.boards.desktop : undefined;
    if (own && desk) return own.createdAt >= desk.createdAt ? own : desk;
    return own ?? desk;
  },
  /** O roteiro aprovado mais recente (para achar o trecho do roteiro de um pedaço marcado). */
  latestApproved(): Storyboard | undefined {
    return Object.values(state.boards)
      .filter((b): b is Storyboard => !!b && b.status === 'approved')
      .sort((a, b) => (b.approvedAt ?? 0) - (a.approvedAt ?? 0))[0];
  },
  setOn(on: boolean): void {
    state.on = on;
    changed();
  },
  update(id: string, patch: Partial<Pick<Storyboard, 'scenes' | 'status' | 'title' | 'approvedAt' | 'preview' | 'sent' | 'done'>>): void {
    for (const k of Object.keys(state.boards) as Owner[]) {
      const b = state.boards[k];
      if (b?.id === id) state.boards[k] = { ...b, ...patch };
    }
    changed();
  },
  /** Para os testes e o "Nova conversa". */
  clear(kind?: 'claude' | 'codex'): void {
    if (kind) delete state.boards[kind];
    else state.boards = {};
    changed();
    saveShots();
  },
  /** O print de um trecho: a imagem, '' quando não saiu, undefined quando ainda não foi feito. */
  shot(boardId: string, sceneId: string): string | undefined {
    return state.shots[boardId]?.[sceneId];
  },
  /** O print no tamanho do vídeo (para o zoom), quando foi feito nesta abertura do Diretor. */
  sharpShot(boardId: string, sceneId: string): string | undefined {
    return sharpShots[boardId]?.[sceneId] || undefined;
  },
  hasShots: (boardId: string): boolean => !!state.shots[boardId],
  rendering: (boardId: string): boolean => state.rendering.has(boardId),
  setRendering(boardId: string, on: boolean): void {
    if (on) state.rendering.add(boardId);
    else state.rendering.delete(boardId);
    state.version++;
    for (const fn of listeners) fn();
  },
  setShots(boardId: string, shots: Shots, sharp?: Shots): void {
    state.shots[boardId] = shots;
    if (sharp) sharpShots[boardId] = sharp;
    else delete sharpShots[boardId];
    saveShots();
    state.version++;
    for (const fn of listeners) fn();
  },
  /** propose_storyboard: guarda e mostra o roteiro (ou, com o roteiro desligado, deixa a IA montar direto). */
  propose(params: Record<string, unknown>, client: 'claude' | 'codex' | null): unknown {
    const title = typeof params.title === 'string' ? params.title.trim().slice(0, 120) : '';
    if (!title) return { error: 'invalid_param', message: 'Mande title: o nome do vídeo (ex.: "Showreel 15 s").' };
    const r = normalizeScenes(params.scenes);
    if ('error' in r) return { error: 'invalid_param', message: r.error };
    const edit = readSteps(params);
    if (edit && 'error' in edit) return edit;
    const p = session.project;
    const sb: Storyboard = {
      id: `rot_${Date.now().toString(36)}`,
      title,
      ...(typeof params.summary === 'string' && params.summary.trim() ? { summary: params.summary.trim().slice(0, 600) } : {}),
      ...(client ? { owner: client } : {}),
      projectId: p.id,
      width: p.settings.width,
      height: p.settings.height,
      scenes: r.scenes,
      status: state.on ? 'pending' : 'approved',
      createdAt: Date.now(),
      ...(state.on ? {} : { approvedAt: Date.now() }),
      ...(edit && state.on ? { preview: { baseRevision: edit.baseRevision, steps: edit.steps, sig: previewSig(r.scenes) } } : {}),
    };
    state.boards[ownerKey(sb.owner)] = sb;
    changed();
    const warnings = Object.values(sceneWarnings(sb.scenes));
    const base = { id: sb.id, duration: storyDuration(sb.scenes), scenes: sb.scenes.length, ...(warnings.length ? { warnings } : {}) };
    if (!state.on) {
      if (!edit) return { ...base, status: 'skipped', next: 'O usuário desligou o "Roteiro antes de montar": monte agora com propose_edit, seguindo este roteiro, uma etapa por trecho.' };
      // Sem roteiro antes, as etapas que vieram junto entram como uma edição comum (rascunho ou direto, como o usuário escolheu).
      const applied = session.propose({ baseRevision: edit.baseRevision, title, summary: sb.summary ?? '', steps: edit.steps as unknown as { label: string; summary?: string; ops: Op[] }[] });
      if (!applied.ok) return { error: applied.code, message: applied.message, details: applied.details };
      return { ...base, status: 'applied', proposalId: applied.proposal.id, next: `O usuário desligou o "Roteiro antes de montar": as etapas já entraram como a proposta ${applied.proposal.id}. Confira com render_draft e corrija com appendTo.` };
    }
    return {
      ...base,
      status: 'shown',
      ...(sb.preview ? { prints: Math.min(sb.scenes.length, MAX_SHOTS) } : {}),
      next: sb.preview
        ? `O roteiro e o print de cada trecho estão na tela do usuário (a folha com os prints vem junto). Confira se cada print bate com o pedido: se algum não bater, mande o roteiro de novo agora, com os steps corrigidos. Se baterem, NÃO edite: ${client ? 'termine a resposta com uma frase curta pedindo para ele conferir os prints' : `peça para ele conferir os prints. ${OUTSIDE_WAIT}`}. Se ele aprovar, o Diretor monta as suas etapas sozinho.`
        : client
          ? 'O roteiro está na tela do usuário, para ajustar e aprovar. NÃO edite agora: termine a resposta com uma frase curta pedindo para ele conferir. A aprovação (ou o pedido de outro roteiro) chega como a próxima mensagem.'
          : `O roteiro está na tela do usuário, para ajustar e aprovar. NÃO edite agora. ${OUTSIDE_WAIT}.`,
    };
  },
};

export function useStoryboards() {
  useSyncExternalStore(storyboards.subscribe, () => state.version);
  return state;
}

export type { Storyboard, StoryScene };
