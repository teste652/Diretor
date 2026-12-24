// Comparar um vídeo exportado com outro (a referência): o gráfico de quanto muda em cada instante, os trechos diferentes e,
// dos piores, as duas imagens lado a lado com o mapa da diferença (src/main/compareVideos.ts).
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { VideoComparison } from '../core/compareVideos';
import { mediaFileKind } from '../shared/mediaFiles';
import './compare-videos.css';

type Compared = (VideoComparison & { error?: undefined }) | { error: string };
type Read = { path: string; duration: number; width: number; height: number; fps?: number };

interface Going {
  a: string;
  b: string;
  progress: number;
  result: Compared | null;
  /** De perto: acha uma borda que mudou poucos px. */
  close?: boolean;
}
let state: Going | null = null;
const listeners = new Set<() => void>();
const set = (s: Going | null) => {
  state = s;
  for (const fn of listeners) fn();
};

export function bytesToBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

const nameOf = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** As medidas dos dois e a comparação; erro com o motivo. */
export async function compareFiles(a: string, b: string, { fps: asked, ...opts }: { fps?: number; offset?: number; start?: number; end?: number; close?: boolean } = {}): Promise<Compared> {
  const api = window.diretor;
  if (!api?.videosCompare) return { error: 'Esta versão do Diretor não compara vídeos.' };
  const read = async (path: string): Promise<Read | { error: string }> => {
    if (mediaFileKind(path) !== 'video') return { error: `${nameOf(path)} não é um vídeo.` };
    const info = (await api.probeMedia(path)) as { duration: number; width: number; height: number; fps?: number } | { error: string } | null;
    if (!info || 'error' in info) return { error: `Não consegui abrir ${nameOf(path)}.` };
    return { path, ...info };
  };
  const [x, y] = [await read(a), await read(b)];
  if ('error' in x) return x;
  if ('error' in y) return y;
  // No passo do mais lento dos dois: um quadro repetido não conta como diferença.
  const fps = asked ?? Math.max(5, Math.min(60, x.fps || 30, y.fps || 30));
  return api.videosCompare({ path: x.path, width: x.width, height: x.height, duration: x.duration }, { path: y.path, width: y.width, height: y.height, duration: y.duration }, fps, opts);
}

/** Escolhe o outro vídeo e compara. */
export async function compareWith(a: string): Promise<void> {
  const b = (await window.diretor?.openMediaDialog('video'))?.[0];
  if (b) await compare(a, b);
}

async function compare(a: string, b: string, close = false): Promise<void> {
  const going: Going = { a, b, progress: 0, result: null, close };
  set(going);
  const off = window.diretor!.onCompareProgress((progress) => state?.a === a && state.b === b && !state.result && set({ ...state, progress }));
  const result = await compareFiles(a, b, { close });
  off();
  if (state?.a === a && state.b === b && state.close === close) set({ ...state, result });
}

const secs = (t: number) => `${(Math.round(t * 100) / 100).toString().replace('.', ',')} s`;
const pct = (v: number) => `${v < 10 ? v.toFixed(1).replace('.', ',') : Math.round(v)}%`;

export function CompareVideos() {
  const s = useSyncExternalStore(
    (fn) => (listeners.add(fn), () => void listeners.delete(fn)),
    () => state,
  );
  useEffect(() => {
    if (!s) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      set(null);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [!s]);
  if (!s) return null;
  return (
    <div className="modal-bg" onPointerDown={(e) => e.target === e.currentTarget && set(null)} data-testid="compare-card">
      <div className="cmp-card" role="dialog" aria-label="Comparar vídeos">
        <div className="cmp-head">
          <h3>Comparar vídeos</h3>
          <button className="btn icon" aria-label="Fechar" onClick={() => set(null)}>
            ✕
          </button>
        </div>
        <p className="hint">
          {nameOf(s.a)} e {nameOf(s.b)}
        </p>
        {!s.result && <p data-testid="compare-progress">Comparando quadro a quadro... {Math.round(s.progress * 100)}%</p>}
        {s.result && ('error' in s.result && s.result.error ? <p className="ex-item-note error">{s.result.error}</p> : <Result r={s.result as VideoComparison} />)}
        {s.result && !s.close && !s.result.error && (
          <button className="btn small" title="Olha os quadros grandes e aponta mudanças de poucos pixels, como a borda de um recorte (até 2 minutos de vídeo)" onClick={() => void compare(s.a, s.b, true)} data-testid="compare-close">
            Olhar de perto
          </button>
        )}
      </div>
    </div>
  );
}

function Result({ r }: { r: VideoComparison }) {
  // data: e não blob:, que a regra de conteúdo da janela não deixa em imagem.
  const url = useMemo(() => (r.sheet ? `data:image/png;base64,${bytesToBase64(r.sheet.png)}` : ''), [r]);
  const total = r.frames / r.fps;
  // Um valor por ponto do gráfico: o maior do pedaço, para um quadro só não sumir.
  const bars = useMemo(() => {
    const n = Math.min(r.percents.length, 240);
    return Array.from({ length: n }, (_, i) => Math.max(...r.percents.slice(Math.floor((i * r.percents.length) / n), Math.max(Math.floor((i * r.percents.length) / n) + 1, Math.floor(((i + 1) * r.percents.length) / n)))));
  }, [r]);
  const top = Math.max(r.min * 10, ...bars);
  const short = Math.abs(r.duration[0] - r.duration[1]) > 0.1;
  return (
    <>
      <p data-testid="compare-result">
        <b>{r.segments.length ? `${r.different} de ${r.frames} quadros mudam mais de ${String(r.min).replace('.', ',')}% da tela` : 'Os dois vídeos são iguais'}</b>
        {r.segments.length ? `, em ${r.segments.length} ${r.segments.length > 1 ? 'trechos' : 'trecho'}.` : ' (só o ruído da compressão muda).'}
        {short && ` As durações são diferentes (${secs(r.duration[0])} e ${secs(r.duration[1])}): comparei ${secs(total)}.`}
        {r.note && ` ${r.note}`}
      </p>
      <svg className="cmp-bars" viewBox={`0 0 ${bars.length} 100`} preserveAspectRatio="none" role="img" aria-label="Quanto da tela muda em cada instante">
        {bars.map((v, i) => (
          <rect key={i} x={i} width={1} y={100 - Math.max(1, (v / top) * 100)} height={Math.max(1, (v / top) * 100)} className={v > r.min ? 'off' : ''} />
        ))}
      </svg>
      <div className="cmp-scale">
        <span>0 s</span>
        <span>{secs(total)}</span>
      </div>
      {!!r.segments.length && (
        <ul className="cmp-list" data-testid="compare-segments">
          {r.segments.slice(0, 40).map((g) => (
            <li key={g.start}>
              {secs(g.start)} a {secs(g.end)}: até {pct(g.percent)} da tela (pior em {secs(g.worst)})
            </li>
          ))}
        </ul>
      )}
      {url && (
        <>
          <p className="hint">Os piores momentos ({r.sheet!.times.map(secs).join(', ')}): o primeiro vídeo, o segundo e, em claro, o que muda.</p>
          <img className="cmp-sheet" src={url} alt="Quadros dos dois vídeos e o mapa da diferença" data-testid="compare-sheet" />
        </>
      )}
    </>
  );
}
