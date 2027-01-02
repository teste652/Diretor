// Fila da tela Exportar: os vídeos saem um de cada vez, na ordem, enquanto a pessoa
// continua editando ou troca de tela. Cada item guarda uma cópia do projeto de quando
// entrou na fila (mexer depois não muda o vídeo que já estava esperando).
import { useSyncExternalStore } from 'react';
import { volumeMode } from '../core/export';
import { blendSpeed, DEFAULT_EXPORT_SETTINGS, FRAME_PLACES, type ExportSettings, type Platform } from '../core/exportSettings';
import type { Project } from '../core/model';
import { notePace, type PaceSample, remainingByPace } from '../core/exportWork';
import type { ExportLook } from '../core/exportRange';
import { cancelExport, type ExportOutput, type ExportProgress, type ExportResult, exporterBusy, exportProject, type ExportSignal, isExporting } from './exporter';
import { renderCache } from './renderCache';
import { showToast } from './ui';

export type QueueState = 'waiting' | 'running' | 'done' | 'failed' | 'cancelled';

export interface QueueItem {
  id: number;
  /** "Vídeo do dia · TikTok". */
  label: string;
  outPath: string;
  project: Project;
  /** Só um trecho: de onde sai a imagem (`project` é a cópia cortada, com o som e a duração). */
  look?: ExportLook;
  output: ExportOutput;
  state: QueueState;
  phase?: ExportProgress['phase'];
  frame: number;
  total: number;
  /** Quando os quadros começaram (para o "falta ~1 min"). */
  framesSince?: number;
  /** Parte do trabalho dos quadros já feita (0 a 1). */
  work?: number;
  /** O andamento anotado a cada poucos segundos (para o "falta ~1 min" medir o que pesa neste vídeo). */
  pace?: PaceSample[];
  /** Estimativa feita ao entrar na fila. */
  estimate: { seconds: number; bytes: number };
  result?: ExportResult;
  /** Pedido pela IA no chat (ou null: pela tela). */
  by?: 'claude' | 'codex' | null;
  /** O vídeo leve do celular: sem aviso na tela quando termina. */
  quiet?: boolean;
}

const SETTINGS_KEY = 'diretor.exportar.ajustes';
const SPEED_KEY = 'diretor.exportar.velocidade';

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* sem armazenamento: vale até fechar */
  }
};

/**
 * Ajustes da tela, lembrados neste computador. O formato escolhido não (ele vem do projeto), nem
 * o "O que exportar": ele volta a Vídeo e áudio ao abrir o Diretor, para um MP3 esquecido não virar o vídeo do dia seguinte.
 */
export interface ExportPrefs extends ExportSettings {
  /** Pasta dos vídeos ("" = a padrão, Vídeos\Diretor). */
  dir: string;
  platform: Platform;
  /** 2: os volumes baixos demais no celular (Confortável e Redes de antes) já viraram o padrão. */
  volumeRev: 2;
}

function loadPrefs(): ExportPrefs {
  const base: ExportPrefs = { ...DEFAULT_EXPORT_SETTINGS, dir: '', platform: 'tiktok', volumeRev: 2 };
  try {
    const saved = JSON.parse(read(SETTINGS_KEY) ?? '{}');
    if (saved && typeof saved === 'object') {
      if (['alta', 'media', 'leve'].includes(saved.quality)) base.quality = saved.quality;
      if (typeof saved.quickSync === 'boolean') base.quickSync = saved.quickSync;
      // O Alto agora se chama Redes sociais. Ajustes mais antigos (volumeRev 1): o Confortável saía baixo no celular e vira o padrão.
      const volume = volumeMode(saved.volume);
      if (volume) base.volume = saved.volumeRev === 2 || volume === 'original' ? volume : 'redes';
      // Mais antigo ainda, só ligado ou desligado: desligado continua como está; ligado vira o padrão.
      else if (saved.loudness === false) base.volume = 'original';
      if (['mp3', 'wav'].includes(saved.audioFormat)) base.audioFormat = saved.audioFormat;
      if (FRAME_PLACES.includes(saved.place)) base.place = saved.place;
      if (typeof saved.dir === 'string') base.dir = saved.dir;
      if (['tiktok', 'reels', 'shorts'].includes(saved.platform)) base.platform = saved.platform;
      for (const k of ['width', 'height'] as const) if (Number.isFinite(saved[k]) && saved[k] >= 0) base[k] = saved[k];
    }
  } catch {
    /* ajustes corrompidos: os padrões */
  }
  return base;
}

let prefs = loadPrefs();
let items: QueueItem[] = [];
let seq = 0;
let version = 0;
const listeners = new Set<() => void>();
const emit = () => {
  version++;
  for (const fn of listeners) fn();
};
/** O item rodando: o sinal que o Cancelar dele liga. */
let runningSignal: { id: number; signal: ExportSignal } | null = null;

export const exportQueue = {
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  version: () => version,
  items: (): readonly QueueItem[] => items,
  prefs: (): ExportPrefs => prefs,
  setPrefs(next: Partial<ExportPrefs>): void {
    prefs = { ...prefs, ...next };
    // O formato e o "O que exportar" não ficam guardados (cada projeto abre no formato dele); o resto sim.
    const { preset: _preset, content: _content, ...keep } = prefs;
    write(SETTINGS_KEY, JSON.stringify(keep));
    emit();
  },
  /** Velocidade medida neste computador (megapixels por segundo), ou null antes da primeira exportação. */
  speed(): number | null {
    const v = Number(read(SPEED_KEY));
    return v > 0 && Number.isFinite(v) ? v : null;
  },
  /** Algum vídeo rodando ou esperando? */
  busy: (): boolean => items.some((it) => it.state === 'running' || it.state === 'waiting'),
  running: (): QueueItem | undefined => items.find((it) => it.state === 'running'),
  /** Caminhos já reservados pela fila (um vídeo novo não pode ir para eles). */
  takenPaths: (): string[] => items.filter((it) => it.state === 'running' || it.state === 'waiting').map((it) => it.outPath),

  add(item: Omit<QueueItem, 'id' | 'state' | 'frame' | 'total'>): QueueItem {
    const it: QueueItem = { ...item, id: ++seq, state: 'waiting', frame: 0, total: 1 };
    items = [...items, it];
    emit();
    pump();
    return it;
  },
  /** Cancela um item: esperando, sai da vez; rodando, para o ffmpeg (nada fica pela metade). */
  cancel(id: number): void {
    const it = items.find((x) => x.id === id);
    if (!it) return;
    if (it.state === 'waiting') {
      update(id, { state: 'cancelled' });
      return;
    }
    if (it.state === 'running' && runningSignal?.id === id) {
      runningSignal.signal.cancelled = true;
      void cancelExport();
    }
  },
  /** O que está rodando espera no quadro em que está, ou continua dele. */
  pause(id: number, on: boolean): void {
    if (runningSignal?.id === id) runningSignal.signal.paused = on;
  },
  /** Tira da lista um item que já terminou (o arquivo fica onde está). */
  remove(id: number, stopped = false): void {
    items = items.filter((x) => x.id !== id || (!stopped && (x.state === 'running' || x.state === 'waiting')));
    emit();
  },
  clearFinished(): void {
    items = items.filter((x) => x.state === 'running' || x.state === 'waiting');
    emit();
  },
  /** De novo, com os mesmos ajustes (e sem o Quick Sync, se ele falhou). */
  retry(id: number): void {
    const it = items.find((x) => x.id === id);
    if (!it || (it.state !== 'failed' && it.state !== 'cancelled')) return;
    items = items.filter((x) => x.id !== id);
    exportQueue.add({ label: it.label, outPath: it.outPath, project: it.project, look: it.look, output: { ...it.output, quickSync: it.result?.encoder === 'qsv' ? false : it.output.quickSync }, estimate: it.estimate, by: it.by });
  },
};

function update(id: number, patch: Partial<QueueItem>): void {
  items = items.map((x) => (x.id === id ? { ...x, ...patch } : x));
  emit();
}

let pumping = false;

/** Roda o próximo da fila, se nada está rodando. */
function pump(): void {
  if (pumping || isExporting() || items.some((x) => x.state === 'running')) return;
  const next = items.find((x) => x.state === 'waiting');
  if (!next) return;
  pumping = true;
  void run(next).finally(() => {
    pumping = false;
    pump();
  });
}

async function run(it: QueueItem): Promise<void> {
  const signal: ExportSignal = { cancelled: false };
  runningSignal = { id: it.id, signal };
  update(it.id, { state: 'running', phase: 'checking', frame: 0, total: 1 });
  let r: ExportResult;
  try {
    // Um trecho do cache de render sendo feito cede a vez: o vídeo da pessoa vem primeiro.
    if (exporterBusy() === 'cache') await renderCache.cancel();
    r = await exportProject(it.project, {
      outPath: it.outPath,
      output: it.output,
      look: it.look,
      signal,
      onProgress: (p) => {
        const cur = items.find((x) => x.id === it.id);
        const patch: Partial<QueueItem> = { frame: p.frame, total: p.total, phase: p.phase, work: p.work };
        if (p.phase === 'frames' && !cur?.framesSince) patch.framesSince = performance.now();
        const since = cur?.framesSince;
        if (cur && since && p.phase === 'frames' && p.frame >= 3) {
          cur.pace ??= [];
          notePace(cur.pace, { elapsed: (performance.now() - since) / 1000, frames: p.frame / p.total, work: p.work ?? p.frame / p.total });
        }
        // Um aviso por quadro seria demais para a tela: só quando muda o ponto percentual ou a fase.
        if (!cur || cur.phase !== p.phase || Math.floor((p.frame / p.total) * 100) !== Math.floor((cur.frame / cur.total) * 100)) update(it.id, patch);
        else Object.assign(cur, patch);
      },
    });
  } catch (e) {
    r = { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  runningSignal = null;
  const name = (r.outPath ?? it.outPath).split(/[\\/]/).pop();
  if (r.ok) {
    // A próxima estimativa de tempo usa a velocidade deste computador.
    if (r.frames && r.seconds && r.seconds > 0.5) write(SPEED_KEY, String(blendSpeed(exportQueue.speed(), (r.frames * it.output.width * it.output.height) / 1e6 / r.seconds)));
    const total = items.find((x) => x.id === it.id)?.total ?? it.total;
    update(it.id, { state: 'done', phase: undefined, frame: total, total, result: r, outPath: r.outPath ?? it.outPath });
    if (!it.quiet) showToast(r.warning ? `Pronto: ${name}. ${r.warning}` : `Pronto: ${name}`, !!r.warning);
  } else if (r.cancelled || signal.cancelled) {
    // O vídeo para o celular não aparece para a pessoa aqui: cancelado, sai da lista.
    if (it.quiet) exportQueue.remove(it.id, true);
    else update(it.id, { state: 'cancelled', phase: undefined, result: r });
  } else {
    update(it.id, { state: 'failed', phase: undefined, result: r });
    if (!it.quiet) showToast(`Falha ao exportar ${name}: ${r.error ?? 'erro desconhecido'}`, true);
  }
}

export function useExportQueue(): typeof exportQueue {
  useSyncExternalStore(exportQueue.subscribe, exportQueue.version);
  return exportQueue;
}

/** Segundos que faltam para o item rodando, pela velocidade que ele está tendo (null: ainda medindo). */
export function remainingSeconds(it: QueueItem, now = performance.now()): number | null {
  if (it.state !== 'running' || !it.framesSince || it.frame < 3) return null;
  const elapsed = (now - it.framesSince) / 1000;
  if (elapsed < 1) return null;
  // Pelo que este vídeo mostrou até aqui: a parte fixa de cada quadro e a que cresce com o que há para desenhar. Sem
  // medida ainda (os primeiros segundos), pelos quadros.
  const left = remainingByPace(it.pace ?? [], it.estimate.seconds);
  if (left === null) return ((it.total - it.frame) * elapsed) / it.frame;
  // O tempo que passou desde o último ponto anotado já foi gasto.
  const noted = it.pace?.[it.pace.length - 1]?.elapsed ?? elapsed;
  return Math.max(0, left - Math.max(0, elapsed - noted));
}
