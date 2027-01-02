// Montagem dos argumentos do ffmpeg. O vídeo chega como quadros RGBA já
// compostos (pelo mesmo renderFrame da prévia); o som chega já mixado pelo motor
// de áudio (src/core/audio, o mesmo da prévia), num WAV temporário. O grafo de
// filtros vai num arquivo de script, ao lado da saída.

import { type FrameRange, rangesBySource } from './audio/variantWindow';
import { isKeySound } from './audio/keySound';
import { compileAudioPlan } from './audio/plan';
import { type Project, projectDuration } from './model';
import { SAMPLE_RATE } from './time';

/** Teto dos argumentos: a linha de comando do Windows tem no máximo 32.767 caracteres. */
export const MAX_ARGS_CHARS = 30_000;

export function exportDuration(p: Project): number {
  return projectDuration(p);
}

export function frameCount(p: Project, fps = p.settings.fps): number {
  return Math.max(1, Math.round(exportDuration(p) * fps));
}

/** Quadros de um trecho (cache de render). */
export function rangeFrameCount(range: { start: number; end: number }, fps: number): number {
  return Math.max(1, Math.round((range.end - range.start) * fps));
}

/**
 * Volume Redes sociais: −9 LUFS, o nível das músicas lançadas hoje (até dez/2026 ele se chamava Alto, e o
 * Redes era −14, baixo demais no celular). O celular toca o arquivo como ele é, então é ele que faz o vídeo
 * soar alto. Um ganho só não chega lá (os picos passariam do máximo): sobe tudo e um limitador segura só os picos.
 */
export const SOCIAL_LUFS = -9;

/**
 * Volume Confortável: −12 LUFS, um pouco abaixo do Redes sociais (3 dB), pelo mesmo caminho dele. Já foi −23 (o
 * da TV) e −16: no celular, na metade do volume, os dois ficavam baixos demais.
 * Som alto abaixa até ele; som baixo sobe, mas no máximo COMFORT_MAX_BOOST_DB.
 */
export const COMFORT_LUFS = -12;

/**
 * Quanto o Confortável sobe um som baixo, no máximo (dB). Um vídeo com chiado a −34 LUFS
 * sobe 14 dB (não os 22 até o alvo): o chiado de fundo não vira o som principal.
 */
export const COMFORT_MAX_BOOST_DB = 14;

/** Teto dos picos (dBTP): a folga cobre o que o AAC e o MP3 acrescentam ao comprimir (medido: até 2,2 dB em fala com música). */
export const PEAK_DB = -2.5;
/** Quanto o ganho pode subir além da conta simples, para repor o que o limitador tirou (dB). Mais que isso, distorceria. */
export const LIMITER_MAX_EXTRA_DB = 6;

/**
 * Como o volume sai na exportação: `original` (como está na linha do tempo, igual à prévia), `confortavel`
 * (−12 LUFS: abaixa o som alto e sobe o baixo até 14 dB, então um chiado de fundo não sobe muito) ou
 * `redes` (−9 LUFS: sobe ou abaixa o quanto precisar). Nos dois, um limitador segura os picos.
 */
export type VolumeMode = 'original' | 'confortavel' | 'redes';
export const VOLUME_MODES = ['original', 'confortavel', 'redes'] as const;

/** O volume pedido por nome. `alto` (o nome antigo do Redes sociais) ainda vale, para ajustes gravados e pedidos antigos. */
export const volumeMode = (v: unknown): VolumeMode | null => (v === 'alto' ? 'redes' : (VOLUME_MODES.find((m) => m === v) ?? null));

/** Volume alvo (LUFS) de cada modo; null: o som sai como está, sem medir. */
export function volumeTarget(mode: VolumeMode): number | null {
  return mode === 'redes' ? SOCIAL_LUFS : mode === 'confortavel' ? COMFORT_LUFS : null;
}

/** O que a primeira passada mediu (a segunda usa para aplicar um ganho só). */
export interface LoudnessMeasure {
  input_i: number;
  input_tp: number;
  input_lra: number;
  input_thresh: number;
  target_offset: number;
  /** O volume (LUFS) em que o som deve sair. */
  target?: number;
  /** O ganho (dB) antes do limitador, já acertado. Sem ele, a conta simples até o alvo. */
  limitGain?: number;
}

/** Quanto o volume muda ao exportar, em dB (positivo: sobe). 0 quando nada muda. */
export function volumeChangeDb(mode: VolumeMode, m: LoudnessMeasure | null): number {
  const target = volumeTarget(mode);
  if (target === null || !m) return 0;
  const gain = target - m.input_i;
  // Confortável sobe um som baixo só até COMFORT_MAX_BOOST_DB (o chiado de fundo sobe junto).
  return mode === 'confortavel' ? Math.min(COMFORT_MAX_BOOST_DB, gain) : gain;
}

/**
 * A medida a aplicar na exportação (com o alvo que a segunda passada usa), ou null quando o som
 * sai como está. No Confortável com um som muito baixo, o alvo é o som medido mais 14 dB.
 */
export function loudnessToApply(mode: VolumeMode, m: LoudnessMeasure | null): LoudnessMeasure | null {
  const target = volumeTarget(mode);
  if (target === null || !m) return null;
  return { ...m, target: Math.round((m.input_i + volumeChangeDb(mode, m)) * 100) / 100 };
}

/** O que acontece com o volume ao exportar, para o medidor da tela Áudio (`lufs`: o volume médio medido). */
export function loudnessVerdict(lufs: number | null, mode: VolumeMode): string {
  if (lufs === null) return '';
  if (mode === 'original') return 'sai como está';
  if (mode === 'confortavel') {
    const off = lufs - COMFORT_LUFS;
    if (Math.abs(off) <= 1) return 'no volume confortável';
    if (off > 0) return `${off.toFixed(0)} dB acima do confortável: abaixa ao exportar`;
    return -off > COMFORT_MAX_BOOST_DB
      ? `${Math.abs(off).toFixed(0)} dB abaixo do confortável: sobe ${COMFORT_MAX_BOOST_DB} dB (o máximo)`
      : `${Math.abs(off).toFixed(0)} dB abaixo do confortável: sobe ao exportar`;
  }
  const off = lufs - SOCIAL_LUFS;
  return Math.abs(off) <= 1 ? 'no volume das redes' : `${Math.abs(off).toFixed(0)} dB ${off < 0 ? 'abaixo das redes: sobe' : 'acima das redes: abaixa'} ao exportar`;
}

/** A partir de quanto aumento (dB) o aviso aparece: o chiado de fundo sobe junto com a voz. */
export const BIG_BOOST_DB = 12;

/** Aviso para a fila: no Redes sociais, o som estava baixo e subiu muito (o chiado sobe junto). O Confortável não sobe tanto. */
export function volumeWarning(mode: VolumeMode, m: LoudnessMeasure | null, audioOnly = false): string | undefined {
  const gain = volumeChangeDb(mode, m);
  if (!m || mode !== 'redes' || gain < BIG_BOOST_DB) return undefined;
  const lufs = (n: number) => `${n < 0 ? '−' : ''}${Math.abs(Math.round(n))} LUFS`;
  return `O som estava baixo (${lufs(m.input_i)}) e subiu ${Math.round(gain)} dB para o volume das redes sociais: um chiado de fundo sobe junto. Se ${audioOnly ? 'o áudio' : 'o vídeo'} ficou alto ou com chiado, exporte de novo com o volume Confortável.`;
}

/** Como codificar. Sem nada: o tamanho e o fps do projeto, x264 em qualidade constante (CRF 18). */
export interface EncodeOptions {
  width?: number;
  height?: number;
  fps?: number;
  encoder?: 'x264' | 'qsv';
  /** Taxa média do vídeo em bits/s (a tela Exportar sempre manda; o tamanho do arquivo fica previsível). */
  videoBitrate?: number;
  audioBitrate?: number;
  /** Quadros entre os pontos de parada (sem isto, o padrão do codificador). */
  gop?: number;
  /** Medida da primeira passada, com o alvo: a exportação acerta o volume num ganho só. */
  loudness?: LoudnessMeasure | null;
  /** Só este trecho da linha do tempo (s), com o som dele: o cache de render da prévia. */
  range?: { start: number; end: number };
  /** O som já mixado (WAV em ponto flutuante do trecho exportado). Sem ele, o vídeo sai sem som (como em Só o vídeo). */
  audioFile?: string;
  /** Como os quadros chegam: RGBA (padrão) ou NV12 já em BT.709 de faixa limitada (convertido pela placa de vídeo). */
  pixels?: 'rgba' | 'nv12';
  /** Fundo transparente: ProRes 4444 num .mov, sem som. */
  alpha?: boolean;
}

/** Amostras de som da exportação (do trecho, se houver), no fps de saída. */
export function exportAudioFrames(p: Project, fps: number, range?: { start: number; end: number }): { frame0: number; frames: number } {
  const total = (range ? rangeFrameCount(range, fps) : frameCount(p, fps)) / fps;
  return { frame0: range ? Math.round(range.start * SAMPLE_RATE) : 0, frames: Math.round(total * SAMPLE_RATE) };
}

/** O projeto tem som para exportar? */
export function hasAudio(p: Project): boolean {
  return compileAudioPlan(p).segments.length > 0;
}

/** O som que entra na mixagem: cada vídeo, com a cadeia da Voz recomendada quando ligada (uma vez por fonte). */
export function audioSources(p: Project): { source: string; path: string; fx: string | null; range?: FrameRange }[] {
  const out = new Map<string, { source: string; path: string; fx: string | null; range?: FrameRange }>();
  const segs = compileAudioPlan(p).segments.filter((s) => !isKeySound(s.source));
  // O som processado só é feito no pedaço que os clipes leem (variantWindow.ts).
  const ranges = rangesBySource(segs);
  for (const s of segs) if (!out.has(s.source)) out.set(s.source, { source: s.source, path: s.path, fx: s.fx, ...(s.fx ? { range: ranges.get(s.source) } : {}) });
  return [...out.values()];
}

/** Só mede (o loudnorm escreve a medida e o som é descartado): o alvo daqui não muda nada. */
const MEASURE = 'loudnorm=I=-14:TP=-1:LRA=20:print_format=json';

/** Sobe `gain` dB e segura os picos. O limitador roda a 192 kHz para pegar também o pico entre as amostras. */
const limiterFilter = (gain: number) =>
  `volume=${gain.toFixed(2)}dB,aresample=${SAMPLE_RATE * 4},alimiter=limit=${Math.pow(10, PEAK_DB / 20).toFixed(4)}:attack=5:release=60:level=false:latency=true,aresample=${SAMPLE_RATE}`;

/** Mede como o som fica depois do limitador com este ganho. */
export function limiterScanArgs(gain: number): string[] {
  return ['-af', `${limiterFilter(gain)},${MEASURE}`, '-f', 'null', '-'];
}

/**
 * Acha o ganho que, depois do limitador, chega ao alvo (o limitador tira um pouco do volume).
 * `scan` mede o som com um ganho. Som que cabe no teto sem limitar não precisa medir de novo.
 */
export async function fitLimiter(m: LoudnessMeasure, target: number, scan: (gain: number) => Promise<LoudnessMeasure | null>): Promise<LoudnessMeasure> {
  const base = target - m.input_i;
  let gain = base;
  for (let i = 0; i < 3 && m.input_tp + gain > PEAK_DB; i++) {
    const r = await scan(gain);
    if (!r) break;
    const missing = target - r.input_i;
    if (Math.abs(missing) <= 0.3) break;
    // Subir 1 dB com o limitador agindo rende menos que 1 dB.
    const next = Math.min(base + LIMITER_MAX_EXTRA_DB, gain + missing * 1.4);
    if (Math.abs(next - gain) < 0.1) break;
    gain = next;
  }
  return { ...m, target, limitGain: Math.round(gain * 100) / 100 };
}

/**
 * Segunda passada: o mesmo ganho no vídeo inteiro, com os picos segurados. (O loudnorm não serve aqui: quando o
 * pico não cabe, ele troca sozinho o ganho único por um que sobe e desce, e a parte calma fica tão alta quanto a forte.)
 */
export function volumeFilter(m: LoudnessMeasure): string {
  return limiterFilter(m.limitGain ?? (m.target ?? m.input_i) - m.input_i);
}

/** Formato do arquivo em Só o áudio: MP3 (toca em qualquer lugar) ou WAV (sem perda, 16 bits). */
export type AudioFormat = 'mp3' | 'wav';
export const AUDIO_FORMATS = ['mp3', 'wav'] as const;

/**
 * Só o áudio: o que o ffmpeg faz com o som mixado (que chega pela entrada padrão,
 * f32le 48 kHz estéreo): o volume, se for ajustar, e o arquivo MP3 ou WAV.
 */
export function audioOnlyArgs(outPath: string, format: AudioFormat, bitrate: number, loudness: LoudnessMeasure | null): string[] {
  const args = ['-loglevel', 'error', '-y'];
  if (loudness) args.push('-af', volumeFilter(loudness));
  if (format === 'wav') args.push('-c:a', 'pcm_s16le', '-ar', String(SAMPLE_RATE), '-f', 'wav', outPath);
  else args.push('-c:a', 'libmp3lame', '-b:a', `${Math.round(bitrate / 1000)}k`, '-ar', String(SAMPLE_RATE), '-f', 'mp3', outPath);
  return args;
}

/**
 * Argumentos do ffmpeg e o texto do script de filtros, que quem chama grava em
 * `scriptPath` antes de rodar. Lança Error (em pt-BR) quando a linha de comando
 * passaria de MAX_ARGS_CHARS.
 */
export function buildFfmpegArgs(p: Project, outPath: string, scriptPath: string, enc: EncodeOptions = {}): { args: string[]; script: string } {
  const W = enc.width ?? p.settings.width;
  const H = enc.height ?? p.settings.height;
  const fps = enc.fps ?? p.settings.fps;
  const qsv = enc.encoder === 'qsv';
  const range = enc.range;
  const total = (range ? rangeFrameCount(range, fps) : frameCount(p, fps)) / fps;
  const nv12 = enc.pixels === 'nv12';
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', nv12 ? 'nv12' : 'rgba', '-s', `${W}x${H}`, '-r', fpsArg(fps), '-i', 'pipe:0'];
  if (enc.audioFile) args.push('-i', enc.audioFile);
  args.push('-filter_complex_script', scriptPath, '-map', '[vout]');
  if (enc.alpha) {
    // Fundo transparente: ProRes 4444 em .mov, o que os editores de vídeo abrem com a transparência.
    args.push('-c:v', 'prores_ks', '-profile:v', '4444', '-vendor', 'apl0', '-qscale:v', '11', '-alpha_bits', '8', '-pix_fmt', 'yuva444p10le', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', '-t', total.toFixed(3), '-f', 'mov', outPath);
    return { args, script: '[0:v]scale=out_color_matrix=bt709:out_range=tv,format=yuva444p10le[vout]' };
  }
  const filters: string[] = [];
  if (enc.audioFile) {
    // apad + -t: o som cobre o vídeo inteiro, mesmo se o som mixado sair umas amostras mais curto.
    filters.push(`[1:a]${enc.loudness ? `${volumeFilter(enc.loudness)},` : ''}apad=whole_len=${Math.round(total * SAMPLE_RATE)}[aout]`);
    args.push('-map', '[aout]', '-c:a', 'aac', '-b:a', `${Math.round((enc.audioBitrate ?? 192_000) / 1000)}k`);
  }
  const rate = enc.videoBitrate;
  const rateArgs = (b: number) => ['-b:v', String(b), '-maxrate', String(Math.round(b * 1.5)), '-bufsize', String(b * 2)];
  if (qsv) args.push('-c:v', 'h264_qsv', '-preset', 'medium', '-profile:v', 'high', ...(rate ? rateArgs(rate) : ['-global_quality', '20']));
  else args.push('-c:v', 'libx264', '-preset', 'veryfast', ...(rate ? rateArgs(rate) : ['-crf', '18']), '-pix_fmt', 'yuv420p');
  if (enc.gop) args.push('-g', String(enc.gop));
  args.push(
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-movflags', '+faststart', '-t', total.toFixed(3), '-f', 'mp4', outPath,
  );
  // RGB do canvas → YUV com a matriz BT.709 (a que o Chromium e os players usam
  // para HD) e marcado no arquivo: as cores do MP4 ficam iguais às da prévia.
  // O Quick Sync recebe NV12 (o mesmo 4:2:0, com outro arranjo na memória).
  // Quadro que já chega em NV12 só ganha a marca das cores: nada é convertido de novo.
  // `copy`, só no Quick Sync: sem conversão no caminho, e com largura e altura múltiplas de 16 (720×1280), o ffmpeg
  // entrega ao codificador a própria memória em que o quadro chegou, num endereço que muda e é reaproveitado a cada
  // quadro, e saíam quadros antigos no meio do vídeo. Passando pelo `copy`, ele usa sempre a memória dele.
  const colors = nv12 ? `setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709${qsv ? ',copy' : ''}` : 'scale=out_color_matrix=bt709:out_range=tv';
  const script = [`[0:v]${colors},format=${qsv ? 'nv12' : 'yuv420p'}[vout]`, ...filters].join(';\n');
  return { args, script };
}

/** Saída do ffmpeg para a primeira passada do volume (o som chega mixado pela entrada padrão). */
export function loudnessScanArgs(): string[] {
  return ['-af', MEASURE, '-f', 'null', '-'];
}

/** Lê a medida que o loudnorm escreve no fim (JSON no stderr). null: sem medida ou silêncio. */
export function parseLoudness(stderr: string): LoudnessMeasure | null {
  const start = stderr.lastIndexOf('"input_i"');
  if (start < 0) return null;
  const open = stderr.lastIndexOf('{', start);
  const close = stderr.indexOf('}', start);
  if (open < 0 || close < 0) return null;
  let raw: Record<string, string>;
  try {
    raw = JSON.parse(stderr.slice(open, close + 1));
  } catch {
    return null;
  }
  const keys = ['input_i', 'input_tp', 'input_lra', 'input_thresh', 'target_offset'] as const;
  const m = {} as LoudnessMeasure;
  for (const k of keys) {
    const v = Number(raw[k]);
    if (!Number.isFinite(v)) return null;
    m[k] = v;
  }
  // Silêncio (ou quase): não há o que ajustar.
  if (m.input_i < -70) return null;
  return m;
}

export interface ProbeResult {
  duration: number;
  /** Tamanho como o vídeo aparece na tela (já com rotação e proporção de pixel). */
  width: number;
  height: number;
  hasAudio: boolean;
  /** Quadros por segundo do arquivo, quando o ffmpeg informa. */
  fps?: number;
}

/**
 * O ffmpeg mostra o fps com 2 casas ("23.98" para 24000/1001). Usar o valor
 * arredondado atrasaria a busca de quadro e repetiria um quadro a cada poucos
 * segundos; então volta ao valor exato (NTSC) ou ao inteiro (média de celular).
 */
export function exactFps(shown: number): number {
  const n = Math.round(shown * 1.001);
  const ntsc = (n * 1000) / 1001;
  if (Math.abs(shown - Math.round(shown)) > 0.006 && Math.abs(shown - ntsc) < 0.006) return ntsc;
  if (Math.abs(shown - Math.round(shown)) < 0.05) return Math.round(shown);
  return shown;
}

/** fps para a linha de comando do ffmpeg: fração exata quando é NTSC (24000/1001). */
export function fpsArg(fps: number): string {
  const n = Math.round(fps * 1.001);
  if (Math.abs(fps - Math.round(fps)) > 1e-9 && Math.abs(fps - (n * 1000) / 1001) < 1e-9) return `${n * 1000}/1001`;
  return String(fps);
}

/** Lê a saída de `ffmpeg -i arquivo` (stderr). */
export function parseFfmpegProbe(stderr: string): ProbeResult | null {
  const d = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
  const line = /Stream #[^\n]*Video:[^\n]*/.exec(stderr)?.[0];
  const v = line && /(\d{2,5})x(\d{2,5})/.exec(line);
  const hasAudio = /Stream #[^\n]*Audio:/.test(stderr);
  // Só som (mp3, m4a, wav…): vai para a faixa Música, sem tamanho. Capa de mp3 ("attached pic") não conta como vídeo.
  if (d && hasAudio && (!line || /attached pic/.test(line)))
    return { duration: Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]), width: 0, height: 0, hasAudio: true };
  if (!d || !line || !v) return null;
  let width = Number(v[1]);
  let height = Number(v[2]);
  // Pixel não quadrado: "[SAR 4:3 DAR 16:9]".
  const sar = /\[SAR (\d+):(\d+)/.exec(line);
  if (sar && Number(sar[1]) > 0 && Number(sar[2]) > 0 && sar[1] !== sar[2]) width = Math.round((width * Number(sar[1])) / Number(sar[2]));
  // Celular em pé: "displaymatrix: rotation of -90.00 degrees" (ffmpeg 6/7), "Display Matrix: rotation
  // of -90.00 degrees" (8.1+) ou "rotate : 90" (antigas). Só no bloco deste vídeo, até o próximo stream.
  const after = stderr.slice(stderr.indexOf(line) + line.length);
  const next = after.search(/\n\s*Stream #/);
  const block = next >= 0 ? after.slice(0, next) : after;
  const rot = /rotation of (-?\d+(?:\.\d+)?) degrees/i.exec(block) ?? /rotate\s*:\s*(-?\d+)/.exec(block);
  if (rot && Math.abs(Math.round(Number(rot[1]))) % 180 === 90) [width, height] = [height, width];
  const f = /(\d+(?:\.\d+)?) fps/.exec(line);
  const fps = f ? exactFps(Number(f[1])) : undefined;
  return {
    duration: Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]),
    width,
    height,
    hasAudio,
    ...(fps && fps >= 1 && fps <= 120 ? { fps } : {}),
  };
}
