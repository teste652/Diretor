// Arquivos da Mídia que não estão mais no computador (src/core/missing.ts): o aviso no alto (fica até resolver), a janela
// que abre sozinha ao abrir o projeto, o cartão na Mídia e o aviso na prévia. Localizar aponta o arquivo no lugar novo sem
// perder cortes, keyframes nem efeitos; nada sai do projeto sozinho, porque um HD desligado também faz o arquivo sumir.
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { fileKind, missingFiles, missingIn, type MissingItem, placesNearby } from '../core/missing';
import type { MediaItem, Project } from '../core/model';
import type { Op, RelinkFile } from '../core/operations';
import { fileWatch, fitClips } from './fileWatch';
import { imagePool } from './images';
import { projects, useProjects } from './projects';
import { proxies } from './proxies';
import { playback, session, useSession } from './store';
import { redoCuts, relinked } from './separate';
import { Icon, run, showToast } from './ui';
import { waves } from './waves';
import './missing-files.css';

export function useMissing(): typeof missingFiles {
  useSyncExternalStore(missingFiles.subscribe, missingFiles.version);
  return missingFiles;
}

const nameOf = (path: string) => path.split(/[\\/]/).pop() ?? path;
const dirOf = (path: string) => path.slice(0, Math.max(0, path.length - nameOf(path).length - 1)) || path;

// ---------- localizar ----------
async function readFile(path: string): Promise<RelinkFile | { error: string }> {
  const name = nameOf(path);
  if (/\.(png|jpe?g|webp|gif|bmp)$/i.test(path)) {
    const r = await imagePool.probe(path);
    return 'error' in r ? r : { path, name, duration: 0, width: r.width, height: r.height, hasAudio: false };
  }
  const r = (await window.diretor!.probeMedia(path)) as RelinkFile | { error: string } | null;
  if (!r) return { error: `Não consegui ler ${name}.` };
  return 'error' in r ? r : { path, name, duration: r.duration, width: r.width, height: r.height, hasAudio: r.hasAudio };
}

/** Os outros que sumiram e estão junto do que a pessoa achou, com o mesmo nome (e o mesmo tamanho, se ele é conhecido). */
async function findNearby(found: MediaItem, at: string): Promise<{ media: MediaItem; path: string }[]> {
  const others = missingIn(session.project).filter((x) => x.media.path !== found.path).map((x) => ({ media: x.media, places: placesNearby(found.path, at, x.media.path) }));
  if (!others.length) return [];
  const stamps = await window.diretor!.mediaStamps(others.flatMap((x) => x.places));
  return others.flatMap(({ media, places }) => {
    const size = fileWatch.sizeOf(media.path);
    const path = places.find((x) => stamps[x] && (size === null || Number(stamps[x]!.split('|')[0]) === size));
    return path ? [{ media, path }] : [];
  });
}

/** Aponta o arquivo para o lugar novo (e, junto, os outros que estiverem na mesma pasta). */
export async function relinkMedia(media: MediaItem, path: string): Promise<boolean> {
  const opened = session.loads;
  const file = await readFile(path);
  if ('error' in file) {
    showToast(file.error, true);
    return false;
  }
  const ops: Op[] = [];
  // O mesmo arquivo pode estar na Mídia mais de uma vez: todos os cartões dele vão junto.
  for (const m of session.project.media) if (m.path === media.path) ops.push({ op: 'relinkMedia', mediaId: m.id, file });
  const paths = new Set([path]);
  for (const near of await findNearby(media, path)) {
    const f = await readFile(near.path);
    if ('error' in f || (near.media.still ? false : f.width > 0 !== near.media.width > 0)) continue;
    ops.push({ op: 'relinkMedia', mediaId: near.media.id, file: f });
    paths.add(near.path);
  }
  if (session.loads !== opened) return false;
  if (!run(ops, paths.size === 1 ? `Localizar ${file.name}` : `Localizar ${paths.size} arquivos`)) return false;
  void redoCuts(relinked(ops));
  const short = fitClips(paths);
  const done = paths.size === 1 ? `“${file.name}” no lugar de novo.` : `Achei ${paths.size} arquivos nessa pasta: todos no lugar de novo.`;
  showToast(short ? `${done} ${short}` : done, false, { ms: short ? 8000 : 4500 });
  return true;
}

export async function locateMedia(media: MediaItem): Promise<boolean> {
  const path = await window.diretor?.locateMediaDialog(media.name, fileKind(media), media.path);
  return path ? relinkMedia(media, path) : false;
}

// ---------- exportar ----------
/** Os arquivos que faltam e sem os quais este vídeo não sai (o som guardado no preparo ainda serve). */
export function blocksExport(p: Project, audioOnly: boolean): MissingItem[] {
  return missingIn(p).filter((x) => x.clips > 0 && (fileKind(x.media) === 'audio' ? waves.status(x.media.path)?.state !== 'ready' : !audioOnly));
}

// ---------- janela ----------
let open = false;
const openListeners = new Set<() => void>();
export const missingDialog = {
  get: () => open,
  subscribe(fn: () => void): () => void {
    openListeners.add(fn);
    return () => openListeners.delete(fn);
  },
  set(v: boolean): void {
    if (open === v) return;
    open = v;
    for (const fn of openListeners) fn();
  },
};

/** "Continuar assim": a janela não abre mais sozinha por estes arquivos neste projeto (o aviso do alto continua). */
const LEFT_KEY = 'diretor.apagados.assim';
const leftId = (path: string) => `${session.filePath ?? ''}|${path}`;
const readLeft = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(LEFT_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
};
function leaveAs(items: MissingItem[]): void {
  try {
    localStorage.setItem(LEFT_KEY, JSON.stringify([...new Set([...readLeft(), ...items.map((x) => leftId(x.media.path))])].slice(-500)));
  } catch {
    /* sem armazenamento: a janela abre de novo na próxima vez */
  }
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many.replace('#', String(n)));
const clipsText = (n: number) => (n > 0 ? plural(n, 'No vídeo (1 clipe)', 'No vídeo (# clipes)') : 'Fora do vídeo, só na Mídia');

/** O aviso amarelo no alto: fica em qualquer tela enquanto faltar algum arquivo. */
export function MissingPill() {
  useMissing();
  const n = missingIn(useSession().project).length;
  if (!n) return null;
  return (
    <button type="button" className="btn missing-pill nodrag" onClick={() => missingDialog.set(true)} title="Arquivos deste projeto que foram apagados ou mudaram de pasta no computador. Clique para resolver." data-testid="missing-pill">
      ⚠ {n} <span className="missing-long">{plural(n, 'arquivo apagado', 'arquivos apagados')}</span>
    </button>
  );
}

/** Abre a janela sozinha, uma vez por projeto aberto, se falta algo que está no vídeo e a pessoa ainda não disse "Continuar assim". */
export function MissingFilesHost({ onRemove }: { onRemove: (m: MediaItem) => boolean }) {
  const s = useSession();
  useMissing();
  useProjects();
  const isOpen = useSyncExternalStore(missingDialog.subscribe, missingDialog.get);
  const offered = useRef(-1);
  const home = projects.isHome();
  const items = missingIn(s.project);
  const ready = !home && missingFiles.checked(session.loads);
  useEffect(() => {
    if (!ready || offered.current === session.loads) return;
    offered.current = session.loads;
    const left = new Set(readLeft());
    missingDialog.set(items.some((x) => x.clips > 0 && !left.has(leftId(x.media.path))));
  });
  // Tudo resolvido (localizado, tirado do projeto, ou o arquivo voltou): a janela fecha.
  useEffect(() => {
    if (isOpen && (home || !items.length)) missingDialog.set(false);
  }, [isOpen, home, items.length]);
  if (!isOpen || home || !items.length) return null;
  return <MissingDialog items={items} onRemove={onRemove} />;
}

function MissingDialog({ items, onRemove }: { items: MissingItem[]; onRemove: (m: MediaItem) => boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  const close = () => {
    leaveAs(items);
    missingDialog.set(false);
  };
  const unused = items.filter((x) => x.clips === 0);
  const one = items.length === 1;
  return (
    <dialog
      ref={ref}
      className="ph-confirm missing-dialog"
      aria-labelledby="missing-title"
      onCancel={(e) => (e.preventDefault(), close())}
      onKeyDown={(e) => e.stopPropagation()}
      data-testid="missing-dialog"
    >
      <div className="ph-confirm-box">
        <strong id="missing-title" className="ph-confirm-title">
          {plural(items.length, '1 arquivo não está mais no computador', '# arquivos não estão mais no computador')}
        </strong>
        <p>
          {one ? 'Ele foi apagado ou mudou' : 'Eles foram apagados ou mudaram'} de pasta.
          {unused.length < items.length && ` A prévia pode continuar com uma cópia leve, mas o vídeo final não sai sem ${one ? 'ele' : 'os que estão no vídeo'}.`}
        </p>
        <ul className="missing-list">
          {items.map(({ media, clips }) => (
            <li key={media.id} className="missing-row" data-testid="missing-row" data-media-id={media.id}>
              <div title={media.path}>
                <b>{media.name}</b>
                <small className={clips > 0 ? 'missing-used' : ''}>{clipsText(clips)}</small>
                <small>Estava em {dirOf(media.path)}</small>
              </div>
              <button type="button" className="btn small primary" onClick={() => void locateMedia(media)} title="Mostre onde ele está agora. Cortes, animações e efeitos continuam." data-testid="missing-locate">
                Localizar…
              </button>
              <button type="button" className="btn small" onClick={() => onRemove(media)} title="Tira da Mídia e da linha do tempo (Ctrl+Z desfaz)" data-testid="missing-remove">
                Tirar
              </button>
            </li>
          ))}
        </ul>
        <p className="missing-tip">Apagou sem querer? Tire da Lixeira e volte aqui: o Diretor reconhece sozinho.</p>
        <div className="ph-confirm-actions">
          {unused.length > 1 && (
            <button type="button" className="btn missing-drop" onClick={() => run(unused.map(({ media }): Op => ({ op: 'removeMedia', mediaId: media.id })), `Tirar ${unused.length} arquivos apagados`)} title="Só os que não estão na linha do tempo: o vídeo não muda (Ctrl+Z desfaz)" data-testid="missing-remove-unused">
              Tirar os {unused.length} fora do vídeo
            </button>
          )}
          <button type="button" className="btn" onClick={close} title="A janela não abre mais sozinha por estes arquivos. O aviso amarelo continua no alto." data-testid="missing-leave">
            Continuar assim
          </button>
        </div>
      </div>
    </dialog>
  );
}

/** No cartão da Mídia, embaixo do nome: o arquivo sumiu, com as duas saídas. */
export function MissingCard({ media, onRemove }: { media: MediaItem; onRemove: (m: MediaItem) => boolean }) {
  if (!useMissing().has(media.path)) return null;
  const light = proxies.originalMissing(media.path);
  return (
    <div className="missing-card" title={`Não está mais em ${media.path}${light ? '\nA prévia usa a cópia leve (540p); o vídeo final precisa do original.' : ''}`} data-testid="media-missing">
      ⚠ Arquivo apagado{light ? ': prévia pela cópia leve' : ''}
      <div>
        <button type="button" className="btn small" onClick={(e) => (e.stopPropagation(), void locateMedia(media))} onDoubleClick={(e) => e.stopPropagation()} data-testid="media-locate">
          Localizar…
        </button>
        <button type="button" className="btn small" onClick={(e) => (e.stopPropagation(), onRemove(media))} onDoubleClick={(e) => e.stopPropagation()}>
          Tirar
        </button>
      </div>
    </div>
  );
}

/** Na prévia, quando a agulha está num clipe cujo arquivo sumiu e não há cópia leve: diz por que não aparece nada. */
export function MissingNote({ project, style }: { project: Project; style?: React.CSSProperties }) {
  useMissing();
  useSyncExternalStore(proxies.subscribe, proxies.sourceVersion);
  const lost = missingIn(project).filter((x) => x.clips > 0 && proxies.pathFor(x.media) === x.media.path);
  const ids = new Map(lost.map((x) => [x.media.id, x.media]));
  const clips = ids.size ? project.clips.filter((c) => 'mediaId' in c && ids.has(c.mediaId)) : [];
  const at = useSyncExternalStore(playback.subscribe, () => {
    if (!clips.length) return null;
    const t = playback.get().time;
    const c = clips.find((x) => t >= x.start && t < x.start + x.duration);
    return c && 'mediaId' in c ? c.mediaId : null;
  });
  const media = at ? ids.get(at) : undefined;
  if (!media) return null;
  return (
    <div className="no3d-note" style={style} role="status" data-testid="missing-note">
      <span>
        <b>Falta o arquivo “{media.name}”.</b> Ele foi apagado ou mudou de pasta no computador.
      </span>
      <button className="btn small" onClick={() => void locateMedia(media)}>
        {Icon.folder} Localizar…
      </button>
    </div>
  );
}
