// "Salvar quadro como imagem": o quadro da agulha num PNG (ou JPG), para a capa do vídeo.
// É o mesmo renderFrame da exportação, com os vídeos originais (nunca o proxy da prévia) e no tamanho do projeto.

import { type Project, projectDuration } from '../core/model';
import { renderFrame, videosToShow } from '../core/render';
import { snapToFrame } from '../core/time';
import { colorize } from './colorPass';
import { fontsReady } from './fonts';
import { fileWatch } from './fileWatch';
import { imageGetter, imagePool } from './images';
import { scene3d, sure3d } from './scene3dPass';
import { frameAt, playback, shownProject } from './store';
import { transition } from './transitionPass';
import { effect } from './effectPass';
import { showToast } from './ui';
import { cutouts } from './cutouts';
import { erases } from './erases';
import { missingOriginalNote } from './proxies';
import { seekExact, VideoPool } from './video';

/** O quadro do instante `t` na qualidade da exportação (vídeos originais, tamanho do projeto), em PNG. `clear`: sem fundo. */
export async function renderStill(project: Project, t: number, clear = false): Promise<Blob> {
  const pool = new VideoPool(() => undefined, false);
  try {
    // Os vídeos do quadro (os dois lados de uma transição também), cada um no seu ponto do arquivo.
    const shown = videosToShow(project, t);
    const protect = new Set(shown.map((x) => x.clip.id));
    for (const { clip, src } of shown) {
      const el = pool.element(clip, project, protect);
      if (el) await seekExact(el, src);
    }
    if (pool.failed.size) throw new Error(`Não consegui abrir este vídeo: ${[...pool.failed.keys()].join(', ')}${missingOriginalNote(project)}`);
    const badImages = await imagePool.ready(project);
    if (badImages.length) throw new Error(`Não consegui abrir esta imagem:\n${badImages.join('\n')}`);
    const badCuts = await cutouts.ready(project);
    if (badCuts.length) throw new Error(`Não consegui recortar a pessoa:\n${badCuts.join('\n')}`);
    const badErases = await erases.ready(project);
    if (badErases.length) throw new Error(badErases.join('\n'));
    await cutouts.open(project, t);
    await erases.open(project, t);
    // As fontes embutidas prontas: a imagem nunca sai com a fonte de reserva.
    await fontsReady();
    const { width: W, height: H } = project.settings;
    const canvas = new OffscreenCanvas(W, H);
    const ctx = canvas.getContext('2d')!;
    await sure3d(() => renderFrame(ctx, project, t, { getVideoFrame: (c) => pool.frame(c), getImage: imageGetter(project), colorize, transition, scene3d, effect, clear }));
    return await canvas.convertToBlob({ type: 'image/png' });
  } finally {
    pool.dispose();
  }
}

/** Nome sugerido: o do projeto e o número do quadro (o mesmo que a barra da prévia mostra). */
export function stillName(project: Project, t: number): string {
  const base = (project.name || 'quadro').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'quadro';
  return `${base} - quadro ${frameAt(t, project.settings.fps)}.png`;
}

let saving = false;

/**
 * Salva o quadro da agulha, como a prévia mostra (com o rascunho, se ele estiver à vista). Pergunta onde salvar
 * (PNG ou JPG); `path` pula a pergunta (teste de ponta a ponta). null: a pessoa cancelou.
 */
export async function saveFrameImage(opts: { path?: string } = {}): Promise<{ path: string } | { error: string } | null> {
  const api = window.diretor;
  if (!api) return { error: 'Salvar imagem só funciona no aplicativo.' };
  if (saving) return { error: 'Já estou salvando um quadro.' };
  if (!shownProject().clips.length) return { error: 'O projeto está vazio: não há quadro para salvar.' };
  saving = true;
  try {
    // Um arquivo da Mídia trocado por outro com o mesmo nome sai como está agora.
    await fileWatch.check();
    const project = shownProject();
    const fps = project.settings.fps;
    // O quadro que a prévia mostra (nunca o preto depois do fim).
    const t = Math.min(Math.max(0, projectDuration(project) - 1 / fps), Math.max(0, snapToFrame(playback.get().time, fps)));
    const path = opts.path ?? (await api.frameChoosePath(stillName(project, t)));
    if (!path) return null;
    const png = await renderStill(project, t);
    return await api.frameWrite(path, new Uint8Array(await png.arrayBuffer()));
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  } finally {
    saving = false;
  }
}

/** O botão da prévia e o da tela Exportar: pausa, salva e avisa (o nome do arquivo ou o erro). */
export async function saveFrameAndTell(): Promise<void> {
  playback.set({ playing: false });
  const r = await saveFrameImage();
  if (!r) return;
  if ('error' in r) showToast(r.error, true);
  else showToast(`Quadro salvo: ${r.path.split(/[\\/]/).pop()}`);
}
