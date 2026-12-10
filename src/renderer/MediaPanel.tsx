import { type MediaItem, type Project, newId, projectDuration } from '../core/model';
import type { Op } from '../core/operations';
import { Inspector } from './Inspector';
import { proxies, useProxies } from './proxies';
import { fmtTime, playback, session, useSession } from './store';
import { Icon, run, showToast } from './ui';
import { mediaUrl } from './video';
import { imagePool, isImagePath } from './images';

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
 * Importa arquivos (sem copiar nem alterar os originais) e põe cada um no fim da linha do tempo.
 * Com `timeline: 'ifEmpty'` (vídeos baixados), só vai para a linha do tempo se ela ainda não tem vídeo;
 * senão fica só na mídia do projeto. Devolve se todos entraram.
 */
export async function importPaths(paths: string[], opts: { timeline?: 'always' | 'ifEmpty' } = {}): Promise<boolean> {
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
    const hasVideo = p.clips.some((c) => c.kind === 'video');
    if (opts.timeline === 'ifEmpty' && hasVideo) {
      if (!run(ops, `Importar ${media.name}`)) all = false;
      continue;
    }
    if (!hasVideo) {
      // Exato (23.976… e não 23.98): arredondar faria a prévia e a exportação pegarem o quadro anterior.
      const fps = !p.fpsChosen && typeof info.fps === 'number' && info.fps >= 1 && info.fps <= 120 ? info.fps : undefined;
      if (p.formatChosen) {
        // Com formato escolhido, só a taxa automática segue o primeiro vídeo.
        if (fps && fps !== p.settings.fps) ops.push({ op: 'setCanvas', width: p.settings.width, height: p.settings.height, fps });
      } else {
        // Primeiro vídeo: o formato do projeto segue o vídeo (até 1920 de largura).
        // Vídeo em pé (celular) já chega com largura/altura de tela; o fps segue o do arquivo.
        const k = Math.min(1, 1920 / media.width, 1920 / media.height);
        const even = (n: number) => Math.max(16, Math.round((n * k) / 2) * 2);
        ops.push({ op: 'setCanvas', width: even(media.width), height: even(media.height), ...(fps ? { fps } : {}) });
      }
    }
    const videoEnd = Math.max(0, ...p.clips.filter((c) => c.kind === 'video').map((c) => c.start + c.duration));
    ops.push({ op: 'addClip', clip: { kind: 'video', mediaId: media.id, start: hasVideo ? videoEnd : 0 } });
    if (!run(ops, `Importar ${media.name}`)) all = false;
  }
  return all;
}

const musicEnd = (p: Project) => Math.max(0, ...p.clips.filter((c) => c.kind === 'audio').map((c) => c.start + c.duration));

export function LeftPanel({ tab, setTab }: { tab: 'media' | 'props'; setTab: (t: 'media' | 'props') => void }) {
  return (
    <div className="panel editor-library" id="editor-library">
      <div className="tabs">
        <button className={`tab ${tab === 'media' ? 'active' : ''}`} onClick={() => setTab('media')}>
          Mídia
        </button>
        <button className={`tab ${tab === 'props' ? 'active' : ''}`} onClick={() => setTab('props')}>
          Propriedades
        </button>
      </div>
      <div className="scroll">{tab === 'media' ? <MediaList /> : <Inspector />}</div>
    </div>
  );
}

export function MediaList() {
  const s = useSession();
  useProxies();
  const media = s.project.media;
  return (
    <>
      <button className="btn" style={{ width: '100%', height: 40 }} onClick={async () => importPaths((await window.diretor?.openMediaDialog()) ?? [])}>
        {Icon.plus} Adicionar mídia
      </button>
      {media.length === 0 && (
        <div className="empty">Importe um MP4, uma música (mp3, m4a, wav) para a faixa Música ou uma imagem (PNG, JPG) para a faixa Gráficos. O arquivo original nunca é alterado.</div>
      )}
      {media.map((m) => {
        const used = s.project.clips.some((c) => (c.kind === 'video' || c.kind === 'audio' || c.kind === 'image') && c.mediaId === m.id);
        const music = !(m.width > 0);
        if (m.still)
          return (
            <div
              key={m.id}
              className={`media-card ${used ? 'used' : ''}`}
              title="Clique duplo para pôr a imagem no ponto da agulha (faixa Gráficos)"
              onDoubleClick={() => run([{ op: 'addClip', clip: { kind: 'image', mediaId: m.id, start: playback.get().time } }], `Adicionar ${m.name}`)}
              data-testid="media-image"
            >
              <img src={mediaUrl(m.path)} alt="" />
              <div className="meta">
                <span style={{ color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.name}</span>
                <span>
                  {m.width}×{m.height}
                </span>
              </div>
            </div>
          );
        return (
          <div
            key={m.id}
            className={`media-card ${used ? 'used' : ''}`}
            title="Clique duplo para adicionar ao fim da linha do tempo"
            onDoubleClick={() => {
              if (music) run([{ op: 'addClip', clip: { kind: 'audio', mediaId: m.id, start: musicEnd(s.project) } }], `Adicionar ${m.name}`);
              else run([{ op: 'addClip', clip: { kind: 'video', mediaId: m.id, start: projectDuration(s.project) } }], `Adicionar ${m.name}`);
            }}
            data-testid={music ? 'media-music' : undefined}
          >
            {music ? <div className="music-thumb">{Icon.music}</div> : <video src={`${mediaUrl(m.path)}#t=0.5`} muted preload="metadata" />}
            <div className="meta">
              <span style={{ color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.name}</span>
              <span>{fmtTime(m.duration)}</span>
            </div>
            <ProxyLine path={m.path} />
          </div>
        );
      })}
    </>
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
