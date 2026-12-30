import { describe, expect, it } from 'vitest';
import {
  AGE_LOGIN_ERROR,
  analyzeArgs,
  browserProfileDirs,
  caretForDigits,
  choiceKey,
  choiceLabel,
  clockText,
  cookieHeader,
  diskFullError,
  diskLabel,
  downloadArgs,
  friendlyError,
  humanEta,
  humanSize,
  isAgeGate,
  JOIN_ERROR,
  maskClock,
  needsLogin,
  noSpaceError,
  normalizeUrl,
  overallFraction,
  parseInfo,
  wholeBytes,
  parseLine,
  parseClock,
  parseVersion,
  processingLabel,
  readFfProgress,
  sectionFfmpegArgs,
  sectionFileTag,
  sectionFrom,
  sectionLabel,
  sectionOutputName,
  sectionPlan,
  sectionProgress,
  sectionResolveArgs,
  qualityOptions,
  retryOptions,
  sameChoice,
  sha256For,
  SPACE_MARGIN,
  spaceNeeded,
  STALL_AFTER_S,
  STALL_BEFORE_DATA_S,
  STALLED_ERROR,
  stalledSeconds,
  suggestsUpdate,
  videoSort,
  ytDlpAsset,
} from '../src/core/download';

describe('link colado', () => {
  it('aceita o link com e sem https://, e o link no meio de um texto', () => {
    expect(normalizeUrl('https://www.youtube.com/watch?v=abc')).toBe('https://www.youtube.com/watch?v=abc');
    expect(normalizeUrl('  youtu.be/abc123 ')).toBe('https://youtu.be/abc123');
    expect(normalizeUrl('Olha esse vídeo! https://vm.tiktok.com/ZMabc/ muito bom')).toBe('https://vm.tiktok.com/ZMabc/');
    expect(normalizeUrl('http://127.0.0.1:8765/v%C3%ADdeo.mp4')).toBe('http://127.0.0.1:8765/v%C3%ADdeo.mp4');
  });

  it('recusa o que não é link', () => {
    expect(normalizeUrl('')).toBeNull();
    expect(normalizeUrl('um texto qualquer')).toBeNull();
    expect(normalizeUrl('file:///C:/x.mp4')).toBeNull();
    expect(normalizeUrl('javascript:alert(1)')).toBeNull();
  });
});

describe('análise (JSON do yt-dlp)', () => {
  const yt = {
    id: 'abc',
    title: 'Meu vídeo',
    uploader: 'Canal',
    duration: 215,
    thumbnail: 'https://i.ytimg.com/vi/abc/hq.jpg',
    webpage_url: 'https://www.youtube.com/watch?v=abc',
    extractor_key: 'Youtube',
    formats: [
      { format_id: '140', vcodec: 'none', acodec: 'mp4a.40.2' },
      { format_id: '137', vcodec: 'avc1.640028', width: 1920, height: 1080 },
      { format_id: '136', vcodec: 'avc1.4d401f', width: 1280, height: 720 },
      { format_id: '313', vcodec: 'vp9', width: 3840, height: 2160 },
      { format_id: 'sb0', vcodec: 'none', width: 160, height: 90 },
    ],
  };

  it('lista as resoluções que existem, da maior para a menor', () => {
    const info = parseInfo(yt)!;
    expect(info).toMatchObject({ id: 'abc', title: 'Meu vídeo', uploader: 'Canal', duration: 215, site: 'Youtube', fromPlaylist: false, isLive: false });
    expect(info.resolutions).toEqual([2160, 1080, 720]);
    expect(qualityOptions(info.resolutions).map((o) => o.label)).toEqual(['Melhor disponível (2160p)', '2160p (4K)', '1080p (Full HD)', '720p (HD)']);
    expect(qualityOptions(info.resolutions)[0].res).toBeNull();
  });

  it('vídeo em pé (TikTok, Reels): a resolução é o lado menor', () => {
    const info = parseInfo({ id: 't', title: 'Dança', extractor_key: 'TikTok', formats: [{ vcodec: 'h264', width: 1080, height: 1920 }, { vcodec: 'h265', width: 720, height: 1280 }] })!;
    expect(info.resolutions).toEqual([1080, 720]);
  });

  it('playlist: fica com o primeiro vídeo e avisa', () => {
    const info = parseInfo({ _type: 'playlist', title: 'Lista', entries: [null, { ...yt, title: 'Primeiro' }] })!;
    expect(info.title).toBe('Primeiro');
    expect(info.fromPlaylist).toBe(true);
  });

  it('link direto sem lista de formatos: só "melhor disponível"', () => {
    const info = parseInfo({ id: 'teste', title: 'teste', direct: true, formats: [{ format_id: 'mp4', url: 'http://x/teste.mp4', vcodec: null }] })!;
    expect(info.resolutions).toEqual([]);
    expect(qualityOptions(info.resolutions)).toEqual([{ label: 'Melhor disponível', res: null }]);
  });

  it('ao vivo é marcado; JSON inválido não quebra', () => {
    expect(parseInfo({ ...yt, live_status: 'is_live' })!.isLive).toBe(true);
    expect(parseInfo(null)).toBeNull();
    expect(parseInfo({ _type: 'playlist', entries: [] })).toBeNull();
  });
});

describe('argumentos do yt-dlp', () => {
  const base = { url: 'https://www.youtube.com/watch?v=abc', dest: 'C:\\Users\\Ana\\Downloads', tempDir: 'C:\\dados\\baixando\\x\\partes', pathFile: 'C:\\dados\\baixando\\x\\arquivo.txt', ffmpeg: 'C:\\app\\ffmpeg.exe', jsRuntime: 'C:\\app\\Diretor.exe' };

  it('nenhuma configuração do computador interfere, saída em UTF-8, um vídeo só', () => {
    const a = analyzeArgs({ url: base.url, jsRuntime: base.jsRuntime });
    expect(a.slice(0, 5)).toEqual(['--ignore-config', '--no-colors', '--encoding', 'utf-8', '--no-playlist']);
    expect(a).toContain('-J');
    // O link vai depois de "--": um link que começa com "-" não vira opção.
    expect(a.slice(-2)).toEqual(['--', base.url]);
    // Deno (se houver) e o próprio Diretor como Node para os desafios do YouTube.
    expect(a.join(' ')).toContain('--js-runtimes deno --js-runtimes node:C:\\app\\Diretor.exe');
  });

  it('vídeo: MP4 com H.264 e AAC na resolução escolhida, SDR, pedaços em paralelo e o caminho final num arquivo', () => {
    const a = downloadArgs({ ...base, mode: 'video', res: 1080 });
    const at = (flag: string) => a[a.indexOf(flag) + 1];
    expect(at('-f')).toBe('bv*+ba/b');
    expect(at('-S')).toBe('res:1080,hdr:sdr,vcodec:h264,acodec:aac');
    expect(at('--merge-output-format')).toBe('mp4');
    expect(at('--remux-video')).toBe('webm>webm/mp4');
    expect(at('--concurrent-fragments')).toBe('8');
    expect(at('--ffmpeg-location')).toBe(base.ffmpeg);
    expect(a).toContain(`home:${base.dest}`);
    expect(a).toContain(`temp:${base.tempDir}`);
    expect(a.slice(a.indexOf('--print-to-file') + 1, a.indexOf('--print-to-file') + 3)).toEqual(['after_move:%(filepath)s', base.pathFile]);
    expect(a).not.toContain('--downloader');
    expect(a.slice(-2)).toEqual(['--', base.url]);
    expect(videoSort(null)).toBe('res,hdr:sdr,vcodec:h264,acodec:aac');
  });

  it('só áudio: MP3, com nome diferente do vídeo (o vídeo já baixado na pasta nunca é convertido nem apagado)', () => {
    const a = downloadArgs({ ...base, mode: 'audio', res: 720 });
    expect(a.join(' ')).toContain('-f ba/b -x --audio-format mp3 --audio-quality 192K');
    expect(a).not.toContain('-S');
    const name = (args: string[]) => args[args.indexOf('-o') + 1];
    expect(name(a)).toBe('%(title).150B [%(id)s] (áudio).%(ext)s');
    expect(name(downloadArgs({ ...base, mode: 'video', res: null }))).toBe('%(title).150B [%(id)s].%(ext)s');
  });

  it('com a análise salva, baixa sem ler o link de novo', () => {
    const a = downloadArgs({ ...base, mode: 'video', res: null, infoJson: 'C:\\dados\\analise.json' });
    expect(a.slice(-2)).toEqual(['--load-info-json', 'C:\\dados\\analise.json']);
    expect(a).not.toContain(base.url);
  });

  it('site que para de mandar o vídeo: não pula o pedaço que não vem (o download ficaria parado por horas e o vídeo sairia com buracos)', () => {
    for (const mode of ['video', 'audio'] as const) {
      const a = downloadArgs({ ...base, mode, res: 2160 });
      const at = (flag: string) => a[a.indexOf(flag) + 1];
      expect(at('--socket-timeout')).toBe('15');
      expect(a).toContain('--abort-on-unavailable-fragments');
      // As tentativas continuam as do yt-dlp (10): num arquivo grande, elas valem para o arquivo inteiro.
      expect(a).not.toContain('--retries');
      expect(a).not.toContain('--skip-unavailable-fragments');
      // As opções vêm antes do link: depois de "--", seriam lidas como links.
      expect(a.indexOf('--abort-on-unavailable-fragments')).toBeLessThan(a.indexOf('--'));
    }
  });

  it('login do navegador só se escolhido; sem aria2c (com ele, o andamento só chega no fim)', () => {
    const a = downloadArgs({ ...base, url: 'https://www.instagram.com/reel/x/', mode: 'video', res: null, cookies: 'firefox' });
    expect(a.join(' ')).toContain('--cookies-from-browser firefox');
    expect(a).not.toContain('--downloader');
    // Valor que não é um navegador conhecido não vira opção.
    expect(downloadArgs({ ...base, mode: 'video', res: null, cookies: 'x' as never })).not.toContain('--cookies-from-browser');
  });
});

describe('andamento', () => {
  it('lê as marcas do Diretor nas duas saídas', () => {
    expect(parseLine('DIRETOR_PROGRESSO downloading 1024 2188296 NA 477324.66 4 NA NA')).toEqual({
      type: 'progress',
      status: 'downloading',
      downloaded: 1024,
      total: 2188296,
      speed: 477324.66,
      eta: 4,
      fragment: null,
      fragments: null,
    });
    // Sem o total, vale a estimativa.
    expect(parseLine('DIRETOR_PROGRESSO downloading 500 NA 1000 NA NA 3 10')).toMatchObject({ total: 1000, fragment: 3, fragments: 10 });
    // Com o tamanho de vídeo + áudio somados (o yt-dlp diz antes de baixar); "NA" quando o site não diz.
    expect(parseLine('DIRETOR_FORMATO 137+140 21474836480')).toEqual({ type: 'format', formatId: '137+140', parts: 2, bytes: 21474836480 });
    expect(parseLine('DIRETOR_FORMATO 18 NA')).toEqual({ type: 'format', formatId: '18', parts: 1, bytes: null });
    expect(parseLine('DIRETOR_FORMATO 137+140')).toEqual({ type: 'format', formatId: '137+140', parts: 2, bytes: null });
    expect(parseLine('DIRETOR_PROCESSANDO Merger\r')).toEqual({ type: 'processing', step: 'Merger' });
    expect(parseLine('ERROR: [youtube] abc: Video unavailable')).toEqual({ type: 'error', message: '[youtube] abc: Video unavailable' });
    expect(parseLine('[download] Destination: x.mp4')).toBeNull();
    expect(parseLine('')).toBeNull();
  });

  it('soma vídeo e áudio numa barra só', () => {
    expect(overallFraction({ part: 0, parts: 2, downloaded: 50, total: 100 })).toBe(0.25);
    expect(overallFraction({ part: 1, parts: 2, downloaded: 50, total: 100 })).toBe(0.75);
    expect(overallFraction({ part: 0, parts: 1, downloaded: null, total: null, fragment: 3, fragments: 12 })).toBe(0.25);
    expect(overallFraction({ part: 5, parts: 1, downloaded: 200, total: 100 })).toBe(1);
  });

  it('textos de tamanho, tempo e etapa', () => {
    expect(humanSize(1536)).toBe('1,5 KB');
    expect(humanSize(5 * 1024 * 1024)).toBe('5,0 MB');
    expect(humanSize(null)).toBe('?');
    expect(humanEta(42)).toBe('42 s');
    expect(humanEta(125)).toBe('2 min 05 s');
    expect(humanEta(null)).toBe('');
    expect(processingLabel('Merger')).toBe('Juntando vídeo e áudio…');
    expect(processingLabel('ExtractAudio')).toBe('Convertendo para MP3…');
    expect(processingLabel('MoveFiles')).toBe('Salvando na pasta…');
  });
});

describe('erros em português', () => {
  it('cada erro comum diz o que fazer', () => {
    expect(friendlyError('ERROR: Unsupported URL: https://exemplo.com')).toMatch(/não é de um vídeo/);
    expect(friendlyError('ERROR: [youtube] abc: Private video. Sign in if you\'ve been granted access')).toMatch(/privado/);
    expect(friendlyError("ERROR: [youtube] abc: Sign in to confirm you’re not a bot.")).toMatch(/robô/);
    expect(friendlyError('ERROR: [youtube] abc: Sign in to confirm your age. This video may be inappropriate for some users.')).toMatch(/idade/);
    expect(friendlyError('ERROR: [Instagram] x: Requested content is not available, rate-limit reached or login required.')).toMatch(/login/);
    expect(friendlyError('ERROR: [youtube] abc: Video unavailable')).toMatch(/indisponível/);
    expect(friendlyError('ERROR: unable to download video data: HTTP Error 403: Forbidden')).toMatch(/403/);
    expect(friendlyError('ERROR: Could not copy Chrome cookie database. See https://github.com/yt-dlp/yt-dlp/issues/7271')).toMatch(/Feche o navegador/);
    expect(friendlyError("ERROR: [Errno 28] No space left on device")).toMatch(/disco está cheio/);
    expect(friendlyError('ERROR: Unable to download webpage: <urlopen error [Errno 11001] getaddrinfo failed>')).toMatch(/internet/);
  });

  it('download que travou no meio: manda trocar a qualidade (não culpa a internet nem diz que o vídeo sumiu)', () => {
    // O yt-dlp escreve "ERROR: " e, depois de um \r, a mensagem (saída real da versão 2026.12.06).
    expect(friendlyError('[download] Got error: timed out. Retrying (4/4)...\nERROR: \r[download] Got error: timed out. Giving up after 4 retries')).toBe(STALLED_ERROR);
    expect(friendlyError('ERROR: fragment 6 not found, unable to continue')).toBe(STALLED_ERROR);
    expect(friendlyError('ERROR: \r[download] Got error: HTTP Error 503: Service Unavailable. Giving up after 10 retries')).toBe(STALLED_ERROR);
    expect(STALLED_ERROR).toMatch(/outra qualidade/);
    // Recusado no meio do download (YouTube, nas qualidades altas): outra qualidade, e o botão de atualizar.
    const refused = friendlyError('ERROR: \r[download] Got error: HTTP Error 403: Forbidden. Giving up after 4 retries\nERROR: write to closed file');
    expect(refused).toMatch(/403/);
    expect(refused).toMatch(/outra qualidade/);
    expect(suggestsUpdate(refused)).toBe(true);
    expect(friendlyError('ERROR: unable to download video data: HTTP Error 403: Forbidden')).toMatch(/outra qualidade/);
    // Ao ler o link (antes de baixar), continua sendo a internet ou o site.
    expect(friendlyError('ERROR: [youtube] abc: Unable to download webpage: The read operation timed out')).toMatch(/internet/);
    expect(friendlyError('ERROR: [generic] x: Unable to download webpage: HTTP Error 403: Forbidden')).not.toMatch(/qualidade/);
    // Disco cheio no meio do download continua sendo disco cheio.
    expect(friendlyError('ERROR: \r[download] Got error: [Errno 28] No space left on device')).toMatch(/disco está cheio/);
  });

  it('erro de leitura do site sugere atualizar o baixador; o resto mostra a mensagem original', () => {
    const e = friendlyError('WARNING: algo\nERROR: [youtube] abc: Unable to extract player response; please report this issue');
    expect(suggestsUpdate(e)).toBe(true);
    expect(suggestsUpdate(friendlyError('ERROR: [youtube] abc: Video unavailable'))).toBe(false);
    expect(friendlyError('ERROR: algo totalmente novo')).toBe('Não consegui baixar: algo totalmente novo');
    // O ffmpeg falhou ao juntar vídeo e áudio: o yt-dlp só diz isto (em inglês e sem o motivo).
    expect(friendlyError('DIRETOR_PROCESSANDO Merger\nERROR: Postprocessing: Conversion failed!')).toBe(JOIN_ERROR);
    expect(friendlyError('')).toBe('Não consegui baixar o vídeo.');
  });
});

describe('espaço no disco (vídeos longos)', () => {
  const GB = 1024 ** 3;

  it('vídeo e áudio separados precisam do dobro (as partes e o vídeo juntado ficam no disco até o fim)', () => {
    expect(spaceNeeded({ bytes: 20 * GB, parts: 2, have: 0, mode: 'video' })).toBe(40 * GB + SPACE_MARGIN);
    // Um arquivo só (sem juntar): só o tamanho dele.
    expect(spaceNeeded({ bytes: 20 * GB, parts: 1, have: 0, mode: 'video' })).toBe(20 * GB + SPACE_MARGIN);
    // Tentando de novo: o que já está baixado não conta de novo; com tudo baixado, falta só o vídeo juntado.
    expect(spaceNeeded({ bytes: 20 * GB, parts: 2, have: 15 * GB, mode: 'video' })).toBe(25 * GB + SPACE_MARGIN);
    expect(spaceNeeded({ bytes: 20 * GB, parts: 2, have: 20 * GB, mode: 'video' })).toBe(20 * GB + SPACE_MARGIN);
    // Só áudio: o MP3 sai maior que o áudio do site.
    expect(spaceNeeded({ bytes: 1 * GB, parts: 1, have: 0, mode: 'audio' })).toBe(Math.round(2.6 * GB) + SPACE_MARGIN);
  });

  it('mensagens dizem o disco e quanto falta, em português', () => {
    expect(diskLabel('C:\\')).toBe('disco C:');
    expect(diskLabel('d:\\')).toBe('disco D:');
    expect(diskLabel('/')).toBe('disco');
    expect(noSpaceError({ need: 41 * GB, free: 25 * GB, disk: 'disco C:' })).toBe(
      'Não há espaço no disco C: para esse vídeo: ele precisa de uns 41,0 GB livres e só há 25,0 GB. Libere espaço e tente de novo (ou baixe numa qualidade menor, ou só um pedaço).',
    );
    expect(diskFullError({ disk: 'disco C:', finishing: true, mode: 'video', missing: 12 * GB })).toBe('O disco C: ficou cheio no fim, ao juntar o vídeo e o áudio. Libere uns 12,0 GB e clique em “Tentar de novo”.');
    expect(diskFullError({ disk: 'disco C:', finishing: true, mode: 'audio', missing: null })).toBe('O disco C: ficou cheio no fim, ao fazer o MP3. Libere espaço e clique em “Tentar de novo”.');
    expect(diskFullError({ disk: 'disco', finishing: false, mode: 'video', missing: null })).toBe('O disco ficou cheio no meio do download. Libere espaço e clique em “Tentar de novo”.');
  });

  it('o yt-dlp diz o tamanho junto com os arquivos escolhidos, antes de baixar', () => {
    const a = downloadArgs({ url: 'https://www.youtube.com/watch?v=abc', dest: 'C:\\v', tempDir: 'C:\\t', pathFile: 'C:\\t\\a.txt', ffmpeg: null, mode: 'video', res: 1080 });
    expect(a[a.indexOf('--print') + 1]).toBe('before_dl:DIRETOR_FORMATO %(format_id)s %(filesize,filesize_approx)s');
  });
});

describe('instalação do baixador', () => {
  it('o arquivo oficial certo para cada sistema', () => {
    expect(ytDlpAsset('win32', 'x64')).toBe('yt-dlp.exe');
    expect(ytDlpAsset('win32', 'arm64')).toBe('yt-dlp_arm64.exe');
    expect(ytDlpAsset('linux', 'x64')).toBe('yt-dlp_linux');
    expect(ytDlpAsset('darwin', 'arm64')).toBe('yt-dlp_macos');
    expect(ytDlpAsset('freebsd', 'x64')).toBeNull();
  });

  it('acha o SHA-256 na lista publicada (e só do arquivo exato)', () => {
    const sums = [
      `${'a'.repeat(64)}  yt-dlp`,
      `${'b'.repeat(64)}  yt-dlp.exe`,
      `${'c'.repeat(64)}  yt-dlp.exe.zip`,
      `${'D'.repeat(64)} *yt-dlp_linux`,
    ].join('\n');
    expect(sha256For(sums, 'yt-dlp.exe')).toBe('b'.repeat(64));
    expect(sha256For(sums, 'yt-dlp_linux')).toBe('d'.repeat(64));
    expect(sha256For(sums, 'yt-dlp_macos')).toBeNull();
  });

  it('lê a versão', () => {
    expect(parseVersion('2026.12.06\n')).toBe('2026.12.06');
    expect(parseVersion('2026.12.06.233012')).toBe('2026.12.06.233012');
    expect(parseVersion('erro')).toBeNull();
  });
});

describe('baixar de novo em outra qualidade', () => {
  it('as opções são as qualidades do vídeo e o MP3, e a escolha atual está entre elas', () => {
    const o = retryOptions([2160, 1080, 720], { mode: 'video', res: 2160 });
    expect(o.map((x) => x.label)).toEqual(['Vídeo · Melhor disponível (2160p)', 'Vídeo · 2160p (4K)', 'Vídeo · 1080p (Full HD)', 'Vídeo · 720p (HD)', 'Só áudio (MP3)']);
    expect(o.map((x) => x.key)).toEqual(['video:melhor', 'video:2160', 'video:1080', 'video:720', 'audio']);
    expect(o.at(-1)).toMatchObject({ mode: 'audio', res: null });
    // Link direto sem lista de qualidades: melhor disponível e MP3.
    expect(retryOptions([], { mode: 'video', res: null }).map((x) => x.key)).toEqual(['video:melhor', 'audio']);
    // Uma qualidade que não veio na lista (não deveria acontecer) não some do seletor.
    expect(retryOptions([720], { mode: 'video', res: 1080 }).map((x) => x.key)).toContain('video:1080');
  });

  it('nome e comparação das escolhas', () => {
    expect(choiceLabel({ mode: 'video', res: 1080 })).toBe('1080p');
    expect(choiceLabel({ mode: 'video', res: null })).toBe('melhor qualidade');
    expect(choiceLabel({ mode: 'audio', res: 720 })).toBe('MP3');
    expect(choiceKey({ mode: 'audio', res: 720 })).toBe('audio');
    expect(sameChoice({ mode: 'video', res: 1080 }, { mode: 'video', res: 1080 })).toBe(true);
    expect(sameChoice({ mode: 'video', res: 1080 }, { mode: 'video', res: 720 })).toBe(false);
    expect(sameChoice({ mode: 'audio', res: null }, { mode: 'audio', res: 1080 })).toBe(true);
  });

  it('download parado: avisa depois de 45 s sem bytes novos (90 s enquanto o link ainda é lido)', () => {
    const t0 = 1_000_000;
    const at = (s: number) => t0 + s * 1000;
    expect(STALL_AFTER_S).toBe(45);
    expect(STALL_BEFORE_DATA_S).toBe(90);
    expect(stalledSeconds({ downloading: true, movedAt: t0, hasData: true }, at(44))).toBe(0);
    expect(stalledSeconds({ downloading: true, movedAt: t0, hasData: true }, at(45))).toBe(45);
    expect(stalledSeconds({ downloading: true, movedAt: t0, hasData: false }, at(60))).toBe(0);
    expect(stalledSeconds({ downloading: true, movedAt: t0, hasData: false }, at(95))).toBe(95);
    // Fora do download (juntando, pronto, erro) nunca está "parado".
    expect(stalledSeconds({ downloading: false, movedAt: t0, hasData: true }, at(600))).toBe(0);
    // Relógio da tela atrasado em relação ao último andamento.
    expect(stalledSeconds({ downloading: true, movedAt: t0, hasData: true }, at(-5))).toBe(0);
  });
});

describe('só um pedaço do vídeo', () => {
  it('lê o horário do jeito que a pessoa escreve', () => {
    expect(parseClock('1:30:00')).toBe(5400);
    expect(parseClock(' 5:00:00 ')).toBe(18000);
    expect(parseClock('90:00')).toBe(5400);
    expect(parseClock('5h')).toBe(18000);
    expect(parseClock('1h30')).toBe(5400);
    expect(parseClock('1h30m20s')).toBe(5420);
    expect(parseClock('45min')).toBe(2700);
    expect(parseClock('30s')).toBe(30);
    // Número sozinho é ambíguo (horas? minutos?). Minuto ou segundo acima de 59 vale, como num micro-ondas
    // (digitando pela máscara, a caixa passa por "0:25:83" a caminho de "2:58:30").
    expect(parseClock('5')).toBeNull();
    expect(parseClock('1:61:00')).toBe(7260);
    expect(parseClock('0:00:90')).toBe(90);
    expect(parseClock('1:234:00')).toBeNull();
    expect(parseClock('')).toBeNull();
    expect(clockText(18000)).toBe('5:00:00');
    expect(clockText(65)).toBe('0:01:05');
    expect(sectionLabel({ start: 0, end: 18000 })).toBe('pedaço 0:00:00 a 5:00:00');
    expect(sectionFileTag({ start: 65, end: 36000 })).toBe('0h01m05s a 10h00m00s');
  });

  it('a caixa de horário põe os dois pontos sozinha: os números entram pela direita, como num cronômetro', () => {
    // Digitando 1, 0, 0, 0, 0, 0 (o Bruno pediu: só os números, e os dois pontos aparecem).
    const steps: string[] = [];
    let box = '';
    for (const k of '100000') steps.push((box = maskClock(box + k) ?? box));
    expect(steps).toEqual(['0:00:01', '0:00:10', '0:01:00', '0:10:00', '1:00:00', '10:00:00']);
    expect(maskClock('13000')).toBe('1:30:00');
    // Por cima do "0:00:00" que já está na caixa, com o cursor no fim: os zeros da frente somem.
    expect(maskClock('0:00:005')).toBe('0:00:05');
    // Dois pontos e pontos digitados não contam: dá o mesmo que antes ("1:30" = 1 min 30 s).
    expect(maskClock('1:30')).toBe('0:01:30');
    expect(maskClock('1.30.00')).toBe('1:30:00');
    // Apagando: o último número sai e os outros andam para a direita.
    expect(maskClock('1:30:0')).toBe('0:13:00');
    expect(maskClock('0:00:0')).toBe('0:00:00');
    // Só zero é o começo do vídeo; sem número nenhum, a caixa fica vazia.
    expect(maskClock('0')).toBe('0:00:00');
    expect(maskClock('')).toBe('');
    // Mais de 6 números (99:59:59) não entra.
    expect(maskClock('10:00:005')).toBeNull();
    // Com letra, fica como foi escrito (sem os zeros da máscara) e vira horário ao sair da caixa.
    expect(maskClock('0:00:01h')).toBe('1h');
    expect(maskClock('1h30')).toBe('1h30');
    expect(maskClock('0:00:45m')).toBe('45m');
    expect(maskClock('1min20s')).toBe('1min20s');
    for (const [typed, secs] of [['1h30', 5400], ['45min', 2700], ['1min20s', 80]] as const) expect(parseClock(maskClock(typed) ?? '')).toBe(secs);
    // O cursor fica com os mesmos números à direita.
    expect(caretForDigits('1:30:00', 0)).toBe(7);
    expect(caretForDigits('1:30:00', 2)).toBe(5);
    expect(caretForDigits('1:30:00', 4)).toBe(2);
    expect(caretForDigits('1:30:00', 9)).toBe(0);
  });

  it('confere o pedaço: do começo ao fim é o vídeo inteiro; fim antes do começo ou depois do vídeo avisa', () => {
    const ten = 10 * 3600;
    expect(sectionFrom('0:00:00', '5:00:00', ten)).toEqual({ section: { start: 0, end: 18000 } });
    expect(sectionFrom('0:00:00', '10:00:00', ten)).toEqual({ section: null });
    expect(sectionFrom('0:00:00', '10:00:00', ten - 0.4)).toEqual({ section: null });
    expect(sectionFrom('2:00:00', '1:00:00', ten)).toMatchObject({ error: expect.stringMatching(/depois do começo/) });
    expect(sectionFrom('0:00:00', '11:00:00', ten)).toMatchObject({ error: expect.stringMatching(/10:00:00/) });
    expect(sectionFrom('10:00:00', '10:00:00', ten)).toMatchObject({ error: expect.stringMatching(/passa do fim/) });
    expect(sectionFrom('abc', '1:00:00', ten)).toMatchObject({ error: expect.stringMatching(/começo/) });
    // Link direto (sem duração): só confere começo e fim.
    expect(sectionFrom('0:01:00', '0:01:20', null)).toEqual({ section: { start: 60, end: 80 } });
  });

  it('o yt-dlp só lê o vídeo (-j), com a mesma escolha de qualidade e o pedaço no nome', () => {
    const args = sectionResolveArgs({ url: 'https://youtu.be/x', infoJson: '/tmp/a.json', mode: 'video', res: 1080, dest: '/v', section: { start: 0, end: 18000 } });
    expect(args).toContain('-j');
    expect(args.join(' ')).toContain('-f bv*+ba/b -S res:1080,hdr:sdr,vcodec:h264,acodec:aac --merge-output-format mp4');
    expect(args[args.indexOf('-o') + 1]).toBe('%(title).150B [%(id)s] (pedaço 0h00m00s a 5h00m00s).%(ext)s');
    expect(args.slice(-2)).toEqual(['--load-info-json', '/tmp/a.json']);
    expect(args).not.toContain('--download-sections');
  });

  it('HLS/DASH: o pedaço sai pelo --download-sections do yt-dlp, com nome próprio', () => {
    const args = downloadArgs({ url: 'https://x/y', mode: 'audio', res: null, dest: '/v', tempDir: '/t', pathFile: '/t/p.txt', ffmpeg: '/ff', section: { start: 10, end: 40 } });
    expect(args.join(' ')).toContain('--download-sections *10-40');
    expect(args[args.indexOf('-o') + 1]).toBe('%(title).150B [%(id)s] (pedaço 0h00m10s a 0h00m40s) (áudio).%(ext)s');
    const whole = downloadArgs({ url: 'https://x/y', mode: 'video', res: null, dest: '/v', tempDir: '/t', pathFile: '/t/p.txt', ffmpeg: null });
    expect(whole).not.toContain('--download-sections');
    expect(whole[whole.indexOf('-o') + 1]).toBe('%(title).150B [%(id)s].%(ext)s');
  });

  it('lê do -j os arquivos que o ffmpeg vai ler, com os cabeçalhos do site e sem Range/Cookie soltos', () => {
    const yt = {
      id: 'abc',
      filename: '/v/Live de 10 horas [abc] (pedaço 0h00m00s a 5h00m00s).mp4',
      duration: 36000,
      requested_formats: [
        { url: 'https://rr1.googlevideo.com/v', protocol: 'https', vcodec: 'avc1.640028', acodec: 'none', http_headers: { 'User-Agent': 'UA', Range: 'bytes=0-', Cookie: 'x=1' } },
        { url: 'https://rr1.googlevideo.com/a', protocol: 'https', vcodec: 'none', acodec: 'mp4a.40.2', http_headers: { 'User-Agent': 'UA' }, cookies: 'SID=9; Domain=.googlevideo.com; Path=/; Secure; Expires=1' },
      ],
    };
    const plan = sectionPlan(`aviso qualquer\n${JSON.stringify(yt)}\n`)!;
    expect(plan.filename).toBe(yt.filename);
    expect(plan.duration).toBe(36000);
    expect(plan.inputs).toEqual([
      { url: 'https://rr1.googlevideo.com/v', headers: { 'User-Agent': 'UA' }, hasVideo: true, hasAudio: false },
      { url: 'https://rr1.googlevideo.com/a', headers: { 'User-Agent': 'UA', Cookie: 'SID=9' }, hasVideo: false, hasAudio: true },
    ]);
    // Link direto (um arquivo só, sem codecs informados): vídeo e áudio no mesmo.
    const direct = sectionPlan(JSON.stringify({ url: 'http://127.0.0.1/v.mp4', protocol: 'http', vcodec: null, http_headers: {}, filename: '/v/v [v].mp4' }))!;
    expect(direct.inputs).toEqual([{ url: 'http://127.0.0.1/v.mp4', headers: {}, hasVideo: true, hasAudio: true }]);
    // HLS: fica com o yt-dlp.
    expect(sectionPlan(JSON.stringify({ url: 'https://x/a.m3u8', protocol: 'm3u8_native', filename: '/v/a.mp4' }))!.inputs).toBeNull();
    expect(sectionPlan('nada')).toBeNull();
    expect(cookieHeader('a=1; Domain=.x.com; Path=/; b=2; HttpOnly')).toBe('a=1; b=2');
    expect(cookieHeader(undefined)).toBeNull();
    expect(sectionOutputName('/v/nome [id] (pedaço 0h00m00s a 0h00m30s).webm', 'video')).toBe('/v/nome [id] (pedaço 0h00m00s a 0h00m30s).mp4');
    expect(sectionOutputName('/v/nome [id] (áudio).m4a', 'audio')).toBe('/v/nome [id] (áudio).mp3');
  });

  it('o ffmpeg pula para o começo em cada arquivo, para no fim e junta sem recomprimir; o MP3 sai do áudio', () => {
    const inputs = [
      { url: 'http://127.0.0.1:1/0', hasVideo: true, hasAudio: false },
      { url: 'http://127.0.0.1:1/1', hasVideo: false, hasAudio: true },
    ];
    const v = sectionFfmpegArgs({ inputs, section: { start: 3600, end: 5400 }, mode: 'video', out: '/v/x.mp4.baixando' });
    expect(v.join(' ')).toContain(
      '-reconnect 1 -reconnect_delay_max 2 -ss 3600.000 -t 1800.000 -i http://127.0.0.1:1/0 -reconnect 1 -reconnect_delay_max 2 -ss 3600.000 -t 1800.000 -i http://127.0.0.1:1/1',
    );
    expect(v.join(' ')).toContain('-map 0:v:0 -map 1:a:0? -c copy -f mp4 /v/x.mp4.baixando');
    expect(v).toContain('-xerror');
    expect(v.join(' ')).toContain('-progress pipe:1');
    const a = sectionFfmpegArgs({ inputs, section: { start: 0, end: 60 }, mode: 'audio', out: '/v/x.mp3.baixando' });
    expect(a.join(' ')).toContain('-map 1:a:0 -vn -c:a libmp3lame -b:a 192k -f mp3');
    const one = sectionFfmpegArgs({ inputs: [{ url: 'u', hasVideo: true, hasAudio: true }], section: { start: 0, end: 60 }, mode: 'video', out: 'o' });
    expect(one.join(' ')).toContain('-map 0:v:0 -map 0:a:0? -c copy');
  });

  it('andamento do pedaço: pelo tempo já feito, no formato que a lista mostra', () => {
    const cur = { time: 0, size: 0, end: false };
    for (const l of ['frame=10', 'out_time_us=900000000', 'total_size=104857600', 'speed=30x']) expect(readFfProgress(l, cur)).toBe(false);
    expect(readFfProgress('progress=continue', cur)).toBe(true);
    expect(cur).toEqual({ time: 900, size: 104857600, end: false });
    readFfProgress('out_time_us=N/A', cur);
    expect(cur.time).toBe(900);
    const ev = sectionProgress({ time: cur.time, size: cur.size, length: 3600, elapsedS: 10 });
    expect(ev.downloaded).toBe(104857600);
    expect(ev.total).toBe(4 * 104857600);
    expect(ev.speed).toBe(104857600 / 10);
    expect(ev.eta).toBeCloseTo(30);
    expect(overallFraction({ part: 0, parts: 1, downloaded: ev.downloaded, total: ev.total })).toBeCloseTo(0.25);
    // Começando: ainda sem total.
    expect(sectionProgress({ time: 0, size: 0, length: 3600, elapsedS: 0 })).toMatchObject({ downloaded: null, total: null, speed: null, eta: null });
    // Pelo yt-dlp (HLS): a linha de andamento do ffmpeg.
    expect(parseLine('frame=  900 fps=0.0 q=-1.0 Lsize=    3309KiB time=00:00:30.00 bitrate= 903.5kbits/s speed= 845x')).toEqual({ type: 'fftime', time: 30, size: 3309 * 1024 });
    expect(parseLine('size=    1024kB time=01:00:00.50 bitrate=N/A')).toEqual({ type: 'fftime', time: 3600.5, size: 1024 * 1024 });
  });
});

describe('vídeo que pede login (restrição de idade)', () => {
  it('reconhece quando o site pede conta, e quando é a trava de idade', () => {
    const age = 'ERROR: [youtube] abc: Sign in to confirm your age. This video may be inappropriate for some users. Use --cookies-from-browser or --cookies for the authentication.';
    const insta = 'ERROR: [Instagram] xyz: Requested content is not available, rate-limit reached or login required. Use --cookies, --cookies-from-browser, --username and --password';
    const bot = "ERROR: [youtube] abc: Sign in to confirm you're not a bot. Use --cookies-from-browser or --cookies for the authentication.";
    expect(needsLogin(age) && isAgeGate(age)).toBe(true);
    expect(needsLogin(insta) && !isAgeGate(insta)).toBe(true);
    expect(needsLogin(bot) && !isAgeGate(bot)).toBe(true);
    expect(needsLogin('ERROR: [generic] Unable to download webpage: HTTP Error 404: Not Found')).toBe(false);
    expect(needsLogin('ERROR: Private video. Sign in if you\'ve been granted access to this video')).toBe(false);
    expect(AGE_LOGIN_ERROR).toMatch(/conta maior de idade.*Firefox/);
  });

  it('os perfis dos navegadores no Windows, com o Firefox primeiro', () => {
    const win = browserProfileDirs('win32', { APPDATA: 'C:\\U\\AppData\\Roaming', LOCALAPPDATA: 'C:\\U\\AppData\\Local' }, 'C:\\U');
    expect(win[0]).toEqual({ browser: 'firefox', dir: 'C:\\U\\AppData\\Roaming\\Mozilla\\Firefox\\Profiles' });
    expect(win.find((b) => b.browser === 'chrome')?.dir).toBe('C:\\U\\AppData\\Local\\Google\\Chrome\\User Data');
    expect(win.find((b) => b.browser === 'edge')?.dir).toBe('C:\\U\\AppData\\Local\\Microsoft\\Edge\\User Data');
    expect(win.map((b) => b.browser)).toEqual(['firefox', 'chrome', 'edge', 'brave', 'opera', 'vivaldi']);
    expect(browserProfileDirs('linux', {}, '/home/b')[0]).toEqual({ browser: 'firefox', dir: '/home/b/.mozilla/firefox' });
  });
});

describe('tamanho do vídeo inteiro', () => {
  const v = (height: number, vcodec: string, filesize: number | null, tbr = 1000) => ({ width: (height * 16) / 9, height, vcodec, acodec: 'none', filesize, tbr });
  const a = { vcodec: 'none', acodec: 'mp4a.40.2', filesize: 10 };
  it('soma o vídeo em H.264 na qualidade pedida e o áudio; sem o tamanho, calcula pela taxa', () => {
    expect(wholeBytes({ duration: 100, formats: [v(2160, 'vp9', 9000), v(1080, 'vp9', 700), v(1080, 'avc1.64', 500), v(720, 'avc1', 200), a, { vcodec: 'none', acodec: 'none', width: 48, height: 27 }] }, 1080)).toBe(510);
    expect(wholeBytes({ duration: 100, formats: [v(1080, 'avc1', null, 800), a] }, 1080)).toBe(100 * 800 * 125 + 10);
    expect(wholeBytes({ duration: 100, formats: [] }, 1080)).toBeNull();
  });
});
