import { useState, useSyncExternalStore } from 'react';
import { type MediaItem, type Project, isMusicClip, newId } from '../core/model';
import { freeVideoRow } from '../core/videoRows';
import type { Op } from '../core/operations';
import { Inspector } from './Inspector';
import { pages } from './pages';
import { proxies, useProxies } from './proxies';
import { sourcePreview, useSourcePreview } from './sourcePreview';
import { fmtTime, playback, session, setCompare, useSession } from './store';
import { Icon, run, showToast } from './ui';
import { mediaUrl } from './video';
import { imagePool, isImagePath } from './images';
import { LayersPanel } from './LayersPanel';
import './media-workflow.css';

/** Imagem (PNG, JPG...): entra na mídia e como camada na faixa Gráficos, no ponto da agulha, por 5 s. */
export async function importImage(path: string, at: number, threeD = false): Promise<string | null> {
  const info = await imagePool.probe(path);
  const name = path.split(/[\\/]/).pop() ?? path;
  if ('error' in info) {
    showToast(`Não consegui abrir ${name}: ${info.error}`, true);
    return null;
  }
  const media: MediaItem = { id: newId('med'), path, name, duration: 0, width: info.width, height: info.height, hasAudio: false, still: true };
  const id = newId('img');
  const ok = run([{ op: 'addMedia', media }, { op: 'addClip', clip: { kind: 'image', id, mediaId: media.id, start: at, ...(threeD ? { threeD } : {}) } }], `Importar ${name}`);
  return ok ? id : null;
}

/**
 * Importa arquivos sem copiar os originais. `timeline` controla quando o vídeo também vira clipe,
 * incluindo o modo de biblioteca e o modo para baixar o primeiro vídeo de um projeto.
 */
export async function importPaths(paths: string[], opts: { timeline?: 'always' | 'ifEmpty' | 'never' } = {}): Promise<boolean> {
  const api = window.diretor;
  if (!api) return false;
  let all = true;
  for (const path of paths) {
    if (isImagePath(path)) {
      if (!(await importImage(path, playback.get().time))) all = false;
      continue;
    }
    const info = await api.probeMedia(path);
    if (info && 'error' in info) {
      showToast(String(info.error), true);
      return false;
    }
    if (!info) {
      showToast(`Não consegui ler ${path}`, true);
      all = false;
      continue;
    }
    const media: MediaItem = { id: newId('med'), path, name: info.name, duration: info.duration, width: info.width, height: info.height, hasAudio: info.hasAudio };
    const p = session.project;
    const ops: Op[] = [{ op: 'addMedia', media }];
    if (!(media.width > 0)) {
      // Só som: entra na faixa Música, depois da última música (ou no começo).
      ops.push({ op: 'addClip', clip: { kind: 'audio', mediaId: media.id, start: musicEnd(p) } });
      if (!run(ops, `Importar ${media.name}`)) all = false;
      continue;
    }
    if (opts.timeline !== 'never' && (opts.timeline !== 'ifEmpty' || !p.clips.some((clip) => clip.kind === 'video'))) {
      ops.push(...videoAppend(p, media, info.fps).ops);
    }
    if (!run(ops, `Importar ${media.name}`)) all = false;
  }
  return all;
}

const musicEnd = (p: Project) => Math.max(0, ...p.clips.filter((c) => isMusicClip(p, c)).map((c) => c.start + c.duration));

function videoAppend(p: Project, media: MediaItem, sourceFps: unknown): { start: number; ops: Op[] } {
  const videos = p.clips.filter((clip) => clip.kind === 'video');
  const start = Math.max(0, ...videos.map((clip) => clip.start + clip.duration));
  const ops: Op[] = [];
  if (!videos.length) {
    // O valor exato (23.976… e não 23.98) mantém prévia e exportação no mesmo quadro.
    const fps = !p.fpsChosen && typeof sourceFps === 'number' && sourceFps >= 1 && sourceFps <= 120 ? sourceFps : undefined;
    if (p.formatChosen) {
      if (fps && fps !== p.settings.fps) ops.push({ op: 'setCanvas', width: p.settings.width, height: p.settings.height, fps });
    } else {
      const scale = Math.min(1, 1920 / media.width, 1920 / media.height);
      const even = (size: number) => Math.max(16, Math.round((size * scale) / 2) * 2);
      ops.push({ op: 'setCanvas', width: even(media.width), height: even(media.height), ...(fps ? { fps } : {}) });
    }
  }
  ops.push({ op: 'addClip', clip: { kind: 'video', mediaId: media.id, start } });
  return { start, ops };
}

/** O vídeo inteiro no fim da faixa Vídeo (o + do cartão e o "Pôr o vídeo inteiro" da prévia). */
export async function addVideo(media: MediaItem) {
  const opened = session.loads;
  const p = session.project;
  const needsFps = !p.fpsChosen && !p.clips.some((clip) => clip.kind === 'video');
  const info = needsFps ? await window.diretor?.probeMedia(media.path).catch(() => null) : null;
  const current = session.project;
  if (session.loads !== opened || !current.media.some((item) => item.id === media.id)) return;
  const { start, ops } = videoAppend(current, media, info?.fps);
  if (run(ops, `Adicionar ${media.name}`)) showAddedClip(start);
}

/** Só um pedaço do arquivo (marcado na prévia da mídia com Marcar início e Marcar fim) no fim da faixa Vídeo. */
export async function addVideoPart(media: MediaItem, from: number, to: number): Promise<boolean> {
  const opened = session.loads;
  const p = session.project;
  const needsFps = !p.fpsChosen && !p.clips.some((clip) => clip.kind === 'video');
  const info = needsFps ? await window.diretor?.probeMedia(media.path).catch(() => null) : null;
  const current = session.project;
  if (session.loads !== opened || !current.media.some((item) => item.id === media.id)) return false;
  const { start, ops } = videoAppend(current, media, info?.fps);
  const inn = Math.round(Math.max(0, Math.min(from, to)) * 1000) / 1000;
  const duration = Math.round((Math.min(media.duration, Math.max(from, to)) - inn) * 1000) / 1000;
  const last = ops[ops.length - 1];
  if (last.op === 'addClip') last.clip = { ...last.clip, in: inn, duration } as typeof last.clip;
  if (!run(ops, `Adicionar trecho de ${media.name}`)) return false;
  showAddedClip(start);
  return true;
}

/**
 * Vídeo por cima de vídeo: o vídeo inteiro (ou só o pedaço de `from` a `to`) começando na agulha, numa linha de cima da
 * faixa Vídeo (a primeira livre naquele pedaço). Ele aparece por cima do que está embaixo; a opacidade e o Aparecer
 * fazem ele surgir aos poucos. Num projeto ainda sem vídeo, vai para a linha de baixo, como o "Pôr o vídeo inteiro".
 */
export async function addVideoOnTop(media: MediaItem, from?: number, to?: number): Promise<boolean> {
  const p = session.project;
  if (!p.clips.some((clip) => clip.kind === 'video')) return from === undefined || to === undefined ? (await addVideo(media), true) : addVideoPart(media, from, to);
  const start = Math.round(playback.get().time * 1000) / 1000;
  const inn = from === undefined || to === undefined ? 0 : Math.round(Math.max(0, Math.min(from, to)) * 1000) / 1000;
  const end = from === undefined || to === undefined ? media.duration : Math.min(media.duration, Math.max(from, to));
  const duration = Math.round((end - inn) * 1000) / 1000;
  if (!(duration > 0)) return false;
  const row = freeVideoRow(p.clips, start, duration, 1);
  const ok = run([{ op: 'addClip', clip: { kind: 'video', mediaId: media.id, start, in: inn, duration, row } }], `Pôr ${media.name} por cima`);
  if (!ok) return false;
  showAddedClip(start);
  showToast('O vídeo entrou por cima, na agulha. Para ele surgir aos poucos: Propriedades › Animar › Aparecer.');
  return true;
}

function addImage(media: MediaItem) {
  const start = playback.get().time;
  if (run([{ op: 'addClip', clip: { kind: 'image', mediaId: media.id, start } }], `Adicionar ${media.name}`)) {
    showAddedClip(start);
  }
}

/**
 * Tira o arquivo da Mídia do projeto e da linha do tempo. O arquivo no computador não é apagado,
 * e Ctrl+Z traz tudo de volta.
 */
export function removeMediaFromProject(media: MediaItem): boolean {
  const p = session.project;
  const n = p.clips.filter((c) => 'mediaId' in c && c.mediaId === media.id).length;
  if (n > 0 && !confirm(`Tirar “${media.name}” do projeto?\n\n${n === 1 ? 'O clipe dele na linha do tempo também sai.' : `Os ${n} clipes dele na linha do tempo também saem.`} O arquivo continua no seu computador, e Ctrl+Z desfaz.`)) return false;
  if (sourcePreview.get()?.id === media.id) sourcePreview.close();
  const ok = run([{ op: 'removeMedia', mediaId: media.id }], `Tirar ${media.name} da mídia`);
  if (ok) showToast(`“${media.name}” saiu do projeto. O arquivo continua no computador (Ctrl+Z desfaz).`);
  return ok;
}

/** Lixeira no cartão da mídia: tira do projeto, não do computador. */
function RemoveMediaButton({ media }: { media: MediaItem }) {
  return (
    <button
      type="button"
      className="btn icon media-remove-button"
      title="Tirar do projeto (da Mídia e da linha do tempo). O arquivo continua no computador."
      aria-label={`Tirar ${media.name} do projeto`}
      data-testid="media-remove"
      onClick={(e) => {
        e.stopPropagation();
        removeMediaFromProject(media);
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {Icon.trash}
    </button>
  );
}

function showAddedClip(start: number) {
  sourcePreview.close();
  if (playback.get().playing) playback.set({ playing: false });
  setCompare(false);
  playback.seek(start);
  pages.set('editar');
}

export type LeftTab = 'media' | 'layers' | 'props';

export function LeftPanel({ tab, setTab }: { tab: LeftTab; setTab: (t: LeftTab) => void }) {
  return (
    <div className="panel editor-library" id="editor-library">
      <div className="tabs">
        <button className={`tab ${tab === 'media' ? 'active' : ''}`} onClick={() => setTab('media')} data-testid="tab-media">
          Mídia
        </button>
        <button
          className={`tab ${tab === 'layers' ? 'active' : ''}`}
          onClick={() => setTab('layers')}
          title="Tudo o que está no vídeo, com o que a IA fez separado por etapa"
          data-testid="tab-layers"
        >
          Camadas
        </button>
        <button className={`tab ${tab === 'props' ? 'active' : ''}`} onClick={() => setTab('props')} data-testid="tab-props">
          Propriedades
        </button>
      </div>
      <div className="scroll">{tab === 'media' ? <MediaList /> : tab === 'layers' ? <LayersPanel openProps={() => setTab('props')} /> : <Inspector />}</div>
    </div>
  );
}

type MediaKind = 'video' | 'audio' | 'image';
export const mediaKind = (m: MediaItem): MediaKind => (m.still ? 'image' : m.width > 0 ? 'video' : 'audio');
const KINDS: { kind: MediaKind | 'all'; label: string; icon?: JSX.Element }[] = [
  { kind: 'all', label: 'Tudo' },
  { kind: 'video', label: 'Vídeos', icon: Icon.video },
  { kind: 'audio', label: 'Áudios', icon: Icon.music },
  { kind: 'image', label: 'Imagens', icon: Icon.image },
];
// O filtro escolhido vale para a Mídia do Editar e a da tela Mídia e Baixar, enquanto o app estiver aberto.
let kindNow: MediaKind | 'all' = 'all';
const kindListeners = new Set<() => void>();
const kindFilter = {
  get: () => kindNow,
  subscribe(listener: () => void) {
    kindListeners.add(listener);
    return () => kindListeners.delete(listener);
  },
  set(next: MediaKind | 'all') {
    kindNow = next;
    for (const listener of kindListeners) listener();
  },
};

export function MediaList() {
  const s = useSession();
  useProxies();
  const all = s.project.media;
  const kind = useSyncExternalStore(kindFilter.subscribe, kindFilter.get);
  const counts = { all: all.length, video: 0, audio: 0, image: 0 };
  for (const m of all) counts[mediaKind(m)]++;
  // Abas só quando há mais de um tipo; se o tipo escolhido acabar, volta para Tudo.
  const mixed = [counts.video, counts.audio, counts.image].filter((n) => n > 0).length > 1;
  const shown = mixed && counts[kind] > 0 ? kind : 'all';
  // Com muita mídia, uma busca pelo nome (sem diferença de acento e maiúscula).
  const [query, setQuery] = useState('');
  const fold = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const q = fold(query.trim());
  const media = all.filter((m) => (shown === 'all' || mediaKind(m) === shown) && (!q || fold(m.name).includes(q)));
  return (
    <>
      <button className="btn" style={{ width: '100%', height: 40 }} onClick={async () => importPaths((await window.diretor?.openMediaDialog()) ?? [], { timeline: 'never' })}>
        {Icon.plus} Adicionar mídia
      </button>
      {(mixed || all.length > 6) && (
        <div className="media-tools">
          {mixed && (
            <div className="media-kinds" role="group" aria-label="Mostrar só um tipo de arquivo">
              {KINDS.map(({ kind: k, label, icon }) => (
                <button
                  key={k}
                  type="button"
                  className={`chip-btn ${shown === k ? 'on' : ''}`}
                  aria-pressed={shown === k}
                  aria-label={`${label}: ${counts[k]}`}
                  title={k === 'all' ? 'Mostrar todos os arquivos' : `Mostrar só ${label.toLowerCase()}`}
                  disabled={counts[k] === 0}
                  onClick={() => kindFilter.set(k)}
                  data-testid={`media-kind-${k}`}
                >
                  {icon}
                  <span className={icon ? 'kind-label' : undefined}>{label}</span>
                  <b>{counts[k]}</b>
                </button>
              ))}
            </div>
          )}
          {all.length > 6 && (
            <input className="input media-search" placeholder={`Buscar entre ${all.length} arquivos…`} value={query} onChange={(e) => setQuery(e.target.value)} data-testid="media-search" />
          )}
        </div>
      )}
      {all.length > 0 && media.length === 0 && <div className="empty">Nenhum arquivo com “{query}” no nome{shown === 'all' ? '' : ' neste filtro'}.</div>}
      {all.length === 0 && (
        <div className="empty">Importe um MP4, uma música (mp3, m4a, wav) para a faixa Música ou uma imagem (PNG, JPG) para a faixa Gráficos. O arquivo original nunca é alterado.</div>
      )}
      {media.map((m) => {
        const used = s.project.clips.some((c) => (c.kind === 'video' || c.kind === 'audio' || c.kind === 'image') && c.mediaId === m.id);
        if (m.still || m.width > 0) return <VisualMediaCard key={m.id} media={m} used={used} />;
        return (
          <div
            key={m.id}
            className={`media-card media-music ${used ? 'used' : ''}`}
            title="Clique duplo para adicionar ao fim da linha do tempo"
            onDoubleClick={() => run([{ op: 'addClip', clip: { kind: 'audio', mediaId: m.id, start: musicEnd(s.project) } }], `Adicionar ${m.name}`)}
            data-testid="media-music"
          >
            <div className="music-thumb">{Icon.music}</div>
            <div className="meta">
              <span style={{ color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.name}</span>
              <span>{fmtTime(m.duration)}</span>
            </div>
            <ProxyLine path={m.path} />
            <RemoveMediaButton media={m} />
          </div>
        );
      })}
    </>
  );
}

function VisualMediaCard({ media, used }: { media: MediaItem; used: boolean }) {
  const [adding, setAdding] = useState(false);
  const previewing = useSourcePreview()?.id === media.id;
  const src = mediaUrl(media.path);
  const keepSpaceOnButton = (e: React.KeyboardEvent) => {
    if (e.code === 'Space') e.stopPropagation();
  };
  return (
    <div className={`media-card media-visual ${used ? 'used' : ''}`} data-testid={media.still ? 'media-image' : 'media-video'}>
      <button
        type="button"
        className="media-preview-button"
        onClick={() => sourcePreview.open(media)}
        onKeyDown={keepSpaceOnButton}
        title={`Ver prévia de ${media.name}`}
        aria-label={`Pré-visualizar ${media.name}`}
        aria-pressed={previewing}
      >
        {media.still ? <img src={src} alt="" /> : <video src={`${src}#t=0.5`} muted preload="metadata" />}
        <span className="meta">
          <span className="media-visual-name">{media.name}</span>
          <span>{media.still ? `${media.width}×${media.height}` : fmtTime(media.duration)}</span>
        </span>
      </button>
      <button
        type="button"
        className="btn icon media-add-button"
        title={media.still ? 'Adicionar no ponto da agulha' : 'Adicionar após o último vídeo'}
        aria-label={`Adicionar ${media.name} à linha do tempo`}
        data-testid="media-add-to-timeline"
        disabled={adding}
        onClick={async () => {
          if (media.still) {
            addImage(media);
            return;
          }
          setAdding(true);
          try {
            await addVideo(media);
          } finally {
            setAdding(false);
          }
        }}
        onKeyDown={keepSpaceOnButton}
      >
        {Icon.plus}
      </button>
      <RemoveMediaButton media={media} />
      {!media.still && <ProxyLine path={media.path} />}
    </div>
  );
}

/** Situação da cópia leve (proxy) do vídeo: na fila, preparando, pronta ou sem proxy. Vídeo leve: nada. */
function ProxyLine({ path }: { path: string }) {
  const st = proxies.status(path);
  if (!st || st.state === 'none') return null;
  if (st.state === 'ready')
    return (
      <div
        className="proxy-line ready"
        title={
          proxies.enabled()
            ? 'A prévia usa esta cópia leve. O vídeo exportado sai do original, na qualidade total.'
            : 'Pronto, mas a prévia está usando o original: clique em "Original", na barra da prévia, para usar o proxy.'
        }
        data-testid="proxy-ready"
      >
        {Icon.check} Proxy 540p pronto
      </div>
    );
  if (st.state === 'failed')
    return (
      <div className="proxy-line failed" title={`A prévia usa o original deste vídeo.${st.error ? ` Motivo: ${st.error}.` : ''}`}>
        Sem proxy: a prévia usa o original
      </div>
    );
  const pct = st.state === 'working' ? Math.round((st.progress ?? 0) * 100) : null;
  return (
    <div className="proxy-line working" title="Cópia leve (540p) só para a prévia, feita em segundo plano." data-testid="proxy-working">
      <span>{pct === null ? 'Proxy na fila' : `Preparando proxy… ${pct}%`}</span>
      <span className="bar">
        <i style={{ width: `${pct ?? 0}%` }} />
      </span>
    </div>
  );
}
