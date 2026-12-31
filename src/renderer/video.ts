import { fileKey, fileRev } from '../core/fileRev';
import { type MediaItem, type Project, type VideoClip, findClip } from '../core/model';
import type { VideoFrame } from '../core/render';
import { speedOf, toTimeline } from '../core/speed';
import { SHOWN_SLACK } from '../core/time';
import { Pace, pickTogether } from './matchedShots';
import { type SlotState, pickSlot, slotsToRelease } from './videoSlots';

/** O endereço do arquivo. Trocado por outro com o mesmo nome, o endereço muda junto: o Chromium não reaproveita o antigo. */
export const mediaUrl = (path: string, rev = fileRev(path)) => `media://local/${encodeURIComponent(path)}${rev ? `?v=${encodeURIComponent(rev)}` : ''}`;

/** `key`: o arquivo e a marca do conteúdo dele quando o elemento abriu. */
type Slot = { el: HTMLVideoElement; path: string; key: string; state: SlotState };

const NOTHING_PROTECTED: ReadonlySet<string> = new Set();

/** Fecha o elemento e solta o arquivo. */
function close(el: HTMLVideoElement): void {
  el.pause();
  el.removeAttribute('src');
  el.load();
}

/** Quantos quadros mostrados ficam guardados por vídeo (~0,2 s): o quanto um molde pode estar fora do passo do vídeo. */
const TRAIL = 8;

/**
 * Até 3 <video> por mídia (MAX_SLOTS_PER_MEDIA), repartidos entre os pedaços
 * dela por `pickSlot`: o pedaço que continua o anterior sem emenda segue no
 * mesmo elemento. Usado pela prévia e (outra instância) pela exportação.
 *
 * `resolve` diz que arquivo abrir para cada mídia: a prévia abre o proxy (cópia
 * leve) quando há um pronto; a exportação, sempre o original. Com proxy, o quadro
 * é medido pelo tamanho do original, então o enquadramento é o mesmo do MP4.
 */
export class VideoPool {
  private byMedia = new Map<string, Slot[]>();
  /** Tamanho do original das mídias abertas por proxy (null: aberta pelo original). */
  private sizes = new Map<string, { width: number; height: number } | null>();
  /** Carimbo de uso: cresce a cada elemento entregue. */
  private uses = 0;
  /** Arquivos que o Chromium não conseguiu abrir (caminho → motivo). */
  readonly failed = new Map<string, string>();

  constructor(
    private onFrame: () => void,
    private withAudio: boolean,
    private onError?: (path: string, message: string) => void,
    private resolve: (media: MediaItem) => string = (m) => m.path,
  ) {}

  /** Elemento do clipe, escolhido entre os da mídia; `protect` são os clipes cujo elemento não pode ser tomado. */
  element(clip: VideoClip, project: Project, protect: ReadonlySet<string> = NOTHING_PROTECTED): HTMLVideoElement | null {
    const media = project.media.find((m) => m.id === clip.mediaId);
    if (!media) return null;
    const slots = this.slotsOf(media);
    const states = slots.map((s) => s.state);
    const clipOf = (id: string) => findClip(project, id);
    const pick = pickSlot(states, clip, clipOf, protect);
    let slot: Slot;
    if (pick.kind === 'new') slots.push((slot = this.open(this.resolve(media))));
    else slot = slots[pick.index];
    slot.state.clipId = clip.id;
    slot.state.used = ++this.uses;
    // O pedaço que continua este vai seguir neste elemento: solta o que ele tinha.
    for (const i of slotsToRelease(states, clip, clipOf, protect)) states[i].clipId = null;
    return slot.el;
  }

  /** O elemento deste clipe, sem atribuir nada. */
  peek(clip: VideoClip): HTMLVideoElement | null {
    return this.byMedia.get(clip.mediaId)?.find((s) => s.state.clipId === clip.id)?.el ?? null;
  }

  /**
   * Prepara o pedaço que vem depois da emenda: atribui e, se o elemento está parado longe do começo do pedaço (ou de
   * `from`, o ponto do arquivo em que ele aparece numa transição), posiciona ali (sem tocar).
   */
  prefetch(clip: VideoClip, project: Project, protect: ReadonlySet<string>, from = clip.in): void {
    const el = this.element(clip, project, protect);
    if (!el || el.error || !el.paused) return;
    const at = from + SEEK_EPSILON;
    if (Math.abs(el.currentTime - at) > 1e-3) el.currentTime = at;
  }

  /** Um elemento para cada mídia usada, para os metadados chegarem cedo. */
  warm(project: Project): void {
    const used = new Set<string>();
    for (const c of project.clips) if (c.kind === 'video') used.add(c.mediaId);
    for (const media of project.media) {
      if (!used.has(media.id)) continue;
      const slots = this.slotsOf(media);
      if (!slots.length) slots.push(this.open(this.resolve(media)));
    }
  }

  /** Fecha os elementos das mídias que saíram e solta os dos clipes que sumiram. */
  prune(project: Project): void {
    const ids = new Set<string>();
    const used = new Set<string>();
    for (const c of project.clips) {
      ids.add(c.id);
      if (c.kind === 'video') used.add(c.mediaId);
    }
    for (const [mediaId, slots] of this.byMedia) {
      if (!used.has(mediaId)) {
        for (const s of slots) close(s.el);
        this.byMedia.delete(mediaId);
        this.sizes.delete(mediaId);
        this.paces.delete(mediaId);
        continue;
      }
      for (const s of slots) if (s.state.clipId !== null && !ids.has(s.state.clipId)) s.state.clipId = null;
    }
  }

  all(): HTMLVideoElement[] {
    return [...this.byMedia.values()].flatMap((slots) => slots.map((s) => s.el));
  }

  frame(clip: VideoClip): VideoFrame | null {
    const el = this.peek(clip);
    if (!el || el.readyState < 2) return null;
    const size = this.sizes.get(clip.mediaId);
    return { image: el, width: size?.width ?? el.videoWidth, height: size?.height ?? el.videoHeight };
  }

  /**
   * O quadro que o elemento do clipe mostra AGORA, congelado, com o tempo dele no arquivo. Tocando, o vídeo anda atrás
   * ou na frente do relógio e pode trocar de quadro entre ler o tempo e desenhar: o que está preso no vídeo precisa do
   * tempo do quadro que foi mesmo desenhado. Quem pede fecha (close).
   */
  snapshot(clip: VideoClip): { frame: VideoFrame; time: number; close: () => void } | null {
    const live = this.frame(clip);
    if (!live) return null;
    try {
      const f = new window.VideoFrame(live.image as HTMLVideoElement);
      this.pace(clip).see(f.timestamp / 1e6);
      return { frame: { ...live, image: f }, time: f.timestamp / 1e6, close: () => f.close() };
    } catch {
      return null;
    }
  }

  /** O passo dos quadros de cada arquivo, medido pelos quadros mostrados (vale enquanto a mídia estiver aberta). */
  private paces = new Map<string, Pace>();
  private pace(clip: VideoClip): Pace {
    let x = this.paces.get(clip.mediaId);
    if (!x) this.paces.set(clip.mediaId, (x = new Pace()));
    return x;
  }

  /** Quanto dura um quadro do arquivo do clipe (s), pelos quadros já vistos. */
  frameStep(clip: VideoClip): number {
    return this.pace(clip).step;
  }

  /** Os últimos quadros mostrados por vídeo, com o tempo de cada um no arquivo (`matched`). */
  private trails = new Map<string, { el: HTMLVideoElement; shots: { time: number; cv: OffscreenCanvas }[] }>();
  /** O meio do quadro mais novo de cada vídeo na última vez que `matched` olhou, na linha do tempo (s). */
  private seen = { turn: 0, mid: new Map<string, number>() };

  /**
   * Os quadros destes vídeos num MESMO quadro do projeto (`fps`). Tocando, cada <video> anda por si e um pode estar uns
   * quadros na frente do outro: o molde de um recorte escorregava em cima do vídeo. `time`: o tempo do quadro no arquivo.
   * `together` falso: ainda não há um quadro em comum; olhar de novo no próximo quadro da tela costuma achar.
   * `loose`: sem um quadro em comum, vale o mais novo de cada um (vídeos que não recortam um ao outro).
   */
  matched(clips: VideoClip[], fps: number, loose = false): { shots: Map<string, { frame: VideoFrame; time: number }>; together: boolean } {
    const out = new Map<string, { frame: VideoFrame; time: number }>();
    const rows: { clip: VideoClip; live: VideoFrame; shots: { time: number; cv: OffscreenCanvas }[]; step: number }[] = [];
    for (const clip of clips) {
      const live = this.frame(clip);
      const el = live?.image as HTMLVideoElement | undefined;
      const shot = live && this.snapshot(clip);
      if (!live || !el || !shot) continue;
      let tr = this.trails.get(clip.id);
      if (!tr || tr.el !== el) this.trails.set(clip.id, (tr = { el, shots: [] }));
      const { shots } = tr;
      const last = shots.at(-1);
      if (!last || Math.abs(shot.time - last.time) > 1e-4) {
        // Voltou ou pulou: os de antes não servem mais.
        if (last && (shot.time < last.time || shot.time > last.time + 1)) shots.length = 0;
        const w = el.videoWidth;
        const h = el.videoHeight;
        const old = shots.length >= TRAIL ? shots.shift()!.cv : null;
        const cv = old && old.width === w && old.height === h ? old : new OffscreenCanvas(w, h);
        cv.getContext('2d', { alpha: false })!.drawImage(shot.frame.image, 0, 0, w, h);
        shots.push({ time: shot.time, cv });
      }
      shot.close();
      rows.push({ clip, live, shots, step: this.frameStep(clip) });
    }
    for (const id of this.trails.keys()) if (!clips.some((c) => c.id === id)) this.trails.delete(id);
    this.seen = { turn: this.seen.turn + 1, mid: new Map(rows.map(({ clip, shots, step }) => [clip.id, toTimeline(clip, shots.at(-1)!.time + step / 2)])) };
    if (!rows.length) return { shots: out, together: true };
    const { pick, together } = pickTogether(
      rows.map(({ clip, shots, step }) => ({ times: shots.map((s) => toTimeline(clip, s.time)), step: step / speedOf(clip) })),
      fps,
    );
    rows.forEach(({ clip, live, shots }, i) => {
      const index = loose && !together ? shots.length - 1 : pick[i];
      const shot = shots[index];
      // Os de antes do escolhido não voltam a aparecer: a imagem não anda para trás. (Sem um quadro em comum, os antigos
      // ainda podem formar par com o próximo que chegar.)
      if (together || loose) shots.splice(0, index);
      out.set(clip.id, { frame: { ...live, image: shot.cv }, time: shot.time });
    });
    return { shots: out, together };
  }

  /**
   * Quanto o quadro mostrado de `a` está na frente do de `b` (s da linha do tempo), na última vez que os dois foram
   * olhados juntos. Dois elementos com o mesmo currentTime podem mostrar quadros vizinhos: só o quadro diz a verdade.
   * `turn` muda a cada olhada.
   */
  slip(a: VideoClip, b: VideoClip): { by: number; turn: number } | null {
    const [x, y] = [this.seen.mid.get(a.id), this.seen.mid.get(b.id)];
    return x === undefined || y === undefined ? null : { by: x - y, turn: this.seen.turn };
  }

  /** Largura e altura do vídeo da mídia do clipe, de qualquer elemento dela que já leu o arquivo (o pedaço pode ainda não ter elemento). */
  videoSize(clip: VideoClip): { width: number; height: number } | null {
    const el = this.byMedia.get(clip.mediaId)?.find((s) => s.el.readyState >= 1 && s.el.videoWidth > 0 && s.el.videoHeight > 0)?.el;
    if (!el) return null;
    return this.sizes.get(clip.mediaId) ?? { width: el.videoWidth, height: el.videoHeight };
  }

  /** O arquivo aberto agora para a mídia (o proxy ou o original), ou null se nenhum elemento dela está aberto. */
  openedPath(mediaId: string): string | null {
    return this.byMedia.get(mediaId)?.[0]?.path ?? null;
  }

  dispose(): void {
    for (const slots of this.byMedia.values()) for (const s of slots) close(s.el);
    this.byMedia.clear();
    this.sizes.clear();
  }

  /** Elementos da mídia; se o arquivo dela mudou (outro original, proxy no lugar do original, ou trocado no disco), os antigos fecham e a lista recomeça. */
  private slotsOf(media: MediaItem): Slot[] {
    const path = this.resolve(media);
    let slots = this.byMedia.get(media.id);
    if (slots?.some((s) => s.key !== fileKey(path))) {
      for (const s of slots) close(s.el);
      slots = undefined;
      this.paces.delete(media.id);
    }
    if (!slots) this.byMedia.set(media.id, (slots = []));
    this.sizes.set(media.id, path !== media.path && media.width > 0 && media.height > 0 ? { width: media.width, height: media.height } : null);
    return slots;
  }

  /** Um <video> novo do arquivo, ainda sem clipe. */
  private open(path: string): Slot {
    const el = document.createElement('video');
    el.preload = 'auto';
    el.playsInline = true;
    el.muted = !this.withAudio;
    el.crossOrigin = 'anonymous';
    el.src = mediaUrl(path);
    el.addEventListener('seeked', this.onFrame);
    el.addEventListener('loadeddata', this.onFrame);
    el.addEventListener('error', () => {
      if (this.failed.has(path)) return;
      const generic = mediaErrorText(el.error);
      this.failed.set(path, generic);
      // O Chromium diz "formato não suportado" até para arquivo que sumiu: confere antes de avisar.
      void explainMediaError(path, el.error).then((msg) => {
        if (!this.failed.has(path)) return;
        this.failed.set(path, msg);
        this.onError?.(path, msg);
      });
    });
    el.addEventListener('loadedmetadata', () => this.failed.delete(path));
    return { el, path, key: fileKey(path), state: { clipId: null, used: 0 } };
  }
}

export function mediaErrorText(e: MediaError | null): string {
  if (!e) return 'erro desconhecido';
  if (e.code === 4) return 'formato ou codec não suportado';
  if (e.code === 3) return 'arquivo corrompido ou incompleto';
  if (e.code === 2) return 'arquivo não encontrado ou sem acesso';
  return e.message || 'erro ao abrir';
}

export const MISSING_FILE_TEXT = 'arquivo não encontrado, foi movido ou apagado?';

/** Motivo do erro para o usuário: arquivo que sumiu do disco não é problema de codec. */
export async function explainMediaError(path: string, e: MediaError | null): Promise<string> {
  try {
    if ((await window.diretor?.mediaExists(path)) === false) return MISSING_FILE_TEXT;
  } catch {
    /* sem a ponte (navegador): fica o motivo do Chromium */
  }
  return mediaErrorText(e);
}

/** Espera um dos eventos (ou o erro do vídeo, o tempo limite ou o cancelamento). */
function once(el: HTMLVideoElement, evs: string[], timeoutMs: number, abort?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const all = [...evs, 'error'];
    const done = () => {
      clearTimeout(timer);
      for (const ev of all) el.removeEventListener(ev, done);
      abort?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    for (const ev of all) el.addEventListener(ev, done);
    if (abort?.aborted) done();
    else abort?.addEventListener('abort', done, { once: true });
  });
}

/**
 * Margem para cair DENTRO do quadro pedido, a mesma da exportação: o Chromium trunca o tempo em
 * microssegundos e muitos arquivos guardam milésimos; exatamente na borda (ex.: 2/30 s), apareceria o
 * quadro anterior em 1 de cada 3 quadros.
 */
export const SEEK_EPSILON = SHOWN_SLACK;

/** O quadro parado só pode ser composto depois que cada vídeo chegou ao tempo pedido. */
export function frameReadyAt(el: HTMLVideoElement, time: number): boolean {
  if (el.error) return true;
  if (el.readyState < 2 || el.seeking) return false;
  const target = Math.min(Math.max(0, time + SEEK_EPSILON), Math.max(0, (el.duration || time) - 0.001));
  return Math.abs(el.currentTime - target) < 1e-3;
}

/** A busca mais nova pedida para cada elemento (ver seekExact). */
const seekTurn = new WeakMap<HTMLVideoElement, number>();

/** Posiciona o vídeo no quadro do tempo `time` e espera o quadro estar pronto. */
export async function seekExact(el: HTMLVideoElement, time: number, abort?: AbortSignal): Promise<void> {
  if (el.error || abort?.aborted) return;
  const turn = (seekTurn.get(el) ?? 0) + 1;
  seekTurn.set(el, turn);
  if (el.readyState < 1) await once(el, ['loadedmetadata'], 10_000, abort);
  if (el.error || el.readyState < 1 || abort?.aborted) return;
  // Outra busca foi pedida para este elemento enquanto esta esperava o arquivo abrir: vale a mais nova. Sem isto, a
  // antiga acordava depois e levava o vídeo de volta ao ponto antigo (vídeo recém-importado e um clique logo em
  // seguida na linha do tempo: a prévia ficava no começo do vídeo). Esta só espera a outra acabar.
  if (seekTurn.get(el) === turn) {
    const target = Math.min(Math.max(0, time + SEEK_EPSILON), Math.max(0, (el.duration || time) - 0.001));
    if (Math.abs(el.currentTime - target) < 1e-5 && el.readyState >= 2 && !el.seeking) return;
    const p = once(el, ['seeked'], 10_000, abort);
    el.currentTime = target;
    await p;
  }
  // O 'seeked' pode ser o de uma busca anterior que acabou logo antes desta (ex.: mudou a velocidade e a agulha em
  // seguida): com o vídeo ainda buscando, o quadro é o velho. Espera a busca acabar de verdade.
  // ('emptied': o elemento foi fechado no meio da busca e o 'seeked' não vem mais.)
  for (let i = 0; i < 4 && el.seeking && !el.error && !abort?.aborted; i++) await once(el, ['seeked', 'emptied'], 10_000, abort);
  if (!el.error && el.readyState < 2 && !abort?.aborted) await once(el, ['canplay', 'loadeddata'], 5_000, abort);
}

/** Abre os arquivos do projeto antes de exportar (uma vez por mídia); devolve os que falharam. Para na hora se `abort` disparar. `onFile`: o que está sendo aberto. */
export async function preflight(pool: VideoPool, project: Project, abort?: AbortSignal, onFile?: (path: string) => void): Promise<string[]> {
  const bad: string[] = [];
  const seen = new Set<string>();
  for (const c of project.clips) {
    if (abort?.aborted) break;
    if (c.kind !== 'video' || seen.has(c.mediaId)) continue;
    seen.add(c.mediaId);
    const el = pool.element(c, project);
    const media = project.media.find((m) => m.id === c.mediaId);
    if (!el || !media) continue;
    onFile?.(media.path);
    if (el.readyState < 1 && !el.error) await once(el, ['loadedmetadata'], 15_000, abort);
    if (abort?.aborted) break;
    if (el.error || el.readyState < 1) bad.push(`${media.name} (${el.error ? await explainMediaError(media.path, el.error) : 'não abriu a tempo'}): ${media.path}`);
  }
  return [...new Set(bad)];
}
