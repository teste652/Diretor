import { describe, expect, it } from 'vitest';
import {
  analyzeArgs,
  aria2Allowed,
  downloadArgs,
  friendlyError,
  humanEta,
  humanSize,
  normalizeUrl,
  overallFraction,
  parseInfo,
  parseLine,
  parseVersion,
  processingLabel,
  qualityOptions,
  sha256For,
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

  it('aria2c para links diretos, nunca no YouTube; login do navegador só se escolhido', () => {
    const a = downloadArgs({ ...base, url: 'https://www.instagram.com/reel/x/', mode: 'video', res: null, aria2c: 'C:\\bin\\aria2c.exe', cookies: 'firefox' });
    expect(a.join(' ')).toContain('--downloader C:\\bin\\aria2c.exe --downloader dash,m3u8:native --downloader-args aria2c:-x 16 -s 16 -k 1M');
    expect(a.join(' ')).toContain('--cookies-from-browser firefox');
    expect(aria2Allowed('Youtube', 'https://www.youtube.com/watch?v=1')).toBe(false);
    expect(aria2Allowed('', 'https://youtu.be/1')).toBe(false);
    expect(aria2Allowed('Instagram', 'https://www.instagram.com/reel/x/')).toBe(true);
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
    expect(parseLine('DIRETOR_FORMATO 137+140')).toEqual({ type: 'format', formatId: '137+140', parts: 2 });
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

  it('erro de leitura do site sugere atualizar o baixador; o resto mostra a mensagem original', () => {
    const e = friendlyError('WARNING: algo\nERROR: [youtube] abc: Unable to extract player response; please report this issue');
    expect(suggestsUpdate(e)).toBe(true);
    expect(suggestsUpdate(friendlyError('ERROR: [youtube] abc: Video unavailable'))).toBe(false);
    expect(friendlyError('ERROR: algo totalmente novo')).toBe('Não consegui baixar: algo totalmente novo');
    expect(friendlyError('')).toBe('Não consegui baixar o vídeo.');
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
