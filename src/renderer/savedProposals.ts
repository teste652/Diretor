// Os rascunhos da IA sobrevivem ao reinício: o Diretor reinicia sozinho ao se atualizar (e pode fechar), e a
// proposta que esperava o Aceitar sumia junto (o Claude de fora recebia not_found no get_proposal). Ficam
// guardados por projeto e voltam quando o mesmo projeto abre de novo.
import type { SavedProposals } from '../core/session';
import { pathKey as keyOf } from '../core/projectList';
import { session } from './store';

const KEY = 'diretor.propostas';
/** Projetos guardados no máximo (os mais recentes). */
const MAX_PROJECTS = 8;

type Store = Record<string, SavedProposals & { at: number }>;

function read(): Store {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

function write(store: Store): void {
  // Sem espaço, os projetos mais antigos saem primeiro.
  let keys = Object.keys(store)
    .sort((a, b) => (store[b].at ?? 0) - (store[a].at ?? 0))
    .slice(0, MAX_PROJECTS);
  while (keys.length) {
    try {
      localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(keys.map((k) => [k, store[k]]))));
      return;
    } catch {
      keys = keys.slice(0, -1);
    }
  }
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* sem armazenamento */
  }
}

let lastKey = '';

/** A cada mudança da sessão: guarda quando mudam as propostas do projeto aberto (ou o que está gravado dele). */
function keep(): void {
  const path = session.filePath;
  const key = session.keptProposalsKey;
  // Sem proposta deste projeto (por exemplo, logo depois de abrir, antes de trazer de volta): o guardado fica.
  if (!path || !key || key === lastKey) return;
  const kept = session.proposalsToKeep();
  if (!kept) return;
  lastKey = key;
  const store = read();
  store[keyOf(path)] = { ...kept, at: Date.now() };
  write(store);
}

/** Liga a gravação (uma vez, no App). */
export function initSavedProposals(): () => void {
  return session.subscribe(keep);
}

/** O rascunho guardado deste projeto põe um mapa: os dados dos mapas têm de abrir antes dele. */
export function savedNeedsMaps(path: string): boolean {
  return /"op":"add(To)?Map"/.test(JSON.stringify(read()[keyOf(path)] ?? null));
}

/** O projeto fechado mudou de nome (`to`) ou foi excluído (null): os rascunhos vão junto. */
export function moveSavedProposals(from: string, to: string | null): void {
  const store = read();
  const kept = store[keyOf(from)];
  if (!kept) return;
  delete store[keyOf(from)];
  if (to) store[keyOf(to)] = kept;
  write(store);
}

/** Logo depois de abrir um projeto do disco: os rascunhos dele voltam. */
export function restoreSavedProposals(): number {
  const path = session.filePath;
  if (!path) return 0;
  try {
    return session.restoreProposals(read()[keyOf(path)]);
  } catch {
    // Guardado estragado: o projeto abre sem o rascunho, como antes.
    return 0;
  }
}
