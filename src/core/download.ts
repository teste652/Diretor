// Página "Baixar": a parte que não depende do Electron (argumentos do yt-dlp, leitura do que ele
// escreve e mensagens de erro em português). O processo principal (src/main/downloader.ts) roda o
// yt-dlp com isto; os testes (tests/download.test.ts) conferem sem rede.

export type DownloadMode = 'video' | 'audio';

/** Navegador de onde o yt-dlp pega o login (cookies), para vídeos que pedem conta (comum no Instagram). */
export const COOKIE_BROWSERS = ['firefox', 'chrome', 'edge', 'brave', 'opera', 'vivaldi'] as const;
export type CookieBrowser = (typeof COOKIE_BROWSERS)[number];

export type VideoInfo = {
  id: string;
  title: string;
  uploader: string | null;
  /** Segundos (null quando o site não informa). */
  duration: number | null;
  thumbnail: string | null;
  webpageUrl: string;
  /** Nome do site, como o yt-dlp chama (YouTube, TikTok, Instagram...). */
  site: string;
  /** Resoluções disponíveis (o lado menor do vídeo: 1080 para 1920x1080 e para 1080x1920), da maior para a menor. */
  resolutions: number[];
  isLive: boolean;
  /** O link era de uma playlist: só o primeiro vídeo é baixado. */
  fromPlaylist: boolean;
};

export type QualityOption = { label: string; /** null: a melhor que houver. */ res: number | null };

const NICE: Record<number, string> = {
  4320: '4320p (8K)',
  2160: '2160p (4K)',
  1440: '1440p (2K)',
  1080: '1080p (Full HD)',
  720: '720p (HD)',
};

export function resolutionLabel(res: number): string {
  return NICE[res] ?? `${res}p`;
}

/** As opções do seletor de qualidade: "Melhor disponível" primeiro e depois só as que o vídeo tem. */
export function qualityOptions(resolutions: number[]): QualityOption[] {
  const list = [...new Set(resolutions)].filter((r) => r > 0).sort((a, b) => b - a);
  const best: QualityOption = { label: list.length ? `Melhor disponível (${list[0]}p)` : 'Melhor disponível', res: null };
  return [best, ...list.map((res) => ({ label: resolutionLabel(res), res }))];
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** A entrada que interessa do JSON do yt-dlp (-J): o próprio vídeo ou o primeiro de uma playlist. */
export function pickEntry(json: unknown): { entry: Record<string, unknown>; fromPlaylist: boolean } | null {
  if (!json || typeof json !== 'object') return null;
  const o = json as Record<string, unknown>;
  if (Array.isArray(o.entries)) {
    const first = o.entries.find((e) => e && typeof e === 'object') as Record<string, unknown> | undefined;
    if (!first) return null;
    // Playlist dentro de playlist (canal com abas, por exemplo): desce até um vídeo.
    const inner = pickEntry(first);
    return inner ? { entry: inner.entry, fromPlaylist: true } : null;
  }
  return { entry: o, fromPlaylist: false };
}

/** Lê o JSON do yt-dlp (-J) e devolve o que a tela mostra. */
export function parseInfo(json: unknown): VideoInfo | null {
  const picked = pickEntry(json);
  if (!picked) return null;
  const e = picked.entry;
  const resolutions = new Set<number>();
  const formats = Array.isArray(e.formats) ? (e.formats as Record<string, unknown>[]) : [];
  for (const f of formats) {
    if (!f || typeof f !== 'object') continue;
    // vcodec "none" = só áudio; sem vcodec (null) pode ser vídeo de um link direto.
    if (f.vcodec === 'none') continue;
    const w = num(f.width);
    const h = num(f.height);
    const res = w && h ? Math.min(w, h) : h;
    if (res && res >= 100) resolutions.add(Math.round(res));
  }
  if (!resolutions.size) {
    const w = num(e.width);
    const h = num(e.height);
    const res = w && h ? Math.min(w, h) : h;
    if (res && res >= 100) resolutions.add(Math.round(res));
  }
  const live = e.is_live === true || e.live_status === 'is_live' || e.live_status === 'is_upcoming';
  return {
    id: str(e.id) ?? '',
    title: str(e.title) ?? str(e.fulltitle) ?? 'Vídeo sem título',
    uploader: str(e.uploader) ?? str(e.channel) ?? str(e.creator) ?? null,
    duration: num(e.duration),
    thumbnail: str(e.thumbnail),
    webpageUrl: str(e.webpage_url) ?? str(e.original_url) ?? '',
    site: str(e.extractor_key) ?? str(e.extractor) ?? '',
    resolutions: [...resolutions].sort((a, b) => b - a),
    isLive: live,
    fromPlaylist: picked.fromPlaylist,
  };
}

/**
 * Mais ou menos quantos bytes tem o vídeo inteiro na qualidade `res`, pelo que o site informa (null: não informa). Segue a
 * escolha do yt-dlp em `videoSort`: a maior qualidade até `res`, em H.264 quando tem, e o melhor áudio AAC à parte.
 */
export function wholeBytes(entry: Record<string, unknown>, res: number): number | null {
  const formats = (Array.isArray(entry.formats) ? (entry.formats as Record<string, unknown>[]) : []).filter((f) => f && typeof f === 'object');
  const bytes = (f: Record<string, unknown>) => num(f.filesize) ?? num(f.filesize_approx) ?? Math.round((num(f.tbr) ?? 0) * 125 * (num(entry.duration) ?? 0));
  const side = (f: Record<string, unknown>) => Math.min(num(f.width) ?? Infinity, num(f.height) ?? Infinity);
  const best = (list: Record<string, unknown>[], codec: RegExp, key: string) => {
    const good = list.filter((f) => codec.test(String(f[key])));
    return (good.length ? good : list).sort((a, b) => bytes(b) - bytes(a))[0];
  };
  const videos = formats.filter((f) => f.vcodec !== 'none' && Number.isFinite(side(f)) && bytes(f) > 0);
  if (!videos.length) return null;
  const sides = videos.map(side);
  const fits = sides.filter((s) => s <= res);
  const want = fits.length ? Math.max(...fits) : Math.min(...sides);
  const video = best(videos.filter((f) => side(f) === want), /^(avc|h264)/, 'vcodec');
  const audio = video.acodec === 'none' ? best(formats.filter((f) => f.vcodec === 'none' && f.acodec !== 'none' && bytes(f) > 0), /^mp4a/, 'acodec') : null;
  return bytes(video) + (audio ? bytes(audio) : 0);
}

/**
 * O texto colado vira um link (ou null). Aceita o link sem "https://" (youtu.be/..., www.tiktok.com/...)
 * e o link no meio de um texto (a legenda copiada de um app de celular, por exemplo).
 */
export function normalizeUrl(text: string): string | null {
  const t = text.trim();
  if (!t) return null;
  const found = /https?:\/\/[^\s<>"']+/i.exec(t)?.[0] ?? (/^[\w-]+(\.[\w-]+)+(\/[^\s]*)?$/.test(t) ? `https://${t}` : null);
  if (!found) return null;
  try {
    const u = new URL(found);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (!u.hostname.includes('.') && u.hostname !== 'localhost') return null;
    return u.toString();
  } catch {
    return null;
  }
}

/** Opções comuns a toda chamada: nenhuma configuração do computador interfere e a saída vem em UTF-8 (nomes com acento). */
export function baseArgs(o: { jsRuntime?: string | null }): string[] {
  const args = ['--ignore-config', '--no-colors', '--encoding', 'utf-8', '--no-playlist', '--playlist-items', '1'];
  // Desafios do YouTube: o Deno (se o computador tiver) ou o próprio Diretor rodando como Node.
  if (o.jsRuntime) args.push('--js-runtimes', 'deno', '--js-runtimes', `node:${o.jsRuntime}`);
  return args;
}

export function cookieArgs(browser: CookieBrowser | null | undefined): string[] {
  return browser && (COOKIE_BROWSERS as readonly string[]).includes(browser) ? ['--cookies-from-browser', browser] : [];
}

// ---------- Vídeo que pede login (restrição de idade, Instagram) ----------
// O Diretor não passa por cima da trava de idade: usa a conta que a pessoa já tem conectada no navegador,
// só quando o vídeo pede (os outros continuam sem login nenhum).

/** O site pediu uma conta para liberar o vídeo (idade, login, "não sou um robô"): o login do navegador resolve. */
export function needsLogin(raw: string): boolean {
  return /sign in to confirm your age|age.restricted|inappropriate for some users|login required|log in|requires authentication|confirm you.{0,3}re not a bot|use --cookies/i.test(raw);
}

/** A trava é de idade (o aviso fala de conta maior de idade). */
export function isAgeGate(raw: string): boolean {
  return /sign in to confirm your age|age.restricted|inappropriate for some users/i.test(raw);
}

export const AGE_LOGIN_ERROR =
  'Vídeo com restrição de idade: o YouTube só libera com uma conta maior de idade conectada no navegador. Entre na sua conta do YouTube no Firefox (pode ser uma conta só para baixar) e busque de novo.';

/**
 * Onde cada navegador guarda o perfil (com os cookies) neste sistema, na ordem de tentar: o Firefox primeiro
 * (o yt-dlp lê os cookies dele com o navegador aberto; os do Chrome e do Edge no Windows ficam presos ou
 * criptografados pelo próprio navegador e muitas vezes não dá).
 */
export function browserProfileDirs(platform: NodeJS.Platform, env: Record<string, string | undefined>, home: string): Array<{ browser: CookieBrowser; dir: string }> {
  const sep = platform === 'win32' ? '\\' : '/';
  const j = (...p: string[]) => p.join(sep);
  if (platform === 'win32') {
    const roaming = env.APPDATA ?? j(home, 'AppData', 'Roaming');
    const local = env.LOCALAPPDATA ?? j(home, 'AppData', 'Local');
    return [
      { browser: 'firefox', dir: j(roaming, 'Mozilla', 'Firefox', 'Profiles') },
      { browser: 'chrome', dir: j(local, 'Google', 'Chrome', 'User Data') },
      { browser: 'edge', dir: j(local, 'Microsoft', 'Edge', 'User Data') },
      { browser: 'brave', dir: j(local, 'BraveSoftware', 'Brave-Browser', 'User Data') },
      { browser: 'opera', dir: j(roaming, 'Opera Software', 'Opera Stable') },
      { browser: 'vivaldi', dir: j(local, 'Vivaldi', 'User Data') },
    ];
  }
  if (platform === 'darwin') {
    const sup = j(home, 'Library', 'Application Support');
    return [
      { browser: 'firefox', dir: j(sup, 'Firefox', 'Profiles') },
      { browser: 'chrome', dir: j(sup, 'Google', 'Chrome') },
      { browser: 'edge', dir: j(sup, 'Microsoft Edge') },
      { browser: 'brave', dir: j(sup, 'BraveSoftware', 'Brave-Browser') },
      { browser: 'opera', dir: j(sup, 'com.operasoftware.Opera') },
      { browser: 'vivaldi', dir: j(sup, 'Vivaldi') },
    ];
  }
  const cfg = env.XDG_CONFIG_HOME ?? j(home, '.config');
  return [
    { browser: 'firefox', dir: j(home, '.mozilla', 'firefox') },
    { browser: 'chrome', dir: j(cfg, 'google-chrome') },
    { browser: 'edge', dir: j(cfg, 'microsoft-edge') },
    { browser: 'brave', dir: j(cfg, 'BraveSoftware', 'Brave-Browser') },
    { browser: 'opera', dir: j(cfg, 'opera') },
    { browser: 'vivaldi', dir: j(cfg, 'vivaldi') },
  ];
}

/** Analisar sem baixar: o JSON com título, duração e as qualidades que existem. */
export function analyzeArgs(o: { url: string; jsRuntime?: string | null; cookies?: CookieBrowser | null }): string[] {
  return [...baseArgs(o), ...cookieArgs(o.cookies), '-J', '--', o.url];
}

/**
 * Ler os comentários (os mais relevantes primeiro, sem as respostas), sem baixar nada.
 */
export function commentArgs(o: { url: string; max: number; jsRuntime?: string | null; cookies?: CookieBrowser | null }): string[] {
  return [...baseArgs(o), ...cookieArgs(o.cookies), '--ignore-no-formats-error', '--write-comments', '--extractor-args', `youtube:max_comments=${o.max},${o.max},0,0;comment_sort=top`, '-J', '--', o.url];
}

/** A legenda de um vídeo já lido, com o tempo de cada palavra (json3), num arquivo da pasta `dir`. */
export function subtitleArgs(o: { infoJson: string; lang: string; auto: boolean; dir: string; jsRuntime?: string | null; cookies?: CookieBrowser | null }): string[] {
  return [...baseArgs(o), ...cookieArgs(o.cookies), '--skip-download', o.auto ? '--write-auto-subs' : '--write-subs', '--sub-langs', o.lang, '--sub-format', 'json3', '-P', o.dir, '-o', 'fala', '--load-info-json', o.infoJson];
}

/** Só o som, no menor arquivo que serve para ouvir a fala, na pasta `dir`. */
export function speechAudioArgs(o: { infoJson: string; dir: string; jsRuntime?: string | null; cookies?: CookieBrowser | null }): string[] {
  return [...baseArgs(o), ...cookieArgs(o.cookies), '--socket-timeout', String(SOCKET_TIMEOUT_S), '--abort-on-unavailable-fragments', '-f', 'wa[abr>=48]/wa/ba/w', '-P', o.dir, '-o', 'som.%(ext)s', '--load-info-json', o.infoJson];
}

/** Quanto o yt-dlp espera um site que não manda nada antes de tentar de novo (o padrão dele é 20 s). */
export const SOCKET_TIMEOUT_S = 15;

/** Marcas que o Diretor pede ao yt-dlp para escrever (uma por linha), para acompanhar o download. */
export const MARK = { progress: 'DIRETOR_PROGRESSO', format: 'DIRETOR_FORMATO', processing: 'DIRETOR_PROCESSANDO' } as const;

export type DownloadArgsInput = {
  /** O link (ou null quando vem da análise, em infoJson). */
  url: string;
  /** JSON salvo da análise: baixa sem analisar o link de novo (bem mais rápido no YouTube). */
  infoJson?: string | null;
  mode: DownloadMode;
  /** Lado menor do vídeo (1080 = Full HD). null = a melhor que houver. */
  res: number | null;
  /** Pasta onde o arquivo pronto fica. */
  dest: string;
  /** Pasta dos pedaços enquanto baixa (apagada no fim ou ao cancelar). */
  tempDir: string;
  /** Arquivo onde o yt-dlp grava o caminho do arquivo pronto (em UTF-8, qualquer que seja o idioma do Windows). */
  pathFile: string;
  ffmpeg: string | null;
  jsRuntime?: string | null;
  cookies?: CookieBrowser | null;
  /** Só este pedaço (null: o vídeo inteiro). */
  section?: Section | null;
};

/**
 * Formato para editar: vídeo H.264 com áudio AAC num MP4, que a prévia (Chromium) e o ffmpeg abrem
 * sem conversão e que pesa menos no notebook. Primeiro a resolução escolhida; entre as da mesma
 * resolução, SDR (HDR fica lavado na edição) e H.264. Se o site só tem VP9/AV1 naquela resolução
 * (YouTube em 2K/4K), vem o mais leve deles, num MP4.
 */
export function videoSort(res: number | null): string {
  return [res ? `res:${res}` : 'res', 'hdr:sdr', 'vcodec:h264', 'acodec:aac'].join(',');
}

/** O nome do arquivo pronto. O pedaço vai no nome, para não confundir com o vídeo inteiro baixado antes. */
function outTemplate(mode: DownloadMode, section?: Section | null): string {
  const piece = section ? ` (pedaço ${sectionFileTag(section)})` : '';
  return mode === 'audio' ? `%(title).150B [%(id)s]${piece} (áudio).%(ext)s` : `%(title).150B [%(id)s]${piece}.%(ext)s`;
}

/** Que arquivos o yt-dlp escolhe: o melhor áudio (MP3) ou vídeo e áudio na qualidade pedida, num MP4. */
function formatArgs(mode: DownloadMode, res: number | null): string[] {
  return mode === 'audio' ? ['-f', 'ba/b'] : ['-f', 'bv*+ba/b', '-S', videoSort(res), '--merge-output-format', 'mp4'];
}

export function downloadArgs(o: DownloadArgsInput): string[] {
  const args = [...baseArgs(o), ...cookieArgs(o.cookies)];
  args.push('--newline', '--progress', '--no-mtime', '--windows-filenames');
  // Vários pedaços ao mesmo tempo (DASH/HLS: Instagram, TikTok, Twitter...).
  args.push('--concurrent-fragments', '8');
  // Site que para de mandar o vídeo no meio (acontece mais nas qualidades altas do YouTube): o yt-dlp
  // tenta cada pedaço 11 vezes, esperando 20 s em cada, e por padrão PULA o pedaço e vai para o próximo,
  // que trava igual. A barra fica parada de vários minutos a horas e o vídeo, se terminar, sai com
  // buracos. Sem pular, o download dá erro (em poucos minutos, num servidor de teste que para de
  // responder) e a lista oferece outra qualidade; a tela já avisa antes, depois de 45 s parado.
  // As tentativas continuam as 10 do yt-dlp: num arquivo grande, elas valem para o arquivo inteiro.
  args.push('--socket-timeout', String(SOCKET_TIMEOUT_S), '--abort-on-unavailable-fragments');
  // Sem aria2c: com ele, o yt-dlp só avisa o andamento no fim, e a barra ficaria parada o download inteiro.
  if (o.ffmpeg) args.push('--ffmpeg-location', o.ffmpeg);
  // O áudio tem nome próprio: com o mesmo nome do vídeo, o yt-dlp acharia o MP4 já baixado na pasta,
  // converteria esse arquivo para MP3 e apagaria o vídeo da pessoa.
  args.push('-P', `home:${o.dest}`, '-P', `temp:${o.tempDir}`, '-o', outTemplate(o.mode, o.section));
  args.push(...formatArgs(o.mode, o.res));
  if (o.mode === 'audio') args.push('-x', '--audio-format', 'mp3', '--audio-quality', '192K');
  else args.push('--remux-video', 'webm>webm/mp4');
  // Só um pedaço, pelo próprio yt-dlp (o Diretor só usa isto quando o site não entrega um arquivo só).
  if (o.section) args.push('--download-sections', `*${o.section.start}-${o.section.end}`);
  args.push(
    '--progress-template',
    `download:${MARK.progress} %(progress.status)s %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s %(progress.speed)s %(progress.eta)s %(progress.fragment_index)s %(progress.fragment_count)s`,
    '--progress-template',
    `postprocess:${MARK.processing} %(progress.postprocessor)s`,
    // O tamanho do que vai ser baixado (vídeo + áudio somados), para conferir o espaço no disco antes de começar.
    '--print',
    `before_dl:${MARK.format} %(format_id)s %(filesize,filesize_approx)s`,
    '--print-to-file',
    'after_move:%(filepath)s',
    o.pathFile,
  );
  if (o.infoJson) args.push('--load-info-json', o.infoJson);
  else args.push('--', o.url);
  return args;
}

// ---------- Só um pedaço do vídeo ----------
// O pedaço é baixado pelo ffmpeg do Diretor, que pula direto para o começo do pedaço e para no fim. O
// YouTube manda devagar (cerca de 32 KB/s) um pedido aberto e grande, que é o que o ffmpeg faz; por isso
// os endereços passam por um intermediário local (src/main/rangeProxy.ts) que pede o vídeo em partes de
// até 10 MB, como o yt-dlp faz no download inteiro. Sites que não entregam um arquivo só (HLS, DASH) usam o
// --download-sections do próprio yt-dlp, que já pede em partes pequenas.

/** Um pedaço do vídeo, em segundos contados do início. */
export type Section = { start: number; end: number };

/**
 * O que a pessoa digitou vira segundos (ou null): "1:30:00", "90:00", "5h", "1h30", "1h30m20s", "45min",
 * "30s". Número sem nada é ambíguo (5 horas? 5 minutos?) e não vale (na caixa, a máscara já põe os dois pontos).
 * Minutos ou segundos acima de 59 valem, como num micro-ondas ("0:00:90" é 1 min 30 s): digitando pela máscara,
 * a caixa passa por eles ("0:25:83" a caminho de "2:58:30") e não deve piscar erro.
 */
export function parseClock(text: string): number | null {
  const t = text.trim().toLowerCase().replace(/\s+/g, '');
  if (!t) return null;
  let m = /^(\d+):(\d{1,2}):(\d{1,2})$/.exec(t);
  if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  m = /^(\d+):(\d{1,2})$/.exec(t);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  m = /^(?:(\d+)h)?(?:(\d+)(?:min|m))?(?:(\d+)s)?$/.exec(t);
  if (m && (m[1] || m[2] || m[3])) return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  // "1h30" (sem o "m" no fim).
  m = /^(\d+)h([0-5]?\d)$/.exec(t);
  if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60;
  return null;
}

/** Segundos em "5:00:00" (horas:minutos:segundos). */
export function clockText(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** O pedaço no nome do arquivo (sem ":", que o Windows não aceita): "0h00m00s a 5h00m00s". */
export function sectionFileTag(sec: Section): string {
  const one = (seconds: number) => {
    const s = Math.max(0, Math.round(seconds));
    return `${Math.floor(s / 3600)}h${String(Math.floor(s / 60) % 60).padStart(2, '0')}m${String(s % 60).padStart(2, '0')}s`;
  };
  return `${one(sec.start)} a ${one(sec.end)}`;
}

/** Como a lista mostra o pedaço: "pedaço 0:00:00 a 5:00:00". */
export function sectionLabel(sec: Section): string {
  return `pedaço ${clockText(sec.start)} a ${clockText(sec.end)}`;
}

export const CLOCK_HINT = 'Digite só os números: 13000 vira 1:30:00.';

/** Até quantos números cabem na caixa de horário (99:59:59). */
const CLOCK_DIGITS = 6;

/**
 * A caixa de horário enquanto a pessoa digita: os números entram pela direita, como num cronômetro, e os dois
 * pontos aparecem sozinhos ("1" → "0:00:01", "13000" → "1:30:00", "100000" → "10:00:00"). Dois pontos ou
 * pontos digitados não contam ("1:30" → "0:01:30", o mesmo que já valia). Com letra ("1h30", "45min"), o
 * texto fica como foi escrito (sem os zeros e os dois pontos que a máscara tinha posto) e vira horário ao sair
 * da caixa. Sem número nenhum, fica vazia. null: passou de 6 números (a tecla não entra).
 */
export function maskClock(text: string): string | null {
  if (/[a-z]/i.test(text)) return text.replace(/:/g, '').replace(/^0+(?=\d)/, '');
  const typed = text.replace(/\D/g, '');
  if (!typed) return '';
  // Só zeros ("0", ou apagando até o fim) é o começo do vídeo: 0:00:00, como um cronômetro parado.
  const digits = typed.replace(/^0+/, '');
  if (digits.length > CLOCK_DIGITS) return null;
  const d = digits.padStart(5, '0');
  return `${d.slice(0, -4)}:${d.slice(-4, -2)}:${d.slice(-2)}`;
}

/**
 * Onde fica o cursor em `masked` para continuar com `digitsAfter` números à direita dele (a máscara cresce
 * pela esquerda, então quem conta é o que está à direita do cursor).
 */
export function caretForDigits(masked: string, digitsAfter: number): number {
  let n = 0;
  for (let i = masked.length; i > 0; i--) {
    if (n >= digitsAfter) return i;
    if (/\d/.test(masked[i - 1])) n++;
  }
  return 0;
}

/**
 * O pedaço escolhido na tela. `section` null = o vídeo inteiro (do começo ao fim não é pedaço). O erro já
 * vem em português, para mostrar embaixo das caixas. Sem a duração (link direto), só confere começo e fim.
 */
export function sectionFrom(fromText: string, toText: string, duration: number | null): { section: Section | null } | { error: string } {
  const start = parseClock(fromText);
  const end = parseClock(toText);
  if (start === null) return { error: `O começo não está certo. ${CLOCK_HINT}` };
  if (end === null) return { error: `O fim não está certo. ${CLOCK_HINT}` };
  const len = duration && duration > 0 ? Math.ceil(duration) : null;
  if (len !== null && start >= len) return { error: `O começo passa do fim do vídeo (${clockText(len)}).` };
  if (end <= start) return { error: 'O fim precisa vir depois do começo.' };
  if (len !== null && end > len) return { error: `O vídeo tem ${clockText(len)}: o fim não pode passar disso.` };
  if (start <= 0 && len !== null && end >= len) return { section: null };
  return { section: { start, end } };
}

/** Argumentos para o yt-dlp só ler o vídeo, sem baixar: os endereços dos arquivos e o nome do arquivo pronto (-j). */
export function sectionResolveArgs(o: Omit<DownloadArgsInput, 'tempDir' | 'pathFile' | 'ffmpeg'> & { section: Section }): string[] {
  const args = [...baseArgs(o), ...cookieArgs(o.cookies), '--windows-filenames', '-P', `home:${o.dest}`, '-o', outTemplate(o.mode, o.section)];
  args.push(...formatArgs(o.mode, o.res), '-j');
  if (o.infoJson) args.push('--load-info-json', o.infoJson);
  else args.push('--', o.url);
  return args;
}

export type SectionInput = {
  url: string;
  /** Cabeçalhos que o site pede (o User-Agent do YouTube, por exemplo), com os cookies, se houver. */
  headers: Record<string, string>;
  hasVideo: boolean;
  hasAudio: boolean;
};

const SKIP_HEADERS = new Set(['range', 'cookie', 'accept-encoding', 'host', 'content-length', 'connection']);

/** O campo "cookies" do yt-dlp ("a=1; Domain=.site.com; Path=/; b=2; ...") vira o cabeçalho Cookie ("a=1; b=2"). */
export function cookieHeader(cookies: unknown): string | null {
  if (typeof cookies !== 'string' || !cookies.trim()) return null;
  const attrs = /^(domain|path|secure|expires|version|max-age|httponly|samesite)$/i;
  const pairs = cookies
    .split(';')
    .map((p) => p.trim())
    .filter((p) => p.includes('=') && !attrs.test(p.split('=')[0].trim()));
  return pairs.length ? pairs.join('; ') : null;
}

/**
 * O que o yt-dlp escolheu (o JSON do -j): os arquivos que o ffmpeg vai ler (vídeo e áudio, ou um só) e o nome
 * do arquivo pronto. `inputs` null: algum arquivo não é um endereço simples (HLS, DASH...), e o pedaço sai
 * pelo próprio yt-dlp.
 */
export function sectionPlan(stdout: string): { inputs: SectionInput[] | null; filename: string | null; duration: number | null } | null {
  let json: Record<string, unknown> | null = null;
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim().startsWith('{')) continue;
    try {
      json = JSON.parse(line) as Record<string, unknown>;
    } catch {
      json = null;
    }
  }
  if (!json) return null;
  const filename = str(json.filename) ?? str(json._filename);
  const duration = num(json.duration);
  const formats = (Array.isArray(json.requested_formats) && json.requested_formats.length ? json.requested_formats : [json]) as Record<string, unknown>[];
  const inputs: SectionInput[] = [];
  for (const f of formats) {
    const url = f && typeof f === 'object' ? str(f.url) : null;
    const protocol = str(f?.protocol) ?? (url ? (/^(https?):/i.exec(url)?.[1].toLowerCase() ?? null) : null);
    if (!url || !/^https?:\/\//i.test(url) || (protocol !== 'http' && protocol !== 'https')) return { inputs: null, filename, duration };
    const headers: Record<string, string> = {};
    const raw = (f.http_headers && typeof f.http_headers === 'object' ? f.http_headers : json.http_headers) as Record<string, unknown> | undefined;
    for (const [k, v] of Object.entries(raw ?? {})) if (typeof v === 'string' && !SKIP_HEADERS.has(k.toLowerCase())) headers[k] = v;
    const cookie = cookieHeader(f.cookies ?? json.cookies);
    if (cookie) headers.Cookie = cookie;
    // vcodec/acodec "none" = não tem; sem o campo (link direto), pode ter os dois.
    inputs.push({ url, headers, hasVideo: f.vcodec !== 'none', hasAudio: f.acodec !== 'none' });
  }
  return { inputs, filename, duration };
}

/** O nome do arquivo pronto, com a extensão certa (o ffmpeg do Diretor sempre faz MP4 ou MP3). */
export function sectionOutputName(filename: string, mode: DownloadMode): string {
  return filename.replace(/\.[^.\\/]{1,8}$/, '') + (mode === 'audio' ? '.mp3' : '.mp4');
}

/**
 * O ffmpeg baixa só o pedaço: pula direto para o começo (no quadro-chave mais perto antes dele, então pode
 * começar 1 ou 2 segundos antes) e para no fim, sem recomprimir o vídeo. O MP3 é feito do áudio do pedaço.
 */
export function sectionFfmpegArgs(o: { inputs: Array<Pick<SectionInput, 'url' | 'hasVideo' | 'hasAudio'>>; section: Section; mode: DownloadMode; out: string }): string[] {
  // -xerror: se o site parar no meio, o ffmpeg para com erro (e não entrega o pedaço pela metade como pronto).
  const args = ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-xerror', '-progress', 'pipe:1', '-nostats'];
  const len = Math.max(0.1, o.section.end - o.section.start);
  // -reconnect: o intermediário manda uma parte por pedido, e o ffmpeg pede a continuação no fim de cada uma
  // (sem esperar: a espera só cresce se o pedido falhar, e desiste em poucos segundos).
  for (const inp of o.inputs) args.push('-reconnect', '1', '-reconnect_delay_max', '2', '-ss', o.section.start.toFixed(3), '-t', len.toFixed(3), '-i', inp.url);
  // O áudio vem do arquivo só de áudio (YouTube manda vídeo e áudio separados) ou do único que tiver.
  const onlyAudio = o.inputs.findIndex((i) => i.hasAudio && !i.hasVideo);
  const audioIdx = onlyAudio >= 0 ? onlyAudio : Math.max(0, o.inputs.findIndex((i) => i.hasAudio));
  if (o.mode === 'audio') {
    args.push('-map', `${audioIdx}:a:0`, '-vn', '-c:a', 'libmp3lame', '-b:a', '192k', '-f', 'mp3');
  } else {
    const videoIdx = Math.max(0, o.inputs.findIndex((i) => i.hasVideo));
    args.push('-map', `${videoIdx}:v:0`, '-map', `${audioIdx}:a:0?`, '-c', 'copy', '-f', 'mp4');
  }
  args.push(o.out);
  return args;
}

/** O andamento do ffmpeg (-progress): tempo já feito (s) e bytes gravados. `end` no último bloco. */
export type FfProgress = { time: number; size: number; end: boolean };

/** Uma linha do -progress do ffmpeg ("chave=valor") atualiza o andamento; devolve true quando um bloco termina. */
export function readFfProgress(line: string, cur: FfProgress): boolean {
  const i = line.indexOf('=');
  if (i < 0) return false;
  const key = line.slice(0, i).trim();
  const value = line.slice(i + 1).trim();
  if (key === 'out_time_us' || key === 'out_time_ms') {
    const us = Number(value);
    if (Number.isFinite(us) && us > 0) cur.time = us / 1e6;
  } else if (key === 'total_size') {
    const b = Number(value);
    if (Number.isFinite(b) && b > 0) cur.size = b;
  } else if (key === 'progress') {
    cur.end = value === 'end';
    return true;
  }
  return false;
}

/**
 * O andamento do pedaço na forma que a lista já mostra (bytes, total estimado, velocidade, tempo que falta).
 * A fração vem do tempo do vídeo já baixado; o total em bytes é estimado por ela.
 */
export function sectionProgress(o: { time: number; size: number; length: number; elapsedS: number }): Extract<ProgressEvent, { type: 'progress' }> {
  const fraction = Math.min(1, Math.max(0, o.length > 0 ? o.time / o.length : 0));
  const known = fraction >= 0.002 && o.size > 0;
  return {
    type: 'progress',
    status: 'downloading',
    downloaded: o.size > 0 ? o.size : null,
    total: known ? Math.max(o.size, Math.round(o.size / fraction)) : null,
    speed: o.elapsedS > 0.5 && o.size > 0 ? o.size / o.elapsedS : null,
    eta: known && o.elapsedS > 2 ? (o.elapsedS * (1 - fraction)) / fraction : null,
    fragment: null,
    fragments: null,
  };
}

export type ProgressEvent =
  | { type: 'progress'; status: 'downloading' | 'finished'; downloaded: number | null; total: number | null; speed: number | null; eta: number | null; fragment: number | null; fragments: number | null }
  /** Que arquivos vêm (ex.: "137+140": vídeo e áudio) e quanto pesam juntos (null: o site não diz). */
  | { type: 'format'; formatId: string; parts: number; bytes: number | null }
  | { type: 'processing'; step: string }
  /** Andamento do ffmpeg quando o yt-dlp baixa um pedaço (tempo do pedaço já feito, em segundos). */
  | { type: 'fftime'; time: number; size: number | null }
  | { type: 'error'; message: string };

const n = (v: string | undefined): number | null => {
  if (v === undefined || v === 'NA' || v === 'None') return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};

/** Uma linha da saída do yt-dlp (qualquer das duas saídas) vira um evento, ou null. */
export function parseLine(raw: string): ProgressEvent | null {
  const line = raw.replace(/\r/g, '').trim();
  if (!line) return null;
  if (line.startsWith(`${MARK.progress} `)) {
    const [, status, downloaded, total, estimate, speed, eta, fragment, fragments] = line.split(/\s+/);
    return {
      type: 'progress',
      status: status === 'finished' ? 'finished' : 'downloading',
      downloaded: n(downloaded),
      total: n(total) ?? n(estimate),
      speed: n(speed),
      eta: n(eta),
      fragment: n(fragment),
      fragments: n(fragments),
    };
  }
  if (line.startsWith(`${MARK.format} `)) {
    const [formatId = '', size] = line.slice(MARK.format.length + 1).trim().split(/\s+/);
    const bytes = Number(size);
    return { type: 'format', formatId, parts: Math.max(1, formatId.split('+').length), bytes: Number.isFinite(bytes) && bytes > 0 ? Math.round(bytes) : null };
  }
  if (line.startsWith(`${MARK.processing} `)) return { type: 'processing', step: line.slice(MARK.processing.length + 1).trim() };
  if (line.startsWith('ERROR:')) return { type: 'error', message: line.slice(6).trim() };
  // O ffmpeg baixando um pedaço pelo yt-dlp: "frame=... size=  3309KiB time=00:00:30.00 bitrate=... speed=845x".
  const ff = /\btime=\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(line);
  if (ff && /\bL?size=/.test(line)) {
    const sz = /\bL?size=\s*(\d+(?:\.\d+)?)\s*(k|ki|m|mi|g|gi)?B/i.exec(line);
    const unit = (sz?.[2] ?? '').toLowerCase();
    const mult = unit.startsWith('g') ? 1024 ** 3 : unit.startsWith('m') ? 1024 ** 2 : unit.startsWith('k') ? 1024 : 1;
    return { type: 'fftime', time: Number(ff[1]) * 3600 + Number(ff[2]) * 60 + Number(ff[3]), size: sz ? Math.round(Number(sz[1]) * mult) : null };
  }
  return null;
}

/** O que a tela diz enquanto o yt-dlp trabalha depois de baixar. */
export function processingLabel(step: string): string {
  if (/Merger/i.test(step)) return 'Juntando vídeo e áudio…';
  if (/ExtractAudio/i.test(step)) return 'Convertendo para MP3…';
  if (/Remux|VideoConvertor/i.test(step)) return 'Deixando em MP4…';
  if (/MoveFiles/i.test(step)) return 'Salvando na pasta…';
  if (/Fixup/i.test(step)) return 'Ajustando o arquivo…';
  return 'Processando…';
}

export function humanSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '?';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1).replace('.', ',')} ${units[i]}`;
}

export function humanEta(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return '';
  const s = Math.round(seconds);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${String(s % 60).padStart(2, '0')} s`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}

/** Quanto do download já foi (0 a 1), somando as partes (vídeo e áudio vêm separados). */
export function overallFraction(o: { part: number; parts: number; downloaded: number | null; total: number | null; fragment?: number | null; fragments?: number | null }): number {
  const parts = Math.max(1, o.parts);
  let inPart = 0;
  if (o.total && o.downloaded !== null) inPart = o.downloaded / o.total;
  else if (o.fragments && o.fragment !== null && o.fragment !== undefined) inPart = o.fragment / o.fragments;
  inPart = Math.min(1, Math.max(0, inPart));
  return Math.min(1, (Math.min(o.part, parts - 1) + inPart) / parts);
}

const UPDATE_BUTTON = '"Atualizar o baixador"';
export const UPDATE_HINT = `Os sites mudam com frequência: clique em ${UPDATE_BUTTON} e tente de novo.`;

/** O site parou de mandar o vídeo no meio do download (o yt-dlp desistiu depois de tentar de novo). */
export const STALLED_ERROR = 'O site parou de mandar o vídeo no meio do download (acontece mais nas qualidades altas). Escolha outra qualidade e tente de novo.';

/** O ffmpeg falhou ao juntar vídeo e áudio no fim (o yt-dlp só escreve "Postprocessing: Conversion failed!"). */
export const JOIN_ERROR = 'Não consegui juntar o vídeo e o áudio no fim do download. Clique em “Tentar de novo”.';

/** Folga que o disco precisa ter além do vídeo (o Windows e os outros programas também gravam nele). */
export const SPACE_MARGIN = 256 * 1024 ** 2;

/**
 * Quanto espaço livre o download ainda precisa na pasta de trabalho. Com vídeo e áudio separados (o normal no
 * YouTube), as duas partes e o vídeo juntado ficam no disco ao mesmo tempo até o fim: o dobro do vídeo. Só
 * áudio: o MP3 (192 kbit/s) sai até 1,6 vez maior que o áudio do site (128 kbit/s no YouTube).
 * `have`: o que já está baixado ali (tentando de novo, o download continua de onde parou).
 */
export function spaceNeeded(o: { bytes: number; parts: number; have: number; mode: DownloadMode }): number {
  const after = o.mode === 'audio' ? Math.round(o.bytes * 1.6) : o.parts > 1 ? o.bytes : 0;
  return Math.max(0, o.bytes - o.have) + after + SPACE_MARGIN;
}

/** "disco C:" no Windows (pela raiz da pasta); "disco" nos outros sistemas. */
export function diskLabel(root: string | null | undefined): string {
  const m = /^([a-z]):/i.exec(root ?? '');
  return m ? `disco ${m[1].toUpperCase()}:` : 'disco';
}

/** Antes de começar: o disco não tem espaço para o vídeo (e o arquivo juntado). */
export function noSpaceError(o: { need: number; free: number; disk: string }): string {
  return `Não há espaço no ${o.disk} para esse vídeo: ele precisa de uns ${humanSize(o.need)} livres e só há ${humanSize(o.free)}. Libere espaço e tente de novo (ou baixe numa qualidade menor, ou só um pedaço).`;
}

/**
 * O disco encheu no meio do download ou no fim (juntando vídeo e áudio, ou fazendo o MP3).
 * `missing`: quanto ainda falta liberar.
 */
export function diskFullError(o: { disk: string; finishing: boolean; mode: DownloadMode; missing: number | null }): string {
  const when = !o.finishing ? 'no meio do download' : o.mode === 'audio' ? 'no fim, ao fazer o MP3' : 'no fim, ao juntar o vídeo e o áudio';
  return `O ${o.disk} ficou cheio ${when}. Libere ${o.missing ? `uns ${humanSize(o.missing)}` : 'espaço'} e clique em “Tentar de novo”.`;
}

/**
 * Erro do yt-dlp em português, com o que fazer. `raw` é a saída de erro inteira (ou a última linha ERROR).
 */
export function friendlyError(raw: string): string {
  const errLines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('ERROR:'));
  const last = (errLines.at(-1) ?? raw.trim().split(/\r?\n/).filter(Boolean).at(-1) ?? '').replace(/^ERROR:\s*/, '');
  const low = (errLines.join('\n') || raw).toLowerCase();
  if (/unsupported url|is not a valid url|no suitable extractor/.test(low)) return 'Esse link não é de um vídeo que o baixador conheça. Confira o link (abra no navegador para ver se o vídeo aparece).';
  if (/confirm you.{0,3}re not a bot|not a bot/.test(low))
    return 'O YouTube pediu para confirmar que você não é um robô. Espere alguns minutos e tente de novo, ou escolha seu navegador em "Usar o login do navegador".';
  if (/could not (copy|find|decrypt).{0,30}cookie|cookie database|failed to decrypt/.test(low))
    return 'Não consegui ler o login do navegador escolhido. Feche o navegador por completo e tente de novo, ou escolha outro (o Firefox costuma funcionar melhor).';
  if (/private video|this video is private|is private/.test(low)) return 'Esse vídeo é privado: só o dono (ou quem ele liberou) consegue ver.';
  if (/sign in to confirm your age|age.restricted|inappropriate for some users/.test(low))
    return 'Vídeo com restrição de idade. Escolha seu navegador em "Usar o login do navegador" (com a conta conectada nele) e tente de novo.';
  if (/login required|log in|requires authentication|rate.limit reached|cookies/.test(low))
    return 'O site pediu login para liberar esse vídeo (comum no Instagram e no TikTok). Escolha seu navegador em "Usar o login do navegador", com a conta conectada nele, e tente de novo.';
  if (/members.only|join this channel/.test(low)) return 'Vídeo só para membros do canal.';
  if (/is_live|live event will begin|premieres in|this live event/.test(low)) return 'É uma transmissão ao vivo que ainda não terminou. Tente quando ela acabar.';
  if (/not available in your country|geo.?restrict|blocked it in your country/.test(low)) return 'Esse vídeo está bloqueado no seu país.';
  // No meio do download (o link já tinha sido lido): o site parou de mandar ou recusou o vídeo nessa
  // qualidade. Antes de "indisponível": "fragment 6 not found" é um pedaço que não veio, não o vídeo.
  const midDownload = /\[download\]|unable to download video data|fragment \d+ not found/.test(low) && !/no space left|errno 28|disk full|permission denied|errno 13|access is denied/.test(low);
  if (midDownload && /http error 403|forbidden/.test(low))
    return `O site recusou o vídeo nessa qualidade (erro 403). Escolha outra qualidade e tente de novo; se não resolver, clique em ${UPDATE_BUTTON}.`;
  if (midDownload && /timed out|giving up after|unable to continue|did not get any data blocks|connection (reset|aborted)|incomplete read|http error 5\d\d/.test(low)) return STALLED_ERROR;
  if (/video unavailable|has been removed|no longer available|does not exist|http error 404|not found/.test(low))
    return 'Vídeo indisponível: foi removido, o link está errado ou ele não existe mais.';
  if (/requested format is not available/.test(low)) return 'A qualidade escolhida não está disponível para esse vídeo. Escolha "Melhor disponível" e tente de novo.';
  if (/ffmpeg|ffprobe/.test(low) && /not (found|installed)|could not|unable/.test(low))
    return 'Não encontrei o ffmpeg que vem com o Diretor (às vezes o antivírus apaga). Instale o Diretor de novo.';
  if (/no space left|errno 28|disk full/.test(low)) return 'O disco está cheio. Libere espaço ou escolha outra pasta.';
  if (/permission denied|errno 13|access is denied/.test(low)) return 'Sem permissão para gravar na pasta escolhida. Escolha outra pasta.';
  if (/postprocessing:.*conversion failed/.test(low)) return JOIN_ERROR;
  if (/getaddrinfo|name or service not known|nodename nor servname|temporary failure in name resolution|timed out|connection (reset|refused|aborted)|network is unreachable|unable to download webpage|ssl/.test(low))
    return 'Sem conexão com o site. Confira a internet e tente de novo.';
  if (/http error 403|forbidden/.test(low)) return `O site recusou o download (erro 403). ${UPDATE_HINT}`;
  if (/http error 429|too many requests/.test(low)) return 'O site pediu para esperar (muitos pedidos seguidos). Espere alguns minutos e tente de novo.';
  if (/unable to extract|signature|nsig|n challenge|js challenge|player|no video formats found|unable to download (json|api)/.test(low))
    return `O baixador não conseguiu ler esse vídeo. ${UPDATE_HINT}`;
  const tail = last.length > 220 ? `${last.slice(0, 220)}…` : last;
  return tail ? `Não consegui baixar: ${tail}` : 'Não consegui baixar o vídeo.';
}

/** Se o erro pode sumir atualizando o baixador (o botão aparece junto da mensagem). */
export function suggestsUpdate(message: string): boolean {
  return message.includes(UPDATE_BUTTON);
}

/** Uma escolha para baixar (ou baixar de novo): vídeo numa qualidade, ou só o áudio. */
export type DownloadChoice = { mode: DownloadMode; /** Lado menor do vídeo; null = a melhor que houver. */ res: number | null };

/** O que a lista mostra ao lado de "Vídeo MP4". */
export function choiceLabel(c: DownloadChoice): string {
  return c.mode === 'audio' ? 'MP3' : c.res ? `${c.res}p` : 'melhor qualidade';
}

export const choiceKey = (c: DownloadChoice): string => (c.mode === 'audio' ? 'audio' : `video:${c.res ?? 'melhor'}`);

export const sameChoice = (a: DownloadChoice, b: DownloadChoice): boolean => choiceKey(a) === choiceKey(b);

/**
 * As opções para baixar de novo um item da lista (depois de um erro, de cancelar ou de travar): as
 * qualidades que o vídeo tem e o MP3. A escolha atual sempre está entre elas.
 */
export function retryOptions(resolutions: number[], current: DownloadChoice): Array<DownloadChoice & { key: string; label: string }> {
  const video = qualityOptions(resolutions).map((o) => ({ mode: 'video' as const, res: o.res, label: `Vídeo · ${o.label}` }));
  if (current.mode === 'video' && current.res && !video.some((o) => o.res === current.res)) video.push({ mode: 'video', res: current.res, label: `Vídeo · ${resolutionLabel(current.res)}` });
  return [...video, { mode: 'audio' as const, res: null, label: 'Só áudio (MP3)' }].map((o) => ({ ...o, key: choiceKey(o) }));
}

/** Sem andamento por este tempo, o download aparece como parado (o yt-dlp já tentou de novo algumas vezes). */
export const STALL_AFTER_S = 45;
/** Antes do primeiro byte (o yt-dlp ainda lê o link, o que no YouTube pode demorar), espera mais. */
export const STALL_BEFORE_DATA_S = 90;

/** Há quantos segundos o download está parado, ou 0 se ele está andando (ou ainda é cedo para dizer). */
export function stalledSeconds(o: { downloading: boolean; movedAt: number; hasData: boolean }, now: number): number {
  if (!o.downloading) return 0;
  const s = Math.floor((now - o.movedAt) / 1000);
  return s >= (o.hasData ? STALL_AFTER_S : STALL_BEFORE_DATA_S) ? s : 0;
}

/** Nome do executável oficial do yt-dlp para este sistema (o que o Diretor baixa do GitHub). */
export function ytDlpAsset(platform: NodeJS.Platform, arch: string): string | null {
  if (platform === 'win32') return arch === 'arm64' ? 'yt-dlp_arm64.exe' : arch === 'ia32' ? 'yt-dlp_x86.exe' : 'yt-dlp.exe';
  if (platform === 'darwin') return 'yt-dlp_macos';
  if (platform === 'linux') return arch === 'arm64' ? 'yt-dlp_linux_aarch64' : arch === 'x64' ? 'yt-dlp_linux' : null;
  return null;
}

/** O SHA-256 do arquivo na lista SHA2-256SUMS publicada junto com cada versão do yt-dlp. */
export function sha256For(sums: string, asset: string): string | null {
  for (const line of sums.split(/\r?\n/)) {
    const m = /^([a-f0-9]{64})\s+\*?(.+)$/i.exec(line.trim());
    if (m && m[2].trim() === asset) return m[1].toLowerCase();
  }
  return null;
}

/** "2026.12.06" (ou "2026.12.06.123456" nas versões noturnas), ou null se a saída não for uma versão. */
export function parseVersion(out: string): string | null {
  return /\b(\d{4}\.\d{2}\.\d{2}(?:\.\d+)?)\b/.exec(out)?.[1] ?? null;
}
