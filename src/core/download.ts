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

/** Analisar sem baixar: o JSON com título, duração e as qualidades que existem. */
export function analyzeArgs(o: { url: string; jsRuntime?: string | null; cookies?: CookieBrowser | null }): string[] {
  return [...baseArgs(o), ...cookieArgs(o.cookies), '-J', '--', o.url];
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
  args.push('-P', `home:${o.dest}`, '-P', `temp:${o.tempDir}`, '-o', o.mode === 'audio' ? '%(title).150B [%(id)s] (áudio).%(ext)s' : '%(title).150B [%(id)s].%(ext)s');
  if (o.mode === 'audio') {
    args.push('-f', 'ba/b', '-x', '--audio-format', 'mp3', '--audio-quality', '192K');
  } else {
    args.push('-f', 'bv*+ba/b', '-S', videoSort(o.res), '--merge-output-format', 'mp4', '--remux-video', 'webm>webm/mp4');
  }
  args.push(
    '--progress-template',
    `download:${MARK.progress} %(progress.status)s %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s %(progress.speed)s %(progress.eta)s %(progress.fragment_index)s %(progress.fragment_count)s`,
    '--progress-template',
    `postprocess:${MARK.processing} %(progress.postprocessor)s`,
    '--print',
    `before_dl:${MARK.format} %(format_id)s`,
    '--print-to-file',
    'after_move:%(filepath)s',
    o.pathFile,
  );
  if (o.infoJson) args.push('--load-info-json', o.infoJson);
  else args.push('--', o.url);
  return args;
}

export type ProgressEvent =
  | { type: 'progress'; status: 'downloading' | 'finished'; downloaded: number | null; total: number | null; speed: number | null; eta: number | null; fragment: number | null; fragments: number | null }
  | { type: 'format'; formatId: string; parts: number }
  | { type: 'processing'; step: string }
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
    const formatId = line.slice(MARK.format.length + 1).trim();
    return { type: 'format', formatId, parts: Math.max(1, formatId.split('+').length) };
  }
  if (line.startsWith(`${MARK.processing} `)) return { type: 'processing', step: line.slice(MARK.processing.length + 1).trim() };
  if (line.startsWith('ERROR:')) return { type: 'error', message: line.slice(6).trim() };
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
