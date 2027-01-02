// Tela Exportar: formatos prontos (TikTok/Reels/Shorts, YouTube, YouTube 4K) ou
// personalizado, qualidade (taxa de bits), estimativas de tamanho e tempo, o
// resumo "Sai assim" e as áreas que a interface de cada rede cobre no celular.

import { compileAudioPlan } from './audio/plan';
import type { AudioFormat, VolumeMode } from './export';
import type { Clip, Project } from './model';
import type { Op } from './operations';
import { propDef } from './properties';

export type ExportPreset = 'vertical' | 'youtube' | 'youtube4k' | 'custom';
export type ExportQuality = 'alta' | 'media' | 'leve';
/** Rede do formato em pé: muda só as áreas seguras mostradas e o nome na fila. */
export type Platform = 'tiktok' | 'reels' | 'shorts';
/** O que sai no arquivo: o vídeo com o som (padrão), só a imagem (MP4 sem som) ou só o som (MP3 ou WAV). */
export type ExportContent = 'both' | 'video' | 'audio';
/** 'top': em cima, logo abaixo das abas do app; 'middle': no meio da tela. */
export type FramePlace = 'top' | 'middle';
export const FRAME_PLACES = ['top', 'middle'] as const;
export const EXPORT_CONTENTS = ['both', 'video', 'audio'] as const;

export interface ExportSettings {
  /** Vídeo e áudio, só o vídeo ou só o áudio. */
  content: ExportContent;
  /** Arquivo do Só o áudio. */
  audioFormat: AudioFormat;
  preset: ExportPreset;
  /** Tamanho do Personalizado (nos outros formatos, vem do formato). 0 = o do projeto. O FPS é sempre o do projeto. */
  width: number;
  height: number;
  quality: ExportQuality;
  /** Codificar pelo Quick Sync do processador Intel, quando ele funciona neste computador. */
  quickSync: boolean;
  /** Volume: como está, Confortável (−12 LUFS, sobe no máximo 14 dB) ou Redes sociais (−9 LUFS). */
  volume: VolumeMode;
  /** Projeto 4:3 no tamanho do Reels: onde o quadro fica (os outros projetos ficam sempre no meio). */
  place: FramePlace;
  /** Rascunho rápido, para conferir a montagem: 720p, metade dos quadros por segundo e sem o Rastro ao andar. */
  draft?: boolean;
}

export const DEFAULT_EXPORT_SETTINGS: ExportSettings = {
  content: 'both',
  audioFormat: 'mp3',
  preset: 'vertical',
  width: 0,
  height: 0,
  quality: 'alta',
  quickSync: true,
  volume: 'redes',
  place: 'top',
};

export const PRESETS: Record<Exclude<ExportPreset, 'custom'>, { label: string; width: number; height: number }> = {
  vertical: { label: 'TikTok, Reels e Shorts', width: 1080, height: 1920 },
  youtube: { label: 'YouTube', width: 1920, height: 1080 },
  youtube4k: { label: 'YouTube 4K', width: 3840, height: 2160 },
};

export const PLATFORM_NAMES: Record<Platform, string> = { tiktok: 'TikTok', reels: 'Reels', shorts: 'Shorts' };

/**
 * As redes aceitam até 60 fps: acima disso (projeto antigo em "Auto" que pegou os 120 fps do celular), o
 * vídeo sai em 60. Projeto novo já nasce em 30 ou 60.
 */
export const MAX_FPS = 60;
/** Lado máximo do Personalizado (8K). */
export const MAX_SIDE = 7680;
export const MIN_SIDE = 16;

const even = (n: number) => Math.max(MIN_SIDE, Math.min(MAX_SIDE, Math.round(n / 2) * 2));

/** Projeto criado (ou trocado) para o formato 4:3: sai no tamanho do Reels, com o quadro 4:3 dentro. */
export const isReels43 = (p: Project): boolean => p.formatChosen === true && Math.abs(p.settings.width / p.settings.height - 4 / 3) < 0.01;

/** Onde o quadro do projeto fica nesta saída: a escolha só vale para o 4:3 num vídeo em pé. */
export const framePlace = (p: Project, s: ExportSettings, out: { width: number; height: number }): FramePlace =>
  isReels43(p) && out.height > out.width ? s.place : 'middle';

/** O formato que combina com o projeto (o primeiro que aparece selecionado). */
export function presetFor(p: Project): ExportPreset {
  const { width: w, height: h } = p.settings;
  for (const [id, pr] of Object.entries(PRESETS) as [Exclude<ExportPreset, 'custom'>, (typeof PRESETS)['vertical']][])
    if (pr.width === w && pr.height === h) return id;
  if (h > w || isReels43(p)) return 'vertical';
  if (Math.abs(w / h - 16 / 9) < 0.01) return w > 1920 ? 'youtube4k' : 'youtube';
  return 'custom';
}

/**
 * O vídeo para postar pedido no celular: sempre na melhor qualidade, no tamanho do formato do projeto. O que na tela Exportar
 * sairia com faixas pretas (o Retrato 4:5) sai no tamanho dele: no celular não há onde ver o aviso e trocar.
 */
export function bestSettings(p: Project, s: ExportSettings): ExportSettings {
  const preset = presetFor(p);
  const pr = preset === 'custom' ? null : PRESETS[preset];
  const bars = !!pr && !isReels43(p) && Math.abs(pr.width / pr.height - p.settings.width / p.settings.height) > 0.01;
  return { ...s, preset: bars ? 'custom' : preset, width: 0, height: 0, content: 'both', quality: 'alta', draft: false };
}

/** O FPS do vídeo que sai: sempre o do projeto (o mesmo da linha do tempo), em todos os formatos. */
export const outputFps = (p: Project): number => Math.min(p.settings.fps, MAX_FPS);

/** Lado menor do vídeo de rascunho (720p). */
export const DRAFT_SIDE = 720;
/** O rascunho sai com metade dos quadros por segundo quando o projeto passa disto (60 vira 30; 30 e 24 ficam). */
export const DRAFT_MAX_FPS = 30;

/** Tamanho e fps do rascunho: o lado menor em 720 (nunca maior que o pedido) e, acima de 30 fps, a metade. */
export function draftFormat(f: { width: number; height: number; fps: number }): { width: number; height: number; fps: number } {
  const k = Math.min(1, DRAFT_SIDE / Math.min(f.width, f.height));
  return { width: even(f.width * k), height: even(f.height * k), fps: f.fps > DRAFT_MAX_FPS ? f.fps / 2 : f.fps };
}

/** Tamanho e fps do vídeo que sai. Tamanho sempre par (o H.264 em 4:2:0 exige). */
export function outputFormat(p: Project, s: ExportSettings): { width: number; height: number; fps: number } {
  const fps = outputFps(p);
  const pr = s.preset === 'custom' ? null : PRESETS[s.preset];
  const full = pr
    ? { width: pr.width, height: pr.height, fps }
    : { width: even(s.width > 0 ? s.width : p.settings.width), height: even(s.height > 0 ? s.height : p.settings.height), fps };
  return s.draft ? draftFormat(full) : full;
}

/**
 * Como o quadro do projeto entra no vídeo de saída: escala `scale` e deslocamento
 * (x, y) em pixels da saída. Proporção diferente: o quadro inteiro cabe no meio,
 * com faixas pretas (nada é cortado). `place` 'top': em cima, logo abaixo das abas do app.
 */
export function fitTransform(srcW: number, srcH: number, outW: number, outH: number, place: FramePlace = 'middle'): { scale: number; x: number; y: number } {
  const scale = Math.min(outW / srcW, outH / srcH);
  const middle = (outH - srcH * scale) / 2;
  return { scale, x: (outW - srcW * scale) / 2, y: place === 'top' ? Math.min(middle, Math.round((SAFE_ZONE_ALL.top + SAFE_MARGIN) * outH)) : middle };
}

/** O projeto e a saída têm proporções diferentes (sobram faixas pretas)? */
export function aspectMismatch(srcW: number, srcH: number, outW: number, outH: number): boolean {
  return Math.abs(srcW / srcH - outW / outH) > 0.01;
}

export const orientation = (w: number, h: number) => (h > w ? 'em pé' : w > h ? 'deitado' : 'quadrado');

/** Bits por pixel por quadro, a 30 fps, de cada qualidade (Alta dá ~10 Mbps em 1080p30, perto do que o YouTube recomenda). */
const BPP: Record<ExportQuality, number> = { alta: 0.16, media: 0.1, leve: 0.05 };

/** Taxa de bits do vídeo (bits/s). Mais quadros por segundo pedem mais bits, mas não o dobro. */
export function videoBitrate(width: number, height: number, fps: number, q: ExportQuality): number {
  const raw = BPP[q] * width * height * 30 * Math.pow(Math.max(fps, 1) / 30, 0.75);
  return Math.max(200_000, Math.round(raw / 10_000) * 10_000);
}

export const AUDIO_BITRATE: Record<ExportQuality, number> = { alta: 192_000, media: 192_000, leve: 128_000 };

/** Só o áudio em MP3: Alta 320 kbps (o máximo do MP3), Média 192, Leve 128. */
export const MP3_BITRATE: Record<ExportQuality, number> = { alta: 320_000, media: 192_000, leve: 128_000 };
/** WAV: 48 kHz, 16 bits, estéreo (sem perda; a qualidade não muda nada). */
export const WAV_BYTES_PER_SECOND = 48_000 * 2 * 2;

/** Extensão do arquivo que sai. */
export function fileExtension(content: ExportContent, audioFormat: AudioFormat): 'mp4' | 'mp3' | 'wav' {
  return content === 'audio' ? audioFormat : 'mp4';
}

/** Tamanho estimado do Só o áudio, em bytes. */
export function estimateAudioBytes(duration: number, format: AudioFormat, q: ExportQuality): number {
  if (format === 'wav') return Math.round(44 + duration * WAV_BYTES_PER_SECOND);
  return Math.round((MP3_BITRATE[q] / 8) * duration + 2_000);
}

/** Tempo estimado do Só o áudio: misturar e gravar o som leva bem menos que o tempo do vídeo (de novo para medir o volume). */
export function estimateAudioSeconds(duration: number, measure: boolean): number {
  const pass = 1 + duration / 60;
  return pass * (measure ? 2 : 1);
}

/** Projeto tem algum som que vai para o vídeo? (mesma regra da exportação: vídeo com som, sem mudo, faixa visível). */
export function hasAudio(p: Project): boolean {
  return compileAudioPlan(p).segments.length > 0;
}

/** Tamanho estimado do arquivo, em bytes (a taxa de bits é a média pedida ao codificador). */
export function estimateBytes(duration: number, width: number, height: number, fps: number, q: ExportQuality, audio: boolean): number {
  const bits = (videoBitrate(width, height, fps, q) + (audio ? AUDIO_BITRATE[q] : 0)) * duration;
  return Math.round(bits / 8 + 50_000);
}

/**
 * Velocidade da exportação neste computador, em megapixels por segundo (quadros ×
 * pixels ÷ tempo). Antes da primeira exportação, um chute para um notebook comum;
 * depois, a medida da última exportação.
 */
export const DEFAULT_SPEED = 12;

/** Tempo estimado em segundos: os quadros pela velocidade medida, mais a preparação. */
export function estimateSeconds(frames: number, width: number, height: number, speedMpx: number, loudness: boolean): number {
  const speed = speedMpx > 0 ? speedMpx : DEFAULT_SPEED;
  return (frames * width * height) / 1e6 / speed + 2 + (loudness ? 2 : 0);
}

/** Nova medida da velocidade: média com a anterior, para uma exportação esquisita não estragar a próxima estimativa. */
export function blendSpeed(previous: number | null, measured: number): number {
  if (!(measured > 0) || !Number.isFinite(measured)) return previous ?? DEFAULT_SPEED;
  return previous && previous > 0 ? previous * 0.4 + measured * 0.6 : measured;
}

/** "~40 s", "~2 min", "~1 h 10 min". */
export function fmtDuration(seconds: number): string {
  const s = Math.max(1, Math.round(seconds));
  if (s < 55) return `~${Math.max(5, Math.round(s / 5) * 5)} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `~${m} min`;
  return `~${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}

/** "85 MB", "1,2 GB". */
export function fmtSize(bytes: number): string {
  const mb = bytes / 1e6;
  if (mb < 1) return '<1 MB';
  if (mb < 1000) return `${mb < 10 ? mb.toFixed(1).replace('.', ',') : Math.round(mb)} MB`;
  return `${(mb / 1000).toFixed(1).replace('.', ',')} GB`;
}

/** fps para mostrar: "30", "29,97", "23,976". */
export function fmtFps(fps: number): string {
  if (Math.abs(fps - Math.round(fps)) < 1e-6) return String(Math.round(fps));
  return (Math.round(fps * 1000) / 1000).toString().replace('.', ',');
}

/** Nome de arquivo válido no Windows (sem \ / : * ? " < > | e sem ponto ou espaço no fim). */
export function safeFileName(name: string): string {
  const clean = name
    .replace(/\.(mp4|mp3|wav|mov)$/i, '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '');
  const base = clean.slice(0, 150).trim() || 'Vídeo';
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(base) ? `${base} (vídeo)` : base;
}

/**
 * Áreas que a interface de cada rede cobre num vídeo em pé (frações da largura e
 * da altura). Aproximadas: mudam com o app, o aparelho e o tamanho da legenda do post.
 * `rail` é a coluna de botões da direita (curtir, comentar, compartilhar).
 */
export interface SafeZone {
  top: number;
  bottom: number;
  left: number;
  right: number;
  rail: { x0: number; y0: number; x1: number; y1: number };
}

/**
 * Medidas do post comum, não as de anúncio: as das redes para anúncio (35% embaixo no Reels) contam o botão de compra
 * e cobriam um terço do vídeo. O Reels foi medido num print do celular do Bruno (tela 20:9, dez/2026): as abas acabam
 * em 6% da altura, o ícone de salvar começa em 83% e o nome da conta em 87%, e os botões ficam de 46% a 95%, a partir
 * de 84% da largura (o quadro enche a altura entre a barra de status e a de baixo). A faixa de baixo começa no salvar,
 * com folga para a legenda do post em duas linhas. O TikTok e o Shorts (16% a 17% nas medidas publicadas do post
 * comum) põem o nome um pouco mais alto.
 */
export const SAFE_ZONES: Record<Platform, SafeZone> = {
  tiktok: { top: 160 / 1920, bottom: 320 / 1920, left: 60 / 1080, right: 60 / 1080, rail: { x0: 930 / 1080, y0: 720 / 1920, x1: 1, y1: 1780 / 1920 } },
  reels: { top: 135 / 1920, bottom: 300 / 1920, left: 65 / 1080, right: 65 / 1080, rail: { x0: 920 / 1080, y0: 875 / 1920, x1: 1, y1: 1815 / 1920 } },
  shorts: { top: 160 / 1920, bottom: 310 / 1920, left: 48 / 1080, right: 48 / 1080, rail: { x0: 940 / 1080, y0: 860 / 1920, x1: 1, y1: 1820 / 1920 } },
};

/** As áreas das três redes juntas: o vídeo em pé costuma ir para o TikTok, o Reels e o Shorts. */
export const SAFE_ZONE_ALL: SafeZone = (() => {
  const zs = Object.values(SAFE_ZONES);
  return {
    top: Math.max(...zs.map((z) => z.top)),
    bottom: Math.max(...zs.map((z) => z.bottom)),
    left: Math.max(...zs.map((z) => z.left)),
    right: Math.max(...zs.map((z) => z.right)),
    rail: {
      x0: Math.min(...zs.map((z) => z.rail.x0)),
      y0: Math.min(...zs.map((z) => z.rail.y0)),
      x1: 1,
      y1: Math.max(...zs.map((z) => z.rail.y1)),
    },
  };
})();

/** Retângulo em frações do quadro. */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Parte do texto que precisa ficar embaixo da interface para valer o aviso (encostar não conta). */
const COVER_MIN = 0.2;

/** O retângulo fica (em pelo menos 20% da área dele) na faixa de cima, na de baixo ou embaixo dos botões? */
export function coveredBy(box: Box, z: SafeZone): 'topo' | 'rodapé' | 'botões' | null {
  const area = Math.max(1e-9, (box.x1 - box.x0) * (box.y1 - box.y0));
  const overlap = (b: Box) => (Math.max(0, Math.min(box.x1, b.x1) - Math.max(box.x0, b.x0)) * Math.max(0, Math.min(box.y1, b.y1) - Math.max(box.y0, b.y0))) / area;
  if (overlap({ x0: 0, y0: 0, x1: 1, y1: z.top }) >= COVER_MIN) return 'topo';
  if (overlap({ x0: 0, y0: 1 - z.bottom, x1: 1, y1: 1 }) >= COVER_MIN) return 'rodapé';
  if (overlap(z.rail) >= COVER_MIN) return 'botões';
  return null;
}

/** Folga entre o texto movido e a faixa coberta (fração da altura). */
export const SAFE_MARGIN = 0.02;

/**
 * Quanto (em fração da altura do vídeo que sai) um texto na faixa de cima ou na de
 * baixo precisa andar para ficar logo fora dela (negativo sobe). null: não está numa
 * dessas faixas (embaixo dos botões da direita o jeito é texto mais curto, não outra
 * altura) ou não cabe entre as duas. `home`: a altura (fração) em que a base do texto
 * fica quando sai da faixa de baixo; a legenda do vídeo em pé vai para um pouco abaixo
 * do meio, não para logo acima do nome da conta.
 */
export function safeShift(box: Box, z: SafeZone, home?: number): number | null {
  const where = coveredBy(box, z);
  if (where === 'rodapé' && home !== undefined && home < 1 - z.bottom - SAFE_MARGIN) {
    const dy = home - box.y1;
    if (box.y0 + dy >= z.top + SAFE_MARGIN) return dy;
  }
  if (where === 'rodapé') {
    const dy = 1 - z.bottom - SAFE_MARGIN - box.y1;
    return box.y0 + dy >= z.top + SAFE_MARGIN ? dy : null;
  }
  if (where === 'topo') {
    const dy = z.top + SAFE_MARGIN - box.y0;
    return box.y1 + dy <= 1 - z.bottom - SAFE_MARGIN ? dy : null;
  }
  return null;
}

/** Ops que andam a Posição Y de um texto `dy` px, mantendo a animação (os pontos andam juntos). */
export function shiftYOps(c: Clip, dy: number): Op[] {
  const d = propDef('y')!;
  const clamp = (v: number) => Math.min(d.max, Math.max(d.min, Math.round(v)));
  const ap = c.props.y;
  if (ap?.keyframes.length)
    return ap.keyframes.map((k) => ({ op: 'setKeyframe' as const, clipId: c.id, prop: 'y', t: k.t, v: clamp(k.v + dy), ease: k.ease, keyframeId: k.id }));
  return [{ op: 'setProperty', clipId: c.id, prop: 'y', value: clamp((ap?.value ?? 0) + dy) }];
}

/**
 * Nome do arquivo na tentativa `n` (1, 2, 3...) quando o anterior já existe:
 * "Vídeo.mp4", depois "Vídeo (YouTube).mp4", "Vídeo (YouTube 2).mp4"... Sem
 * formato: "Vídeo (2).mp4", como no Windows. `ext`: mp4, ou mp3 e wav no Só o áudio.
 */
export function candidateName(base: string, alt: string | undefined, n: number, ext = 'mp4'): string {
  const tag = alt ? safeFileName(alt) : '';
  const e = /^(mp4|mp3|wav|png)$/.test(ext) ? ext : 'mp4';
  if (n <= 1) return `${base}.${e}`;
  if (!tag) return `${base} (${n}).${e}`;
  return n === 2 ? `${base} (${tag}).${e}` : `${base} (${tag} ${n - 1}).${e}`;
}
