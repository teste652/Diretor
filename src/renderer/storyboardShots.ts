// Prints dos momentos do roteiro: as etapas que a IA mandou com o roteiro, montadas numa cópia do projeto, e um
// print real de cada trecho (a mesma composição da exportação). A pessoa confere antes da IA montar; a IA recebe a
// folha com os mesmos prints para conferir também.
import { applyOps, type Op } from '../core/operations';
import { fmtClock, MAX_SHOTS, momentTime, type Storyboard } from '../core/storyboard';
import { session } from './store';
import { storyboards } from './storyboards';
import { renderProjectFrames, sheetOf } from './visualReference';

/** Lado maior do print guardado no cartão (e ao abrir grande depois de reiniciar). */
const SHOT_SIDE = 800;
/** Lado maior do print no tamanho do vídeo, para o zoom do print grande (um Reels sai inteiro: 1080 × 1920). */
const SHARP_SIDE = 1920;

/** O print menor, guardado com o roteiro (o grande fica só na memória). */
function shrink(frame: HTMLCanvasElement, side: number): HTMLCanvasElement {
  const k = side / Math.max(frame.width, frame.height);
  if (k >= 1) return frame;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(frame.width * k));
  c.height = Math.max(1, Math.round(frame.height * k));
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(frame, 0, 0, c.width, c.height);
  return c;
}

/** O print grande em JPEG (a compressão roda fora da tela, sem travar o app); '' quando não sai. */
function sharpUrl(frame: HTMLCanvasElement): Promise<string> {
  return new Promise((done) => {
    try {
      frame.toBlob((blob) => {
        if (!blob) return done('');
        const r = new FileReader();
        r.onload = () => done(typeof r.result === 'string' ? r.result : '');
        r.onerror = () => done('');
        r.readAsDataURL(blob);
      }, 'image/jpeg', 0.9);
    } catch {
      done('');
    }
  });
}

export interface ShotsResult {
  /** A folha com os prints, para a IA (PNG em base64). */
  png?: string;
  times?: number[];
  mediaErrors?: { id: string; message: string }[];
  mediaPlaceholders?: true;
  error?: string;
  message?: string;
}

/** Monta as etapas numa cópia do projeto e tira o print de cada trecho (até MAX_SHOTS). Guarda os prints no roteiro. */
export async function renderStoryShots(sb: Storyboard, signal: AbortSignal = new AbortController().signal): Promise<ShotsResult> {
  const preview = sb.preview;
  if (!preview) return {};
  if (storyboards.rendering(sb.id)) return {};
  // Os prints só valem no projeto (e na revisão) em que a IA escreveu as etapas.
  if ((sb.projectId && sb.projectId !== session.project.id) || session.project.revision !== preview.baseRevision) {
    const message = 'O projeto mudou depois que a IA fez o roteiro. Ao aprovar, ela monta pelo roteiro.';
    storyboards.update(sb.id, { preview: { ...preview, failed: message } });
    return { error: 'stale_revision', message };
  }
  storyboards.setRendering(sb.id, true);
  try {
    let project = session.project;
    try {
      for (const st of preview.steps) project = applyOps(project, st.ops as unknown as Op[]).project;
    } catch (e) {
      const message = `As etapas não valem mais no projeto como ele está agora (${e instanceof Error ? e.message : String(e)}).`;
      storyboards.update(sb.id, { preview: { ...preview, failed: message } });
      return { error: 'invalid_ops', message };
    }
    const scenes = sb.scenes.slice(0, MAX_SHOTS);
    const times = scenes.map(momentTime);
    const side = Math.min(SHARP_SIDE, Math.max(project.settings.width, project.settings.height));
    const r = await renderProjectFrames(project, times, signal, [], side);
    const shots: Record<string, string> = {};
    const sharp: Record<string, string> = {};
    scenes.forEach((sc, i) => (shots[sc.id] = shrink(r.frames[i], SHOT_SIDE).toDataURL('image/jpeg', 0.82)));
    const urls = await Promise.all(scenes.map((_, i) => (side > SHOT_SIDE ? sharpUrl(r.frames[i]) : Promise.resolve(''))));
    scenes.forEach((sc, i) => (sharp[sc.id] = urls[i]));
    storyboards.setShots(sb.id, shots, sharp);
    const labels = scenes.map((sc, i) => `${i + 1}. ${fmtClock(times[i])} · ${sc.title}`.slice(0, 48));
    const sheet = await sheetOf(project, times, r.frames, labels);
    return {
      png: sheet.png,
      times,
      ...(r.mediaErrors ? { mediaErrors: r.mediaErrors } : {}),
      ...(r.mediaPlaceholders ? { mediaPlaceholders: true as const } : {}),
    };
  } catch (e) {
    if (signal.aborted) return { error: 'cancelled', message: 'Chamada cancelada.' };
    const message = e instanceof Error ? e.message : String(e);
    storyboards.update(sb.id, { preview: { ...preview, failed: message } });
    return { error: 'render_failed', message };
  } finally {
    storyboards.setRendering(sb.id, false);
  }
}

/** propose_storyboard pelo chat: mostra o roteiro e, com etapas, tira os prints e devolve a folha para a IA. */
export async function proposeStoryboardForChat(params: Record<string, unknown>, client: 'claude' | 'codex' | null, signal: AbortSignal): Promise<unknown> {
  const r = storyboards.propose(params, client) as { id?: string; status?: string } & Record<string, unknown>;
  if (r?.status !== 'shown' || typeof r.id !== 'string') return r;
  const sb = Object.values(storyboards.get().boards).find((b) => b?.id === r.id);
  if (!sb?.preview) return r;
  const shots = await renderStoryShots(sb, signal);
  if (shots.error) return { ...r, printsError: shots.message, next: `Os prints não saíram: ${shots.message} O usuário vê só o roteiro. Corrija as etapas e mande o roteiro de novo.` };
  return { ...r, ...shots };
}
