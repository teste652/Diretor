// Desenho em SVG do computador (logo, ícone, ilustração): entra na linha do tempo já em camadas, uma por pedaço, dentro
// de um grupo (src/core/svgImport.ts). Vale no Adicionar mídia, no arrastar para a janela, em Adicionar › Desenhos e para a IA.

import { newId } from '../core/model';
import { drawingLeft } from '../core/svgImport';
import { round } from '../core/time';
import { mediaFileKind } from '../shared/mediaFiles';
import { revealClip } from './reveal';
import { playback, session } from './store';
import { showToast } from './ui';
import { mediaUrl } from './video';

export const isDrawingPath = (path: string) => mediaFileKind(path) === 'drawing';

export interface ImportedDrawing {
  id: string;
  name: string;
  parts: number;
  /** O que o arquivo tem e não veio. */
  left: string[];
}

/** Põe o desenho na agulha e escolhe ele. `draw`: os contornos se desenham sozinhos neste tempo (s). */
export async function importDrawing(path: string, opts: { name?: string; draw?: number } = {}): Promise<ImportedDrawing | { error: string }> {
  const file = path.split(/[\\/]/).pop() ?? path;
  const opened = session.loads;
  let svg: string;
  try {
    const r = await fetch(mediaUrl(path));
    if (!r.ok) return { error: `Não consegui abrir ${file}.` };
    svg = await r.text();
  } catch {
    return { error: `Não consegui abrir ${file}.` };
  }
  if (session.loads !== opened) return { error: 'O projeto aberto mudou enquanto o desenho era lido.' };
  const id = newId('grp');
  const name = (opts.name ?? file.replace(/\.svg$/i, '')).slice(0, 80);
  const res = session.dispatch([{ op: 'addDrawing', svg, name, id, at: round(playback.get().time), ...(opts.draw ? { draw: opts.draw } : {}) }], `Importar ${file}`);
  if (!res.ok) return { error: res.message || `Não consegui importar ${file}.` };
  session.setSelection({ clipIds: [id] });
  revealClip(id);
  return { id, name, parts: Math.max(1, session.project.clips.filter((c) => 'parentId' in c && c.parentId === id).length), left: drawingLeft(svg) };
}

/** O mesmo, com o aviso na tela. */
export async function addDrawingFile(path: string, opts: { draw?: number } = {}): Promise<boolean> {
  const r = await importDrawing(path, opts);
  if ('error' in r) {
    showToast(r.error, true);
    return false;
  }
  const what = r.parts > 1 ? `${r.name}: ${r.parts} pedaços na linha do tempo, dentro de um grupo.` : `${r.name} está na linha do tempo.`;
  showToast(r.left.length ? `${what} Não veio: ${r.left.join(', ')}.` : what);
  return true;
}
