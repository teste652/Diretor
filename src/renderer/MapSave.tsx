// Salvar um mapa num arquivo só dele, para usar em outro programa: o vídeo da animação ou a imagem do mapa pronto. Sem o
// fundo do visual (Só o contorno, Só o lugar), os dois saem transparentes.

import { useSyncExternalStore } from 'react';
import { projectRange, rangeLook } from '../core/exportRange';
import { safeFileName, videoBitrate } from '../core/exportSettings';
import { type Project, findClip } from '../core/model';
import { cancelExport, exportProject } from './exporter';
import { renderStill } from './frameImage';
import { showToast } from './ui';

/** Quanto do vídeo já saiu (0 a 1), ou null: nada sendo salvo. Vale para a tela Mapa e para o painel ao mesmo tempo. */
let done: number | null = null;
const listeners = new Set<() => void>();
function setDone(v: number | null) {
  done = v;
  for (const fn of listeners) fn();
}
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** O projeto só com este mapa (o que já está nele e o que ele usa). */
export function onlyMap(p: Project, id: string): Project {
  const keep = new Set([id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const c of p.clips) {
      const up = (c as { parentId?: string }).parentId;
      if (up && keep.has(up) && !keep.has(c.id)) grew = !!keep.add(c.id);
    }
  }
  return structuredClone({ ...p, clips: p.clips.filter((c) => keep.has(c.id)) });
}

/** O mapa tem o fundo do visual atrás dele. */
const hasBackground = (p: Project, id: string): boolean => p.clips.some((c) => c.id === `${id}_fundo`);

async function saveVideo(p: Project, id: string, name: string): Promise<void> {
  const g = findClip(p, id)!;
  const { width, height, fps } = p.settings;
  const [from, to] = [g.start, g.start + g.duration];
  setDone(0);
  try {
    const r = await exportProject(
      { ...projectRange(p, from, to), name },
      {
        look: rangeLook(p, from, to),
        onProgress: (x) => setDone(x.frame / x.total),
        output: { width, height, fps, videoBitrate: videoBitrate(width, height, fps, 'alta'), audioBitrate: 0, quickSync: false, volume: 'original', content: 'video', alpha: !hasBackground(p, id) },
      },
    );
    if (r.ok) showToast(`Vídeo salvo: ${r.outPath?.split(/[\\/]/).pop()}`);
    else if (!r.cancelled) showToast(r.error ?? 'Não consegui salvar o vídeo.', true);
  } finally {
    setDone(null);
  }
}

async function saveImage(p: Project, id: string, name: string): Promise<void> {
  const api = window.diretor;
  const g = findClip(p, id)!;
  try {
    const path = await api?.frameChoosePath(`${name}.png`);
    if (!api || !path) return;
    // O mapa já pronto, no fim da animação.
    const png = await renderStill(p, Math.max(g.start, g.start + g.duration - 0.1), !hasBackground(p, id));
    const r = await api.frameWrite(path, new Uint8Array(await png.arrayBuffer()));
    if ('error' in r) showToast(r.error, true);
    else showToast(`Imagem salva: ${r.path.split(/[\\/]/).pop()}`);
  } catch (e) {
    showToast(e instanceof Error ? e.message : String(e), true);
  }
}

/** Os dois botões (`inline`: no rodapé da tela, sem a frase embaixo). `get` monta o projeto só com o mapa na hora do clique. */
export function MapSave({ get, clear, inline }: { get: () => { project: Project; id: string; name: string }; clear: boolean; inline?: boolean }) {
  const at = useSyncExternalStore(subscribe, () => done);
  const save = (how: typeof saveVideo) => {
    const { project, id, name } = get();
    void how(project, id, safeFileName(name));
  };
  if (at !== null)
    return (
      <div className="map-save" data-testid="map-saving">
        <span className="hint">Salvando o vídeo: {Math.round(at * 100)}%</span>
        <button className="btn small" onClick={() => void cancelExport()}>
          Cancelar
        </button>
      </div>
    );
  const how = clear ? 'Sai só o mapa, com o fundo transparente, para usar em outro programa.' : 'Sai só o mapa, com o fundo dele. Para sair transparente, desligue o fundo.';
  return (
    <>
      <div className="map-save">
        <button className={`btn ${inline ? '' : 'small'}`} title={`O mapa pronto, parado. ${how}`} onClick={() => save(saveImage)} data-testid="map-save-image">
          {inline ? 'Salvar imagem' : 'Imagem (.png)'}
        </button>
        <button className={`btn ${inline ? '' : 'small'}`} title={`A animação do mapa, sem som (${clear ? '.mov' : '.mp4'}). ${how}`} onClick={() => save(saveVideo)} data-testid="map-save-video">
          {inline ? 'Salvar vídeo' : `Vídeo (${clear ? '.mov' : '.mp4'})`}
        </button>
      </div>
      {!inline && <p className="hint">{how}</p>}
    </>
  );
}
export const mapIsClear = (p: Project, id: string): boolean => !hasBackground(p, id);
