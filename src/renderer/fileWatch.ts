// Arquivo da Mídia trocado por outro com o mesmo nome (a imagem salva por cima no editor de fotos, o vídeo renderizado
// de novo): o Diretor confere a data e o tamanho de cada arquivo ao abrir o projeto, ao voltar para a janela, antes de
// exportar e antes de a IA olhar o vídeo. O que mudou é lido de novo, e a prévia, as miniaturas, a onda e os trechos
// preparados dele são refeitos (cada um escuta `onFileChanged`, src/core/fileRev.ts). "Recarregar arquivo", no menu da
// Mídia, faz o mesmo na hora, mesmo com a data igual.
import { fileRev, reread, setFileRev } from '../core/fileRev';
import { missingFiles, missingIn } from '../core/missing';
import { type MediaFacts, pastTheEnd, withMediaFacts } from '../core/mediaFacts';
import type { Op } from '../core/operations';
import type { Project } from '../core/model';
import type { PrepPoint } from '../core/prepWatch';
import { imagePool, isImagePath } from './images';
import { session } from './store';
import { showToast } from './ui';

/** `s`: a data e o tamanho da última vez que o arquivo foi lido. `r`: a marca do conteúdo, se ele já mudou. */
type Known = { s: string; r?: string };
const KEY = 'diretor.arquivos';
/** Arquivos lembrados neste computador (os usados há mais tempo saem). */
const KEEP = 3000;
/** Um arquivo gravado há menos que isto pode ainda estar sendo gravado: espera ele parar de mudar. */
const FRESH_MS = 2000;
const SETTLE_MS = 400;
const SETTLE_TRIES = 20;
/** Exportando, ninguém troca de arquivo no meio: confere de novo depois. */
const BUSY_MS = 3000;

const known = new Map<string, Known>();
/** Trocados por um arquivo que não abre: não tenta de novo até ele mudar. */
const broken = new Map<string, string>();
/** O que foi lido de novo nesta sessão: um projeto na fila da exportação ainda tem os números de antes. */
const facts = new Map<string, MediaFacts>();

/** Os arquivos sendo lidos de novo agora. */
const reading = new Set<string>();

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const nameOf = (path: string) => path.split(/[\\/]/).pop() ?? path;
const pathsOf = (p: Project) => p.media.map((m) => m.path);

function restore(): void {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '[]') as [string, string, string?][];
    for (const [path, s, r] of saved) {
      known.set(path, r ? { s, r } : { s });
      if (r) setFileRev(path, r, false);
    }
  } catch {
    /* sem o que lembrar */
  }
}

function save(): void {
  try {
    while (known.size > KEEP) known.delete(known.keys().next().value!);
    localStorage.setItem(KEY, JSON.stringify([...known].map(([path, k]) => (k.r ? [path, k.s, k.r] : [path, k.s]))));
  } catch {
    /* sem armazenamento: vale até fechar */
  }
}

const remember = (path: string, k: Known) => {
  known.delete(path);
  known.set(path, k);
};

const stampOf = async (path: string): Promise<string | null> => (await window.diretor!.mediaStamps([path]))[path] ?? null;

/** Espera o arquivo parar de mudar (um programa ainda gravando). null: sumiu ou não parou. */
async function settled(path: string, stamp: string): Promise<string | null> {
  let cur: string | null = stamp;
  for (let i = 0; i < SETTLE_TRIES; i++) {
    if (cur && Math.abs(Date.now() - Number(cur.split('|')[1])) > FRESH_MS) return cur;
    await sleep(SETTLE_MS);
    const next = await stampOf(path);
    if (next && next === cur) return next;
    cur = next;
  }
  return null;
}

/** Lê o arquivo que está lá agora. A imagem já entra no lugar da antiga. */
async function read(path: string, rev: string): Promise<MediaFacts | null> {
  if (isImagePath(path)) {
    const r = await imagePool.reload(path, rev);
    return 'error' in r ? null : { width: r.width, height: r.height };
  }
  const r = (await window.diretor!.probeMedia(path)) as { duration: number; width: number; height: number; hasAudio: boolean } | { error: string } | null;
  return !r || 'error' in r ? null : { duration: r.duration, width: r.width, height: r.height, hasAudio: r.hasAudio };
}

/** O vídeo ou a música que entrou no lugar é mais curto: os clipes que passavam do fim ficam no tamanho que cabe. */
export function fitClips(paths: ReadonlySet<string>): string | null {
  const over = pastTheEnd(session.project, paths);
  if (!over.length) return null;
  const which = over.length === 1 ? `o clipe “${over[0].name}”` : `${over.length} clipes`;
  // Com um rascunho da IA aberto, uma edição aceitaria o rascunho junto: só avisa.
  if (session.openProposal) return `O arquivo novo é mais curto: ${which} ${over.length === 1 ? 'passa' : 'passam'} do fim dele.`;
  const r = session.dispatch(
    over.map(({ clipId, set }): Op => ({ op: 'updateClip', clipId, set })),
    'Encurtar para o arquivo novo',
  );
  return r.ok ? `O arquivo novo é mais curto: ${which} ${over.length === 1 ? 'ficou' : 'ficaram'} do tamanho dele (Ctrl+Z desfaz).` : null;
}

async function look(paths: string[], force: boolean): Promise<string[]> {
  const api = window.diretor;
  if (!api?.mediaStamps || !paths.length) return [];
  const list = [...new Set(paths)];
  const stamps = await api.mediaStamps(list);
  const opened = session.loads;
  const first = !missingFiles.checked(opened);
  const all = pathsOf(session.project).every((path) => path in stamps);
  const { lost, back } = missingFiles.note(list.map((path) => [path, !!stamps[path]] as const), all ? opened : undefined);
  const changed: string[] = [];
  const failed: string[] = [];
  let news = false;
  await Promise.all(
    list.map(async (path) => {
      const now = stamps[path];
      const k = known.get(path);
      // Não está lá: a prévia continua com o que tem, e quem precisa do arquivo avisa.
      if (!now) return;
      if (!k && !force) {
        // Visto pela primeira vez: o que foi lido até agora é deste arquivo.
        remember(path, { s: now });
        news = true;
        return;
      }
      if (!force && (k!.s === now || broken.get(path) === now)) return;
      const stamp = await settled(path, now);
      if (!stamp || (!force && k!.s === stamp)) return;
      const rev = force ? `${stamp}|${Date.now()}` : stamp;
      reading.add(path);
      const got = await read(path, rev).finally(() => reading.delete(path));
      if (!got) {
        broken.set(path, stamp);
        failed.push(path);
        return;
      }
      broken.delete(path);
      remember(path, { s: stamp, r: rev });
      facts.set(path, got);
      news = true;
      changed.push(path);
      setFileRev(path, rev);
    }),
  );
  // Voltou para o lugar (saiu da Lixeira, o HD foi ligado): o que não abria é lido de novo.
  for (const path of back) {
    if (changed.includes(path)) continue;
    if (isImagePath(path)) await imagePool.reload(path, fileRev(path));
    reread(path);
  }
  if (news) save();
  if (changed.length) session.refreshMedia(new Map(changed.map((path) => [path, facts.get(path)!])));
  const used = new Set(pathsOf(session.project));
  const mine = changed.filter((path) => used.has(path));
  const bad = failed.filter((path) => used.has(path));
  // Sumiu agora, com o projeto aberto (ao abrir, quem avisa é a janela de arquivos apagados: MissingFiles.tsx).
  const left = first ? [] : missingIn(session.project).filter((x) => lost.includes(x.media.path));
  const short = mine.length ? fitClips(new Set(mine)) : null;
  if (bad.length) showToast(`“${nameOf(bad[0])}” mudou no computador, mas o arquivo novo não abre. A prévia continua com o de antes.`, true, { ms: 7000 });
  else if (mine.length) {
    const what = mine.length === 1 ? `“${nameOf(mine[0])}” ${force ? 'foi carregado de novo.' : 'mudou no computador e foi carregado de novo.'}` : `${mine.length} arquivos mudaram no computador e foram carregados de novo.`;
    showToast(short ? `${what} ${short}` : what, false, { ms: short ? 8000 : 4500 });
  } else if (left.length) showToast(`${left.length === 1 ? `“${left[0].media.name}” não está` : `${left.length} arquivos do projeto não estão`} mais no computador. Veja no aviso amarelo, no alto.`, true, { ms: 7000 });
  return changed;
}

// Antes de qualquer endereço ou chave: um arquivo que já mudou numa sessão anterior continua com a marca dele.
restore();

let turn: Promise<unknown> = Promise.resolve();
let exporting: () => boolean = () => false;
let later: ReturnType<typeof setTimeout> | undefined;

function queue(paths: () => string[], force = false): Promise<string[]> {
  const mine = turn.then(() => look(paths(), force));
  turn = mine.catch(() => undefined);
  return mine.catch(() => []);
}

export const fileWatch = {
  /** O tamanho (bytes) que o arquivo tinha na última vez que o Diretor o viu, mesmo que ele não esteja mais lá. */
  sizeOf: (path: string): number | null => (known.has(path) ? Number(known.get(path)!.s.split('|')[0]) : null),
  /** Confere os arquivos do projeto aberto (ou só estes) e carrega de novo os que mudaram. Devolve os caminhos deles. */
  check(paths?: string[]): Promise<string[]> {
    if (exporting()) {
      clearTimeout(later);
      later = setTimeout(() => void fileWatch.check(), BUSY_MS);
      return Promise.resolve([]);
    }
    return queue(() => paths ?? pathsOf(session.project));
  },
  /** "Recarregar arquivo": lê de novo mesmo com a data igual. */
  async reload(path: string): Promise<boolean> {
    if (exporting()) {
      showToast('Uma exportação está em andamento: recarregue o arquivo quando ela terminar.', true);
      return false;
    }
    if (!(await window.diretor?.mediaStamps([path]))?.[path]) {
      showToast(`“${nameOf(path)}” não está mais no lugar dele no computador.`, true, { ms: 6000 });
      return false;
    }
    return (await queue(() => [path], true)).length > 0;
  },
  /** Em que ponto a conferência está (para quem espera por ela saber se ainda anda). */
  point(): PrepPoint {
    const list = [...reading];
    return { mark: list.join('|'), file: list[0] };
  },
  /** Antes de exportar: confere os arquivos deste projeto e o devolve com os números dos que mudaram. */
  async sync(p: Project): Promise<Project> {
    await queue(() => pathsOf(p));
    return withMediaFacts(p, facts);
  },
};

let started = false;

/** `busy`: há uma exportação em andamento (nada é trocado no meio dela). */
export function initFileWatch(busy: () => boolean): void {
  if (started) return;
  started = true;
  exporting = busy;
  // Projeto aberto e arquivo novo na Mídia.
  let media: Project['media'] | null = null;
  let loads = -1;
  const onSession = () => {
    if (session.project.media === media && session.loads === loads) return;
    const before = new Set(session.loads === loads ? media?.map((m) => m.path) : []);
    media = session.project.media;
    loads = session.loads;
    const fresh = media.map((m) => m.path).filter((path) => !before.has(path));
    if (fresh.length) void fileWatch.check(fresh);
  };
  onSession();
  session.subscribe(onSession);
  window.addEventListener('focus', () => void fileWatch.check());
}
