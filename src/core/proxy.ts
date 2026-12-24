// Proxies: cópias leves (540p) dos vídeos, só para a prévia. A exportação usa
// sempre o original. Puro (sem Node nem DOM): o processo principal executa.

/** Lado menor do proxy, em pixels (540p em pé ou deitado). */
export const PROXY_SHORT_SIDE = 540;
/** Muda quando o jeito de fazer o proxy muda: os antigos deixam de valer e são refeitos. */
export const PROXY_VERSION = 1;
/** Vídeos com o lado menor até este tamanho já são leves (até 720p) e ficam sem proxy, se forem H.264. */
export const LIGHT_SHORT_SIDE = 720;
/**
 * Quadros entre dois quadros-chave do proxy: buscar um quadro qualquer decodifica no máximo isso
 * (em 540p, poucos milissegundos). Era 15: o dobro de quadros-chave deixava o proxy ~10% maior.
 */
export const PROXY_GOP = 30;
/**
 * Qualidade do proxy. x264: CRF 27 com o filtro de blocos ligado (sem -tune fastdecode) dá ~44% menos
 * espaço que o antigo CRF 24 sem o filtro, com a imagem quase igual (SSIM 0,974 contra 0,982, medido em
 * 540p). Quick Sync: a mesma ideia na escala dele (era 25). Proxies já feitos continuam valendo.
 */
export const PROXY_CRF = 27;
export const PROXY_QSV_QUALITY = 28;

export interface ProbeExtras {
  /** Codec do vídeo, como o ffmpeg escreve (h264, hevc, vp9, av1, prores...). */
  videoCodec?: string;
  /** Codec do áudio (aac, mp3, opus...). */
  audioCodec?: string;
  /** "start:" do arquivo, em segundos. */
  startTime?: number;
}

/** Codec do vídeo e do áudio e o início do arquivo, do texto que o `ffmpeg -i` escreve. */
export function parseProbeExtras(stderr: string): ProbeExtras {
  const out: ProbeExtras = {};
  const v = /Stream #[^\n]*Video:\s*([a-z0-9_]+)/i.exec(stderr);
  if (v) out.videoCodec = v[1].toLowerCase();
  const a = /Stream #[^\n]*Audio:\s*([a-z0-9_]+)/i.exec(stderr);
  if (a) out.audioCodec = a[1].toLowerCase();
  const s = /Duration:[^\n]*?start:\s*(-?\d+(?:\.\d+)?)/.exec(stderr);
  if (s) out.startTime = Number(s[1]);
  return out;
}

export interface ProxySource extends ProbeExtras {
  /** Tamanho em que o vídeo aparece (já girado e com pixel quadrado). */
  width: number;
  height: number;
  hasAudio: boolean;
}

/**
 * Este vídeo ganha proxy? Ganha o que pesa para decodificar: maior que 720p ou
 * num codec que não é H.264 (HEVC de celular, VP9, AV1, ProRes). Um arquivo que
 * não começa no zero fica sem: a prévia precisa do mesmo quadro no mesmo tempo
 * do original, e o proxy começaria no zero.
 */
export function needsProxy(src: ProxySource): boolean {
  if (!(src.width > 0 && src.height > 0)) return false;
  if (src.startTime !== undefined && Math.abs(src.startTime) > 0.01) return false;
  if (Math.min(src.width, src.height) > LIGHT_SHORT_SIDE) return true;
  return !!src.videoCodec && src.videoCodec !== 'h264';
}

/** Tamanho do proxy: o lado menor vira 540 (nunca aumenta), com a mesma proporção e medidas pares. */
export function proxySize(width: number, height: number): { width: number; height: number } {
  const k = Math.min(1, PROXY_SHORT_SIDE / Math.min(width, height));
  const even = (n: number) => Math.max(16, Math.round((n * k) / 2) * 2);
  return { width: even(width), height: even(height) };
}

/** Áudio que o Chromium toca dentro de um MP4 é copiado como está (mesmas amostras); o resto vira AAC. */
export function proxyAudio(src: Pick<ProxySource, 'hasAudio' | 'audioCodec'>): 'copy' | 'aac' | 'none' {
  if (!src.hasAudio) return 'none';
  return src.audioCodec && ['aac', 'mp3', 'opus', 'flac'].includes(src.audioCodec) ? 'copy' : 'aac';
}

export type ProxyEncoder = 'qsv' | 'x264';

/**
 * Argumentos do ffmpeg para fazer o proxy. Os quadros passam um a um, com o mesmo
 * tempo do original (sem duplicar nem descartar), para a prévia mostrar o mesmo
 * quadro que a exportação. Quadro-chave a cada PROXY_GOP quadros, para buscar rápido.
 * `qsv`: Quick Sync, o codificador de vídeo do processador Intel.
 */
export function proxyArgs(o: { src: string; out: string; width: number; height: number; audio: 'copy' | 'aac' | 'none'; encoder: ProxyEncoder }): string[] {
  const qsv = o.encoder === 'qsv';
  const video = qsv
    ? ['-c:v', 'h264_qsv', '-preset', 'veryfast', '-global_quality', String(PROXY_QSV_QUALITY), '-g', String(PROXY_GOP), '-bf', '0']
    : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(PROXY_CRF), '-g', String(PROXY_GOP), '-keyint_min', String(PROXY_GOP), '-sc_threshold', '0', '-bf', '0'];
  const maps = ['-map', '0:v:0', ...(o.audio === 'none' ? [] : ['-map', '0:a:0'])];
  const audio = o.audio === 'none' ? ['-an'] : o.audio === 'copy' ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '160k'];
  return [
    '-hide_banner',
    '-nostdin',
    '-y',
    '-loglevel',
    'error',
    '-progress',
    'pipe:1',
    '-nostats',
    // O tempo escrito no arquivo, sem descontar o começo dele: o mesmo quadro no mesmo tempo do original.
    '-copyts',
    '-i',
    o.src,
    ...maps,
    '-vf',
    `scale=${o.width}:${o.height}:flags=bicubic,setsar=1,format=${qsv ? 'nv12' : 'yuv420p'}`,
    '-fps_mode',
    'passthrough',
    ...video,
    ...audio,
    '-map_metadata',
    '-1',
    '-movflags',
    '+faststart',
    '-f',
    'mp4',
    o.out,
  ];
}

/** Andamento (0 a 1) a partir de uma linha do `-progress` do ffmpeg; null se a linha não diz o tempo. */
export function progressFromLine(line: string, duration: number): number | null {
  const m = /^out_time_(?:us|ms)=(\d+)/.exec(line.trim());
  if (!m || !(duration > 0)) return null;
  return Math.max(0, Math.min(1, Number(m[1]) / 1e6 / duration));
}

/** Ocupação do disco para mostrar: "850 MB", "1,2 GB". */
export function fmtBytes(n: number): string {
  if (n < 1024 ** 2) return `${Math.max(0, Math.round(n / 1024))} KB`;
  if (n < 1024 ** 3) return `${Math.round(n / 1024 ** 2)} MB`;
  return `${(n / 1024 ** 3).toFixed(1).replace('.', ',')} GB`;
}

export interface CacheFile {
  name: string;
  size: number;
  /** Último uso (ms). */
  used: number;
}

/**
 * Arquivos a apagar para a pasta caber em `limit` bytes: os usados há mais tempo
 * primeiro, sem tocar nos de `keep` (em uso agora).
 */
export function evictionList(files: readonly CacheFile[], limit: number, keep: ReadonlySet<string>): string[] {
  let total = files.reduce((s, f) => s + f.size, 0);
  const out: string[] = [];
  for (const f of [...files].sort((a, b) => a.used - b.used)) {
    if (total <= limit) break;
    if (keep.has(f.name)) continue;
    out.push(f.name);
    total -= f.size;
  }
  return out;
}

/** Tamanho de cada pedaço lido do original para reconhecer o conteúdo dele (começo, meio e fim). */
export const FINGERPRINT_CHUNK = 64 * 1024;

/**
 * Pedaços do arquivo que dão o nome do proxy: o começo, o meio e o fim (onde ficam o índice do MP4 e os primeiros e
 * últimos quadros). O nome sai do conteúdo, não da data: baixar o mesmo vídeo de novo, copiar ou mudar a data não
 * refaz um proxy de horas. Arquivo pequeno: ele inteiro.
 */
export function fingerprintRanges(size: number, chunk = FINGERPRINT_CHUNK): { at: number; len: number }[] {
  if (!(size > 0)) return [];
  if (size <= chunk * 3) return [{ at: 0, len: size }];
  return [
    { at: 0, len: chunk },
    { at: Math.floor((size - chunk) / 2), len: chunk },
    { at: size - chunk, len: chunk },
  ];
}

/** Lado da miniatura cinza usada para conferir se um proxy antigo é do mesmo vídeo. */
export const THUMB_SIDE = 16;

/** Pontos do vídeo (s) em que o proxy antigo e o original são comparados. */
export const thumbTimes = (duration: number): number[] => [0.2, 0.5, 0.8].map((f) => Math.round(duration * f * 1000) / 1000);

/**
 * O proxy antigo (feito antes de o original mudar de data, por exemplo baixado de novo) é do mesmo vídeo? Mesma
 * duração (até 0,05 s de diferença), o tamanho de proxy que este original teria e as
 * miniaturas cinzas (16×16) quase iguais nos pontos de `thumbTimes`: a cópia leve tem quase a mesma média por bloco;
 * outro vídeo do mesmo tamanho fica bem longe.
 */
export function sameVideo(
  a: { duration: number; width: number; height: number; thumbs: (Uint8Array | null)[] },
  b: { duration: number; width: number; height: number; thumbs: (Uint8Array | null)[] },
): boolean {
  if (!(a.duration > 0) || Math.abs(a.duration - b.duration) > 0.05) return false;
  if (a.width !== b.width || a.height !== b.height) return false;
  if (!a.thumbs.length || a.thumbs.length !== b.thumbs.length) return false;
  const n = THUMB_SIDE * THUMB_SIDE;
  for (let i = 0; i < a.thumbs.length; i++) {
    const x = a.thumbs[i];
    const y = b.thumbs[i];
    if (!x || !y || x.length !== n || y.length !== n) return false;
    let sum = 0;
    let worst = 0;
    for (let j = 0; j < n; j++) {
      const d = Math.abs(x[j] - y[j]);
      sum += d;
      if (d > worst) worst = d;
    }
    // Média por bloco até 6 níveis (de 255) e nenhum bloco muito diferente.
    if (sum / n > 6 || worst > 48) return false;
  }
  return true;
}
