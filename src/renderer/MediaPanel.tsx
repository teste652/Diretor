import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { type MediaItem, type Project, isMusicClip, newId } from '../core/model';
import { freeVideoRow } from '../core/videoRows';
import { missingFiles } from '../core/missing';
import type { Op } from '../core/operations';
import { Inspector } from './Inspector';
import { pages } from './pages';
import { proxies, useProxies } from './proxies';
import { sourcePreview, useSourcePreview } from './sourcePreview';
import { fmtTime, playback, session, setCompare, useSession } from './store';
import { Icon, run, showToast } from './ui';
import { mediaUrl } from './video';
import { imagePool, isImagePath } from './images';
import { fileWatch } from './fileWatch';
import { locateMedia, MissingCard, useMissing } from './MissingFiles';
import { ContextMenu } from './ContextMenu';
import { addDrawingFile, isDrawingPath } from './drawings';
import { LayersPanel } from './LayersPanel';
import { revealClip, scrollToShow } from './reveal';
import { soundFxGallery } from './soundFx';
import { openScreenRecorder } from './ScreenRecorder';
import { addSoundOf } from './sounds';
import { putSoundItems } from './SoundLane';
import { loadMySounds, saveMySound } from './sounds';
import { soundNameFromFile } from '../core/mySounds';
import { styles, useStyles } from './stylesStudio';
import { shortFilter } from './shortFilterStudio';
import './media-workflow.css';

/** A imagem (PNG, JPG...) como item da Mídia, com o tamanho dela; null (com aviso) se não abrir. */
async function imageMedia(path: string): Promise<MediaItem | null> {
  const info = await imagePool.probe(path);
  const name = path.split(/[\\/]/).pop() ?? path;
  if ('error' in info) {
    showToast(`Não consegui abrir ${name}: ${info.error}`, true);
    return null;
  }
  return { id: newId('med'), path, name, duration: 0, width: info.width, height: info.height, hasAudio: false, still: true };
}

/** Imagem (PNG, JPG...): entra na mídia e como camada na faixa Gráficos, no ponto da agulha, por 5 s. */
export async function importImage(path: string, at: number, threeD = false): Promise<string | null> {
  const media = await imageMedia(path);
  if (!media) return null;
  const id = newId('img');
  const ok = run([{ op: 'addMedia', media }, { op: 'addClip', clip: { kind: 'image', id, mediaId: media.id, start: at, ...(threeD ? { threeD } : {}) } }], `Importar ${media.name}`);
  return ok ? id : null;
}

/**
 * Importa arquivos sem copiar os originais. `timeline` controla quando o vídeo também vira clipe,
 * incluindo o modo de biblioteca e o modo para baixar o primeiro vídeo de um projeto. No modo de
 * biblioteca ('never', o "Adicionar mídia" da Mídia) nada entra na linha do tempo, nem imagem nem
 * som: o arquivo fica só na Mídia e o + do cartão dele o põe na linha do tempo.
 */
export async function importPaths(paths: string[], opts: { timeline?: 'always' | 'ifEmpty' | 'never' } = {}): Promise<boolean> {
  const api = window.diretor;
  if (!api) return false;
  let all = true;
  // Um arquivo que o Diretor já conhecia pode ter mudado: entra como está agora.
  await fileWatch.check(paths);
  for (const path of paths) {
    // Um desenho não tem lugar na Mídia: entra na linha do tempo em camadas.
    if (isDrawingPath(path)) {
      if (!(await addDrawingFile(path))) all = false;
      continue;
    }
    if (isImagePath(path)) {
      if (opts.timeline === 'never') {
        const media = await imageMedia(path);
        if (!media || !run([{ op: 'addMedia', media }], `Importar ${media.name}`)) all = false;
      } else if (!(await importImage(path, playback.get().time))) all = false;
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
      if (opts.timeline !== 'never') ops.push({ op: 'addClip', clip: { kind: 'audio', mediaId: media.id, start: musicEnd(p) } });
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

function videoAppend(p: Project, media: MediaItem, sourceFps: unknown): { start: number; id: string; ops: Op[] } {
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
  const id = newId('vid');
  ops.push({ op: 'addClip', clip: { kind: 'video', id, mediaId: media.id, start } });
  return { start, id, ops };
}

/** O vídeo inteiro no fim da faixa Vídeo (o + do cartão e o "Pôr o vídeo inteiro" da prévia). */
export async function addVideo(media: MediaItem) {
  const opened = session.loads;
  const p = session.project;
  const needsFps = !p.fpsChosen && !p.clips.some((clip) => clip.kind === 'video');
  const info = needsFps ? await window.diretor?.probeMedia(media.path).catch(() => null) : null;
  const current = session.project;
  if (session.loads !== opened || !current.media.some((item) => item.id === media.id)) return;
  const { start, id, ops } = videoAppend(current, media, info?.fps);
  if (run(ops, `Adicionar ${media.name}`)) showAddedClip(start, id);
}

/** Só um pedaço do arquivo (marcado na prévia da mídia com Marcar início e Marcar fim) no fim da faixa Vídeo. */
export async function addVideoPart(media: MediaItem, from: number, to: number): Promise<boolean> {
  const opened = session.loads;
  const p = session.project;
  const needsFps = !p.fpsChosen && !p.clips.some((clip) => clip.kind === 'video');
  const info = needsFps ? await window.diretor?.probeMedia(media.path).catch(() => null) : null;
  const current = session.project;
  if (session.loads !== opened || !current.media.some((item) => item.id === media.id)) return false;
  const { start, id, ops } = videoAppend(current, media, info?.fps);
  const inn = Math.round(Math.max(0, Math.min(from, to)) * 1000) / 1000;
  const duration = Math.round((Math.min(media.duration, Math.max(from, to)) - inn) * 1000) / 1000;
  const last = ops[ops.length - 1];
  if (last.op === 'addClip') last.clip = { ...last.clip, in: inn, duration } as typeof last.clip;
  if (!run(ops, `Adicionar trecho de ${media.name}`)) return false;
  showAddedClip(start, id);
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
  const id = newId('vid');
  const ok = run([{ op: 'addClip', clip: { kind: 'video', id, mediaId: media.id, start, in: inn, duration, row } }], `Pôr ${media.name} por cima`);
  if (!ok) return false;
  showAddedClip(start, id);
  showToast('O vídeo entrou por cima, na agulha. Para ele surgir aos poucos: Propriedades › Animar › Aparecer.');
  return true;
}

function addImage(media: MediaItem) {
  const start = playback.get().time;
  const id = newId('img');
  if (run([{ op: 'addClip', clip: { kind: 'image', id, mediaId: media.id, start } }], `Adicionar ${media.name}`)) {
    showAddedClip(start, id);
  }
}

/** O + do cartão de áudio (e o clique duplo nele): o som na faixa Música, depois da última música (ou no começo). */
function addMusic(media: MediaItem) {
  const start = musicEnd(session.project);
  const id = newId('aud');
  if (run([{ op: 'addClip', clip: { kind: 'audio', id, mediaId: media.id, start } }], `Adicionar ${media.name}`)) showAddedClip(start, id);
}

/**
 * Tira o arquivo da Mídia do projeto e da linha do tempo. O arquivo no computador não é apagado,
 * e Ctrl+Z traz tudo de volta.
 */
export function removeMediaFromProject(media: MediaItem): boolean {
  const p = session.project;
  const n = p.clips.filter((c) => 'mediaId' in c && c.mediaId === media.id).length;
  const gone = missingFiles.has(media.path);
  if (n > 0 && !confirm(`Tirar “${media.name}” do projeto?\n\n${n === 1 ? 'O clipe dele na linha do tempo também sai.' : `Os ${n} clipes dele na linha do tempo também saem.`} ${gone ? 'Ctrl+Z desfaz.' : 'O arquivo continua no seu computador, e Ctrl+Z desfaz.'}`)) return false;
  if (sourcePreview.get()?.id === media.id) sourcePreview.close();
  const ok = run([{ op: 'removeMedia', mediaId: media.id }], `Tirar ${media.name} da mídia`);
  if (ok) showToast(`“${media.name}” saiu do projeto${gone ? ' (Ctrl+Z desfaz).' : '. O arquivo continua no computador (Ctrl+Z desfaz).'}`);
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

/** Abre as opções do arquivo perto do clique (ou embaixo do ⋯). */
type OpenMediaMenu = (media: MediaItem, x: number, y: number) => void;

/** O ⋯ do cartão da mídia: as mesmas opções do botão direito. */
function MoreMediaButton({ media, onMenu }: { media: MediaItem; onMenu: OpenMediaMenu }) {
  return (
    <button
      type="button"
      className="btn icon media-remove-button media-more-button"
      title="Mais opções: recarregar o arquivo, mostrar na pasta"
      aria-label={`Mais opções de ${media.name}`}
      data-testid="media-more"
      onClick={(e) => {
        e.stopPropagation();
        const r = e.currentTarget.getBoundingClientRect();
        onMenu(media, r.left, r.bottom + 4);
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      ⋯
    </button>
  );
}

function MediaMenu({ media, x, y, onClose }: { media: MediaItem; x: number; y: number; onClose: () => void }) {
  return (
    <ContextMenu
      x={x}
      y={y}
      height={media.still ? 150 : media.width > 0 ? 222 : 290}
      label={`Opções de ${media.name}`}
      testId="media-menu"
      onClose={onClose}
      items={[
        ...(missingFiles.has(media.path) ? [{ label: 'Localizar arquivo…', title: 'Mostre onde ele está agora. Cortes, animações e efeitos continuam.', act: () => void locateMedia(media), testId: 'media-menu-locate' }] : []),
        ...(media.still || media.width > 0 ? [] : [...putSoundItems(media, addMusic), 'line' as const]),
        ...(mediaKind(media) === 'audio'
          ? [{ label: 'Guardar nos meus sons', title: 'Guarda uma cópia em Sons e músicas › Meus sons, para usar em todos os projetos e pedir no chat (“põe o meu riser”).', act: () => void saveMySound({ path: media.path, name: soundNameFromFile(media.name), ...(media.credit ? { credit: media.credit } : {}) }), testId: 'media-menu-keep-sound' }]
          : []),
        ...(mediaKind(media) === 'video'
          ? [{ label: 'Adicionar como estilo', title: 'Analisa o design, as cores, os textos, as animações e os cortes deste vídeo e guarda em Estilos, para usar nos seus.', act: () => addAsStyle(media), testId: 'media-menu-style' }, { label: 'Avaliar como vídeo curto', title: 'Filtro de Vídeos Curtos: dá nota a cada critério com o segundo que justifica, um veredito e até três correções.', act: () => shortFilter.show('nova', media.id), testId: 'media-menu-filter' }, 'line' as const]
          : []),
        {
          label: 'Recarregar arquivo',
          title: 'Lê o arquivo de novo do computador e refaz a prévia dele. O Diretor já faz isso sozinho quando a data ou o tamanho mudam.',
          act: () => void fileWatch.reload(media.path),
          testId: 'media-menu-reload',
        },
        { label: 'Mostrar na pasta', act: () => void window.diretor?.showItem(media.path), testId: 'media-menu-reveal' },
        'line',
        { label: 'Tirar do projeto', act: () => void removeMediaFromProject(media), testId: 'media-menu-remove', danger: true },
      ]}
    />
  );
}

function addAsStyle(media: MediaItem) {
  styles.show('novo');
  void styles.addMedia(media);
}

/** Os vídeos que inspiram, guardados como estilo (enquanto analisa um, o botão diz). */
function StylesButton() {
  const { busy } = useStyles();
  return (
    <button className="btn media-sounds" title="Guarde o jeito de um vídeo que inspira você (design, cores, textos, cortes) e use nos seus" onClick={() => styles.show()} data-testid="media-styles">
      {busy ? <i className="st-spin" /> : Icon.spark} {busy ? 'Estilos: analisando…' : 'Estilos'}
    </button>
  );
}

/** A galeria de sons abre no botão da linha do tempo: na tela Mídia, vai antes para o Editar. Quem já guardou sons cai neles. */
function openSounds() {
  if (pages.get() === 'midia') pages.set('editar');
  void loadMySounds().then((mine) => requestAnimationFrame(() => soundFxGallery.openAt(mine.length ? 'meus' : 'prontos')));
}

/** Depois do +: a agulha no começo do clipe novo, no Editar, com a linha do tempo rolada até a faixa dele. */
function showAddedClip(start: number, clipId: string) {
  sourcePreview.close();
  if (playback.get().playing) playback.set({ playing: false });
  setCompare(false);
  playback.seek(start);
  pages.set('editar');
  revealClip(clipId);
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
  const missing = useMissing();
  const all = s.project.media;
  const kind = useSyncExternalStore(kindFilter.subscribe, kindFilter.get);
  const counts = { all: all.length, video: 0, audio: 0, image: 0 };
  for (const m of all) counts[mediaKind(m)]++;
  // Abas só quando há mais de um tipo; se o tipo escolhido acabar, volta para Tudo.
  const mixed = [counts.video, counts.audio, counts.image].filter((n) => n > 0).length > 1;
  const shown = mixed && counts[kind] > 0 ? kind : 'all';
  // Com muita mídia, uma busca pelo nome (sem diferença de acento e maiúscula).
  const [query, setQuery] = useState('');
  const [menu, setMenu] = useState<{ media: MediaItem; x: number; y: number } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const openMenu: OpenMediaMenu = (m, x, y) => setMenu({ media: m, x, y });
  const fold = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const q = fold(query.trim());
  const media = all.filter((m) => (shown === 'all' || mediaKind(m) === shown) && (!q || fold(m.name).includes(q)));

  // Arquivo novo na Mídia (pelo botão, arrastado para a janela, baixado ou trazido pela IA): a lista rola até ele e ele
  // brilha um pouco, para ninguém ter que procurar. Abrir outro projeto não conta como novo.
  const top = useRef<HTMLButtonElement>(null);
  const known = useRef<{ loads: number; ids: Set<string> } | null>(null);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set());
  const [reveal, setReveal] = useState<{ id: string; n: number } | null>(null);
  useLayoutEffect(() => {
    const before = known.current;
    known.current = { loads: session.loads, ids: new Set(all.map((m) => m.id)) };
    if (!before || before.loads !== session.loads) {
      setFresh((ids) => (ids.size ? new Set() : ids));
      return;
    }
    const added = all.filter((m) => !before.ids.has(m.id));
    if (!added.length) return;
    const last = added[added.length - 1];
    // O filtro por tipo ou a busca escondiam o arquivo novo: mostra de novo.
    if (kindFilter.get() !== 'all' && kindFilter.get() !== mediaKind(last)) kindFilter.set('all');
    if (q && !fold(last.name).includes(q)) setQuery('');
    setFresh((ids) => new Set([...ids, ...added.map((m) => m.id)]));
    setReveal((r) => ({ id: last.id, n: (r?.n ?? 0) + 1 }));
  }, [all]);
  useEffect(() => {
    if (!reveal) return;
    const box = top.current?.closest<HTMLElement>('.scroll');
    const card = box?.querySelector<HTMLElement>(`[data-media-id="${CSS.escape(reveal.id)}"]`);
    if (box && card) scrollToShow(box, card, 12);
  }, [reveal]);
  useEffect(() => {
    if (!fresh.size) return;
    const t = setTimeout(() => setFresh(new Set()), 2600);
    return () => clearTimeout(t);
  }, [fresh]);

  return (
    <>
      <button
        ref={top}
        className="btn media-sounds media-first"
        title="O arquivo entra aqui na Mídia. O + dele põe na linha do tempo."
        onClick={async () => importPaths((await window.diretor?.openMediaDialog()) ?? [], { timeline: 'never' })}
        data-testid="media-import"
      >
        {Icon.plus} Adicionar mídia
      </button>
      <button className="btn media-sounds" title="Sons prontos (batida, vento, clique, chiado de TV...) e músicas livres da internet" onClick={openSounds} data-testid="media-sounds">
        {Icon.music} Sons e músicas
      </button>
      <button className="btn media-sounds" title="Grava a tela inteira ou uma janela, com o som do computador e o microfone. O vídeo entra aqui na Mídia." onClick={openScreenRecorder} data-testid="media-record">
        {Icon.rec} Gravar a tela
      </button>
      <StylesButton />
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
        <div className="empty">Importe vídeos (MP4), músicas e áudios (mp3, m4a, wav) ou imagens (PNG, JPG). O + de cada um põe na linha do tempo. O arquivo original nunca é alterado.</div>
      )}
      {media.map((m) => {
        const used = s.project.clips.some((c) => (c.kind === 'video' || c.kind === 'audio' || c.kind === 'image') && c.mediaId === m.id);
        const isNew = fresh.has(m.id);
        if (m.still || m.width > 0) return <VisualMediaCard key={m.id} media={m} used={used} isNew={isNew} gone={missing.has(m.path)} onMenu={openMenu} />;
        return (
          <div
            key={m.id}
            className={`media-card media-music ${used ? 'used' : ''} ${isNew ? 'just-added' : ''} ${missing.has(m.path) ? 'file-gone' : ''}`}
            title="O + (ou clique duplo) põe na faixa Música, depois da última música"
            onDoubleClick={() => addMusic(m)}
            onContextMenu={(e) => (e.preventDefault(), openMenu(m, e.clientX, e.clientY))}
            data-testid="media-music"
            data-media-id={m.id}
          >
            <div className="music-thumb">{Icon.music}</div>
            <button
              type="button"
              className="btn icon media-add-button"
              title="Pôr na faixa Música, depois da última música"
              aria-label={`Adicionar ${m.name} à linha do tempo`}
              data-testid="media-add-to-timeline"
              onClick={(e) => {
                e.stopPropagation();
                // O 2º clique de um clique duplo no + não põe outra cópia.
                if (e.detail < 2) addMusic(m);
              }}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              {Icon.plus}
            </button>
            <div className="meta">
              <span style={{ color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.name}</span>
              <span>{fmtTime(m.duration)}</span>
            </div>
            <ProxyLine path={m.path} />
            <MissingCard media={m} onRemove={removeMediaFromProject} />
            <RemoveMediaButton media={m} />
            <MoreMediaButton media={m} onMenu={openMenu} />
          </div>
        );
      })}
      {menu && <MediaMenu {...menu} onClose={closeMenu} />}
    </>
  );
}

function VisualMediaCard({ media, used, isNew, gone, onMenu }: { media: MediaItem; used: boolean; isNew: boolean; gone: boolean; onMenu: OpenMediaMenu }) {
  const [adding, setAdding] = useState(false);
  const previewing = useSourcePreview()?.id === media.id;
  const src = mediaUrl(media.still ? media.path : proxies.fallbackPath(media));
  const keepSpaceOnButton = (e: React.KeyboardEvent) => {
    if (e.code === 'Space') e.stopPropagation();
  };
  return (
    <div className={`media-card media-visual ${used ? 'used' : ''} ${isNew ? 'just-added' : ''} ${gone ? 'file-gone' : ''}`} data-testid={media.still ? 'media-image' : 'media-video'} data-media-id={media.id} onContextMenu={(e) => (e.preventDefault(), onMenu(media, e.clientX, e.clientY))}>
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
        onClick={async (e) => {
          // O 2º clique de um clique duplo no + não põe outra cópia.
          if (e.detail > 1) return;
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
      {media.hasAudio && (
        <button
          type="button"
          className="btn icon media-remove-button media-sound-button"
          title="Só o som deste vídeo, na faixa Música, a partir da agulha"
          aria-label={`Só o som de ${media.name}`}
          onClick={(e) => {
            e.stopPropagation();
            addSoundOf(media);
          }}
          onKeyDown={keepSpaceOnButton}
          data-testid="media-sound-only"
        >
          {Icon.music}
        </button>
      )}
      <RemoveMediaButton media={media} />
      <MoreMediaButton media={media} onMenu={onMenu} />
      {!media.still && <ProxyLine path={media.path} />}
      <MissingCard media={media} onRemove={removeMediaFromProject} />
    </div>
  );
}

/** Situação da cópia leve (proxy) do vídeo: na fila, preparando, pronta ou sem proxy. Vídeo leve: nada. */
function ProxyLine({ path }: { path: string }) {
  const st = proxies.status(path);
  // O arquivo sumiu: quem diz é o MissingCard.
  if (!st || st.state === 'none' || missingFiles.has(path)) return null;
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
