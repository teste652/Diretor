// Atualização do Diretor: o que o processo principal (src/main/updater.ts) e a interface
// (src/renderer/appUpdate.ts) dividem. Aqui ficam só os tipos e as decisões, sem Electron, para o teste.

/** Onde a atualização está, para o botão "Procurar atualização" (tela Projetos e editor). */
export type UpdateState =
  /** Sem atualização automática (cópia de desenvolvimento ou testes): o botão não aparece. */
  | { phase: 'off' }
  | { phase: 'idle' }
  /** `manual`: a pessoa clicou em "Procurar atualização" (o resultado vira um aviso). */
  | { phase: 'checking'; manual: boolean }
  | { phase: 'latest'; at: number; manual: boolean }
  | { phase: 'downloading'; version: string; percent: number; totalMB: number }
  /** `auto`: pode reiniciar sozinho. false: esta versão já foi instalada uma vez e não pegou (só com a pessoa pedindo). */
  | { phase: 'ready'; version: string; auto: boolean }
  | { phase: 'installing'; version: string }
  | { phase: 'error'; message: string; at: number; manual: boolean };

/** Onde a pessoa estava quando o Diretor reiniciou para atualizar: ele volta para lá. */
export interface UpdateSpot {
  project: string | null;
  page: string | null;
  time: number;
}

/** O que a interface recebe uma vez, ao abrir. */
export interface UpdateStart {
  /** O Diretor acabou de ser atualizado para esta versão (aviso curto). */
  updatedTo: string | null;
  /** Reabrir este projeto, nesta tela e neste ponto (só logo depois de reiniciar para atualizar). */
  reopen: UpdateSpot | null;
  /** Sem mexer no Diretor por este tempo, com a versão nova pronta e nada em andamento, ele reinicia sozinho. */
  idleMs: number;
}

/** A marca gravada em <dados do app>/atualizacao-reabrir.json antes de instalar. */
export interface UpdateMarker {
  from: string;
  to: string;
  /** true: gravada ao reiniciar para instalar (com a janela fechando). false: só baixou (instala ao fechar). */
  installing: boolean;
  spot: UpdateSpot | null;
  at: number;
}

/** Reabrir o projeto só se o Diretor voltou logo (um reinício de atualização leva menos de 1 min). */
export const REOPEN_WINDOW_MS = 15 * 60_000;

/**
 * Lê a marca ao abrir. `failed`: o Diretor reiniciou para instalar esta versão e continua na antiga;
 * não reinicia sozinho por ela de novo (senão ficaria reiniciando sem parar).
 */
export function readMarker(m: UpdateMarker | null, current: string, now: number): { updatedTo: string | null; reopen: UpdateSpot | null; failed: string | null } {
  const none = { updatedTo: null, reopen: null, failed: null };
  if (!m || typeof m.to !== 'string' || typeof m.at !== 'number') return none;
  const recent = now - m.at >= 0 && now - m.at < REOPEN_WINDOW_MS;
  const spot = m.installing && recent && m.spot?.project ? m.spot : null;
  if (m.to === current && m.from !== current) return { updatedTo: current, reopen: spot, failed: null };
  if (m.to !== current && m.installing && recent) return { updatedTo: null, reopen: spot, failed: m.to };
  return none;
}

/** O Claude de fora pensa e confere entre uma chamada e outra: só depois deste tempo quieto ele não está mais no meio de um trabalho. */
export const OUTSIDE_WORK_MS = 10 * 60_000;
/** Chamadas que só olham ou esperam: um Claude de fora parado na escuta não segura a atualização. */
const NOT_WORK = new Set(['get_user_messages', 'get_chat_history', 'status', 'export_status', 'get_moments', 'get_styles', 'get_short_checks', 'get_speech']);
export const isWorkCall = (method: string): boolean => !NOT_WORK.has(method);

/** O que a interface sabe na hora em que a versão nova fica pronta. */
export interface ReadyContext {
  /** A tela Projetos está à vista. */
  home: boolean;
  /** Há um projeto aberto no editor (atrás da tela Projetos, ou à vista). */
  projectOpen: boolean;
  /** Nada foi mudado no projeto aberto desde que ele abriu (nem desfazer nem refazer). */
  untouched: boolean;
  /** Algo em andamento que um reinício interromperia (exportação, download, IA trabalhando...). */
  busy: string | null;
  /** false: esta versão já falhou uma vez; só com a pessoa pedindo. */
  auto: boolean;
}

/**
 * Versão nova pronta: 'auto' reinicia sozinho (com contagem e "Agora não"); 'wait' espera o que está em
 * andamento terminar e então reinicia sozinho; 'ask' pergunta (a pessoa está no meio de uma edição).
 * Na tela Projetos, ou com o projeto aberto e nada mexido ainda, não há nada a perder: atualiza sozinho.
 */
export function readyDecision(c: ReadyContext): 'auto' | 'wait' | 'ask' {
  if (!c.auto) return 'ask';
  const free = c.home || !c.projectOpen || c.untouched;
  if (!free) return 'ask';
  return c.busy ? 'wait' : 'auto';
}

/** A mensagem curta de um erro ao procurar ou baixar (o erro inteiro vai para o atualizacao.log). */
export function updateErrorText(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e ?? '');
  if (/ENOTFOUND|EAI_AGAIN|ENETUNREACH|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_NETWORK|ERR_CONNECTION|ERR_TIMED_OUT|net::/i.test(raw))
    return 'Sem internet, ou o GitHub não respondeu. Tente de novo daqui a pouco.';
  if (/\b(404|403)\b/.test(raw)) return 'O endereço das versões não respondeu (o GitHub pode estar fora do ar).';
  if (/sha512|checksum/i.test(raw)) return 'A versão nova veio com defeito no download. O Diretor baixa de novo na próxima procura.';
  if (/ENOSPC/i.test(raw)) return 'Sem espaço no disco para baixar a versão nova.';
  return 'Não deu para procurar a versão nova agora. Tente de novo daqui a pouco.';
}
