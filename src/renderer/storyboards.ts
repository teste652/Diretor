// Roteiros em quadros que a IA mostrou no chat (o último de cada conversa) e a escolha
// "Roteiro antes de montar". Ficam no computador, como a conversa.
import { useSyncExternalStore } from 'react';
import { normalizeScenes, type Storyboard, type StoryScene, sceneWarnings, storyDuration } from '../core/storyboard';
import { session } from './store';

type Owner = 'claude' | 'codex' | 'desktop';

const KEY = 'diretor.chat.roteiros';
const ON_KEY = 'diretor.chat.roteiro-antes';

const state: { boards: Partial<Record<Owner, Storyboard>>; on: boolean; version: number } = { boards: {}, on: true, version: 0 };
const listeners = new Set<() => void>();

function save(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(state.boards));
    localStorage.setItem(ON_KEY, state.on ? 'on' : 'off');
  } catch {
    /* sem armazenamento */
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
} catch {
  /* começa vazio */
}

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
  update(id: string, patch: Partial<Pick<Storyboard, 'scenes' | 'status' | 'title' | 'approvedAt'>>): void {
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
  },
  /** propose_storyboard: guarda e mostra o roteiro (ou, com o roteiro desligado, deixa a IA montar direto). */
  propose(params: Record<string, unknown>, client: 'claude' | 'codex' | null): unknown {
    const title = typeof params.title === 'string' ? params.title.trim().slice(0, 120) : '';
    if (!title) return { error: 'invalid_param', message: 'Mande title: o nome do vídeo (ex.: "Showreel 15 s").' };
    const r = normalizeScenes(params.scenes);
    if ('error' in r) return { error: 'invalid_param', message: r.error };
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
    };
    state.boards[ownerKey(sb.owner)] = sb;
    changed();
    const warnings = Object.values(sceneWarnings(sb.scenes));
    const base = { id: sb.id, duration: storyDuration(sb.scenes), scenes: sb.scenes.length, ...(warnings.length ? { warnings } : {}) };
    if (!state.on)
      return { ...base, status: 'skipped', next: 'O usuário desligou o "Roteiro antes de montar": monte agora com propose_edit, seguindo este roteiro, uma etapa por trecho.' };
    return {
      ...base,
      status: 'shown',
      next: client
        ? 'O roteiro está na tela do usuário, para ajustar e aprovar. NÃO edite agora: termine a resposta com uma frase curta pedindo para ele conferir. A aprovação (ou o pedido de outro roteiro) chega como a próxima mensagem.'
        : 'O roteiro está na tela do usuário. NÃO edite agora: espere ele dizer que aprovou (ele pode colar aqui o roteiro com os ajustes).',
    };
  },
};

export function useStoryboards() {
  useSyncExternalStore(storyboards.subscribe, () => state.version);
  return state;
}

export type { Storyboard, StoryScene };
